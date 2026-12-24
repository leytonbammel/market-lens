"""First-load speed: provider queues, bulk upsert and chunk size."""
import asyncio
import re
import threading
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

import psycopg2
import psycopg2.extras
import pytest
from yfinance.exceptions import YFRateLimitError
from yfinance.data import YfData
from yfinance.data import requests as yf_requests

import db.timescale as timescale_mod
import services.data_fetch as data_fetch_mod
import workers.tasks as tasks_mod
from db.timescale import CREATE_HYPERTABLE_SQL
from workers.celery_app import celery_app

ROOT = Path(__file__).resolve().parents[2]


def _target(task_name):
    """(routing key, {names of the queues that receive it}) for a task."""
    queue = celery_app.amqp.router.route({}, task_name)["queue"]
    receivers = {
        q.name
        for q in celery_app.amqp.queues.values()
        if (q.exchange.name, q.routing_key) == (queue.exchange.name, queue.routing_key)
    }
    return queue.name, receivers


def test_fred_has_its_own_queue_and_everything_else_uses_the_default():
    assert _target("ingest_fred") == ("fred", {"fred"})
    assert _target("ingest_ticker") == ("celery", {"celery"})
    assert _target("refresh_all_tickers") == ("celery", {"celery"})


def test_a_worker_without_a_queue_list_serves_both_queues():
    assert set(celery_app.amqp.queues.consume_from) == {"celery", "fred"}


@pytest.mark.parametrize("name", ["docker-compose.yml", "docker-compose.prod.yml"])
def test_compose_runs_a_worker_for_every_queue(name):
    path = ROOT / name
    if not path.exists():
        pytest.skip("compose files are not in the backend image")
    served = re.findall(r"celery_app worker .*(?:-Q|--queues)[ =](\S+)", path.read_text())
    assert sorted(served) == ["celery", "fred"]


class _Conn:
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def cursor(self):
        return self

    def close(self):
        pass


def test_upsert_sends_each_ticker_and_date_once_keeping_the_last(monkeypatch):
    # ON CONFLICT DO UPDATE fails when one statement holds the same key twice.
    sent = []
    monkeypatch.setattr(psycopg2, "connect", lambda *a, **k: _Conn())
    monkeypatch.setattr(
        psycopg2.extras,
        "execute_values",
        lambda cur, sql, rows, **kwargs: sent.extend(rows),
    )
    day1 = datetime(2025, 1, 1, tzinfo=timezone.utc)
    day2 = datetime(2025, 1, 2, tzinfo=timezone.utc)
    tasks_mod._upsert_rows(
        [
            {"ticker": "A", "ts": day1, "close": 1.0, "volume": 0},
            {"ticker": "A", "ts": day2, "close": 2.0, "volume": 0},
            {"ticker": "B", "ts": day1, "close": 3.0, "volume": 0},
            {"ticker": "A", "ts": day1, "close": 9.0, "volume": 5},
        ]
    )
    assert sorted(sent) == [("A", day1, 9.0, 5), ("A", day2, 2.0, 0), ("B", day1, 3.0, 0)]


def test_price_chunks_cover_a_year():
    assert "chunk_time_interval => INTERVAL '1 year'" in CREATE_HYPERTABLE_SQL


def test_startup_gives_an_existing_hypertable_one_year_chunks(monkeypatch):
    # create_hypertable with if_not_exists leaves the interval of an existing hypertable alone.
    transactions = []

    class FakeConn:
        async def run_sync(self, fn):
            pass

        async def execute(self, stmt):
            transactions[-1].append(str(stmt))

    class FakeEngine:
        @asynccontextmanager
        async def begin(self):
            transactions.append([])
            yield FakeConn()

    monkeypatch.setattr(timescale_mod, "engine", FakeEngine())
    asyncio.run(timescale_mod.init_db())

    lock, create, set_interval = transactions[-1]
    assert "pg_advisory_xact_lock" in lock
    assert create == CREATE_HYPERTABLE_SQL
    assert "set_chunk_time_interval('price_data', INTERVAL '1 year')" in set_interval


# --- Yahoo cookie: networks that block fc.yahoo.com ---


class _Session:
    """Counts requests by host. fc.yahoo.com does not resolve while `blocked`."""

    def __init__(self, blocked=True):
        self.blocked = blocked
        self.urls = []
        self.cookies = {}

    def get(self, url, **kwargs):
        self.urls.append(url)
        if "fc.yahoo.com" in url and self.blocked:
            raise yf_requests.exceptions.DNSError("Could not resolve host: fc.yahoo.com")
        text = "crumb123" if "getcrumb" in url else "<html></html>"
        return SimpleNamespace(status_code=200, text=text, content=text.encode(), url=url)

    def count(self, part):
        return sum(part in url for url in self.urls)


@pytest.fixture
def yahoo(monkeypatch):
    data = object.__new__(YfData)
    data._session = _Session()
    data._crumb = data._cookie = None
    data._logged_in = False
    data._cookie_strategy = "basic"
    data._cookie_lock = threading.Lock()
    monkeypatch.setattr(data, "_load_cookie_curlCffi", lambda: False)
    monkeypatch.setattr(data, "_save_cookie_curlCffi", lambda: setattr(data, "_cookie", "A3"))
    monkeypatch.setattr(data_fetch_mod, "_no_crumb_until", 0.0)
    return data


CHART = "https://query2.finance.yahoo.com/v8/finance/chart/SPY"


def test_a_failed_cookie_exchange_is_not_repeated_for_every_request(yahoo):
    for _ in range(4):
        assert yahoo.get(CHART).status_code == 200
    assert yahoo._session.count("/chart/") == 4
    assert yahoo._session.count("fc.yahoo.com") == 1
    assert yahoo._session.count("guce.yahoo.com") == 1


def test_the_cookie_is_tried_again_later(yahoo, monkeypatch):
    yahoo.get(CHART)
    now = time.monotonic()
    monkeypatch.setattr(
        data_fetch_mod.time, "monotonic", lambda: now + data_fetch_mod.CRUMB_RETRY_SECONDS + 1
    )
    yahoo._session.blocked = False
    yahoo._cookie_strategy = "basic"
    yahoo.get(CHART)
    yahoo.get(CHART)
    assert yahoo._session.count("fc.yahoo.com") == 2
    assert yahoo._session.count("getcrumb") == 1
    assert yahoo._crumb == "crumb123"


@pytest.mark.parametrize("failure", ["rate_limit", "timeout"])
def test_a_raising_crumb_exchange_starts_the_cooldown(yahoo, failure):
    yahoo._session.blocked = False
    get = yahoo._session.get

    def failing_get(url, **kwargs):
        response = get(url, **kwargs)
        if "getcrumb" not in url:
            return response
        if failure == "timeout":
            raise yf_requests.exceptions.Timeout("timed out")
        return SimpleNamespace(status_code=429, text="Too Many Requests", url=url)

    yahoo._session.get = failing_get
    expected = YFRateLimitError if failure == "rate_limit" else yf_requests.exceptions.Timeout

    with pytest.raises(expected):
        yahoo._get_cookie_and_crumb(30)

    assert yahoo._crumb is None
    assert yahoo._get_cookie_and_crumb(30)[0] is None
    assert yahoo._session.count("getcrumb") == 1
