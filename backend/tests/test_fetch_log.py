"""Tests for Task 13: fetch_log freshness skip, force reload, and lean daily refresh."""
import asyncio
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
import logging
from types import SimpleNamespace

import pandas as pd
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Date, DateTime

import db.models as models_mod
import routers.assets as assets_router
import seed_demo as seed_demo_mod
import services.data_fetch as data_fetch_mod
import services.fetch_log as fetch_log_mod
import workers.tasks as tasks_mod
from main import app


# --- Schema ---


def test_fetch_log_table_schema():
    table = models_mod.FetchLog.__table__
    assert table.name == "fetch_log"
    assert list(table.columns.keys()) == [
        "ticker",
        "start",
        "end",
        "fetched_at",
        "last_requested_at",
    ]
    assert [c.name for c in table.primary_key.columns] == ["ticker"]
    assert isinstance(table.c.start.type, Date)
    assert isinstance(table.c.end.type, Date)
    assert isinstance(table.c.fetched_at.type, DateTime) and table.c.fetched_at.type.timezone
    assert (
        isinstance(table.c.last_requested_at.type, DateTime)
        and table.c.last_requested_at.type.timezone
    )


# --- Pure freshness & range planning ---


def _entry(
    ticker: str = "SPY",
    start: date = date(2022, 1, 1),
    end: date = date(2026, 12, 23),
    fetched_at: datetime = datetime(2026, 12, 23, 10, 0, tzinfo=timezone.utc),
    last_requested_at: datetime | None = None,
) -> fetch_log_mod.FetchLogEntry:
    return fetch_log_mod.FetchLogEntry(
        ticker=ticker,
        start=start,
        end=end,
        fetched_at=fetched_at,
        last_requested_at=last_requested_at or fetched_at,
    )


def test_is_fresh_checks_age_and_range_coverage():
    now = datetime(2026, 12, 23, 15, 0, tzinfo=timezone.utc)
    today = now.date()

    # Never fetched
    assert fetch_log_mod.is_fresh(None, date(2024, 1, 1), today, now) is False

    # Fresh (< 12h) and covers exact and narrower ranges
    fresh_entry = _entry(
        start=date(2022, 1, 1),
        end=today,
        fetched_at=now - timedelta(hours=11, minutes=59),
    )
    assert fetch_log_mod.is_fresh(fresh_entry, date(2022, 1, 1), today, now) is True
    assert fetch_log_mod.is_fresh(fresh_entry, date(2024, 1, 1), today, now) is True
    assert fetch_log_mod.is_fresh(fresh_entry, date(2024, 1, 1), date(2025, 12, 31), now) is True

    # East-of-UTC client requesting tomorrow (end >= today) counts as covered if fetched today
    assert fetch_log_mod.is_fresh(fresh_entry, date(2024, 1, 1), today + timedelta(days=1), now) is True

    # Stale at exactly 12h or older
    stale_exact = _entry(start=date(2022, 1, 1), end=today, fetched_at=now - timedelta(hours=12))
    assert fetch_log_mod.is_fresh(stale_exact, date(2024, 1, 1), today, now) is False

    # Requested start earlier than logged start -> not covered
    assert fetch_log_mod.is_fresh(fresh_entry, date(2020, 1, 1), today, now) is False

    # Historical range fetched today does NOT cover end >= today
    hist_today = _entry(
        start=date(2022, 1, 1),
        end=date(2024, 12, 31),
        fetched_at=now - timedelta(hours=1),
    )
    assert fetch_log_mod.is_fresh(hist_today, date(2022, 1, 1), date(2024, 12, 31), now) is True
    assert fetch_log_mod.is_fresh(hist_today, date(2022, 1, 1), date(2025, 6, 1), now) is False
    assert fetch_log_mod.is_fresh(hist_today, date(2022, 1, 1), today, now) is False

    # Fetched yesterday (< 12h ago) does NOT cover today, even if logged.end >= today
    early_morning = datetime(2026, 12, 24, 4, 0, tzinfo=timezone.utc)
    yesterday_fetch = _entry(
        start=date(2022, 1, 1),
        end=date(2026, 12, 24),
        fetched_at=datetime(2026, 12, 23, 22, 0, tzinfo=timezone.utc),
    )
    assert fetch_log_mod.is_fresh(yesterday_fetch, date(2024, 1, 1), date(2026, 12, 24), early_morning) is False
    # For end < today, fetched_at date must be strictly after end (Dec 23 fetch does not cover Dec 23)
    assert fetch_log_mod.is_fresh(yesterday_fetch, date(2024, 1, 1), date(2026, 12, 23), early_morning) is False
    # ...but Dec 23 fetch DOES cover Dec 22 (fetched_at date 2026-12-23 > 2026-12-22)
    assert fetch_log_mod.is_fresh(yesterday_fetch, date(2024, 1, 1), date(2026, 12, 22), early_morning) is True


def test_plan_load_partitions_fresh_stale_new_and_unions_ranges():
    now = datetime(2026, 12, 23, 15, 0, tzinfo=timezone.utc)
    today = now.date()
    entries = {
        "SPY": _entry("SPY", date(2020, 1, 1), today, now - timedelta(hours=2)),
        "GLD": _entry("GLD", date(2020, 1, 1), date(2026, 12, 20), now - timedelta(hours=20)),
        "TLT": _entry("TLT", date(2024, 6, 1), today, now - timedelta(hours=1)),
    }

    to_fetch, fresh = fetch_log_mod.plan_load(
        ["SPY", "GLD", "TLT", "NVDA"],
        date(2024, 1, 1),
        today,
        entries,
        force=False,
        now=now,
    )
    assert fresh == ["SPY"]
    assert to_fetch == [
        ("GLD", date(2020, 1, 1), today),  # stale -> union with logged start
        ("TLT", date(2024, 1, 1), today),  # start expanded -> union
        ("NVDA", date(2024, 1, 1), today),  # never fetched
    ]

    # force=True refetches fresh ticker too, unioned with logged range
    forced_fetch, forced_fresh = fetch_log_mod.plan_load(
        ["SPY", "NVDA"],
        date(2024, 1, 1),
        date(2025, 12, 31),
        entries,
        force=True,
        now=now,
    )
    assert forced_fresh == []
    assert forced_fetch == [
        ("SPY", date(2020, 1, 1), today),
        ("NVDA", date(2024, 1, 1), date(2025, 12, 31)),
    ]


# --- Async DB helper ---


def test_touch_and_get_fetch_logs_updates_last_requested_and_quotes_end(monkeypatch):
    now = datetime(2026, 12, 23, 15, 0, tzinfo=timezone.utc)
    captured = {}

    class FakeResult:
        def fetchall(self):
            return [
                (
                    "SPY",
                    date(2020, 1, 1),
                    date(2026, 12, 23),
                    now - timedelta(hours=1),
                    now,
                )
            ]

    class FakeSession:
        @asynccontextmanager
        async def begin(self):
            yield

        async def execute(self, stmt, params):
            captured["sql"] = str(stmt)
            captured["params"] = params
            return FakeResult()

    @asynccontextmanager
    async def fake_session_local():
        yield FakeSession()

    monkeypatch.setattr(fetch_log_mod, "AsyncSessionLocal", fake_session_local)

    assert asyncio.run(fetch_log_mod.touch_and_get_fetch_logs([], now=now)) == {}

    out = asyncio.run(fetch_log_mod.touch_and_get_fetch_logs(["SPY", "NEW"], now=now))
    assert "UPDATE fetch_log" in captured["sql"]
    assert "last_requested_at" in captured["sql"]
    assert '"end"' in captured["sql"]
    assert captured["params"] == {"tickers": ["SPY", "NEW"], "now": now}
    assert out == {
        "SPY": fetch_log_mod.FetchLogEntry(
            ticker="SPY",
            start=date(2020, 1, 1),
            end=date(2026, 12, 23),
            fetched_at=now - timedelta(hours=1),
            last_requested_at=now,
        )
    }


# --- POST /assets/load endpoint ---


def test_load_endpoint_skips_fresh_refetches_union_when_stale_and_supports_force(monkeypatch):
    # Midday, so the one-hour-old fetch below is on the same UTC date as "now" whenever
    # the suite runs. A past date also stays clear of LoadRequest's end-date cap.
    now = datetime(2025, 6, 15, 12, 0, tzinfo=timezone.utc)
    today = now.date()

    class FrozenDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return now.astimezone(tz)

    monkeypatch.setattr(fetch_log_mod, "datetime", FrozenDatetime)

    touched_calls = []
    entries = {
        "SPY": _entry("SPY", date(2020, 1, 1), today, now - timedelta(hours=1)),
        "FRED:DGS10": _entry(
            "FRED:DGS10", date(2019, 1, 1), today - timedelta(days=5), now - timedelta(hours=24)
        ),
    }

    async def fake_touch_and_get(tickers):
        touched_calls.append(list(tickers))
        return {t: entries[t] for t in tickers if t in entries}

    queued = []

    class FakeTask:
        def __init__(self, kind):
            self.kind = kind

        def apply_async(self, args, task_id):
            ticker, start, end = args
            queued.append((self.kind, ticker, start, end))
            return SimpleNamespace(id=f"job-{ticker}")

    monkeypatch.setattr(assets_router, "touch_and_get_fetch_logs", fake_touch_and_get)
    monkeypatch.setattr(tasks_mod, "ingest_ticker", FakeTask("ticker"))
    monkeypatch.setattr(tasks_mod, "ingest_fred", FakeTask("fred"))

    client = TestClient(app)

    # 1) Normal load: SPY fresh -> skipped; FRED:DGS10 stale -> unioned; GLD new -> requested range
    resp = client.post(
        "/assets/load",
        json={
            "tickers": ["SPY", "FRED:DGS10", "GLD"],
            "start": "2024-01-01",
            "end": today.isoformat(),
        },
    )
    assert resp.status_code == 200, resp.text
    assert resp.json() == {
        "jobs": [
            {"ticker": "FRED:DGS10", "job_id": "job-FRED:DGS10"},
            {"ticker": "GLD", "job_id": "job-GLD"},
        ],
        "fresh": ["SPY"],
    }
    assert touched_calls == [["SPY", "FRED:DGS10", "GLD"]]
    assert queued == [
        ("fred", "FRED:DGS10", "2019-01-01", today.isoformat()),
        ("ticker", "GLD", "2024-01-01", today.isoformat()),
    ]

    # 2) All fresh -> empty jobs, non-empty fresh, no tasks queued
    queued.clear()
    resp_fresh = client.post(
        "/assets/load",
        json={"tickers": ["SPY"], "start": "2024-01-01", "end": today.isoformat()},
    )
    assert resp_fresh.status_code == 200
    assert resp_fresh.json() == {"jobs": [], "fresh": ["SPY"]}
    assert queued == []

    # 3) force=True bypasses freshness skip and refetches union range
    resp_force = client.post(
        "/assets/load",
        json={
            "tickers": ["SPY"],
            "start": "2024-01-01",
            "end": today.isoformat(),
            "force": True,
        },
    )
    assert resp_force.status_code == 200
    assert resp_force.json() == {
        "jobs": [{"ticker": "SPY", "job_id": "job-SPY"}],
        "fresh": [],
    }
    assert queued == [("ticker", "SPY", "2020-01-01", today.isoformat())]


# --- Worker fetch_log writes ---


def test_worker_writes_fetch_log_only_after_successful_upsert(monkeypatch):
    sample_ticker = pd.DataFrame(
        {"ticker": ["SPY"], "ts": [pd.Timestamp("2024-01-02", tz="UTC")], "close": [470.0], "volume": [10]}
    )
    sample_fred = pd.DataFrame(
        {"ticker": ["FRED:DGS10"], "ts": [pd.Timestamp("2024-01-02", tz="UTC")], "close": [4.1], "volume": [0]}
    )

    events = []
    monkeypatch.setattr(data_fetch_mod, "fetch_prices", lambda t, s, e: sample_ticker)
    monkeypatch.setattr(tasks_mod, "_upsert_rows", lambda rows: events.append(("upsert", len(rows))))
    monkeypatch.setattr(
        tasks_mod,
        "_record_fetch_log",
        lambda t, s, e: events.append(("fetch_log", t, s, e)),
    )
    monkeypatch.setattr(tasks_mod, "bump_ticker_version", lambda t: events.append(("bump", t)))

    out = tasks_mod.ingest_ticker.run("SPY", "2024-01-01", "2024-01-10")
    assert out == {"status": "ok", "ticker": "SPY", "rows": 1}
    assert events == [
        ("upsert", 1),
        ("bump", "SPY"),
        ("fetch_log", "SPY", date(2024, 1, 1), date(2024, 1, 10)),
    ]

    # FRED success also writes fetch_log after upsert
    events.clear()

    async def ok_fred(series_id, start, end):
        return sample_fred

    async def no_metadata(series_id):
        return None

    monkeypatch.setattr(data_fetch_mod, "fetch_fred_series", ok_fred)
    monkeypatch.setattr(data_fetch_mod, "fetch_fred_metadata", no_metadata)
    monkeypatch.setattr(tasks_mod, "_has_fred_metadata", lambda ticker: True)
    out_fred = tasks_mod.ingest_fred.run("FRED:DGS10", "2024-01-01", "2024-01-10")
    assert out_fred == {"status": "ok", "series_id": "FRED:DGS10", "rows": 1}
    assert events == [
        ("upsert", 1),
        ("bump", "FRED:DGS10"),
        ("fetch_log", "FRED:DGS10", date(2024, 1, 1), date(2024, 1, 10)),
    ]


def test_worker_never_writes_fetch_log_on_no_data_error_or_csv(monkeypatch):
    logged = []
    monkeypatch.setattr(tasks_mod, "_record_fetch_log", lambda *a: logged.append(a))

    # 1) no_data for Yahoo and FRED
    monkeypatch.setattr(data_fetch_mod, "fetch_prices", lambda t, s, e: pd.DataFrame())
    assert tasks_mod.ingest_ticker.run("NONE", "2024-01-01", "2024-01-10")["status"] == "no_data"

    async def empty_fred(series_id, start, end):
        return pd.DataFrame()

    monkeypatch.setattr(data_fetch_mod, "fetch_fred_series", empty_fred)
    assert tasks_mod.ingest_fred.run("FRED:EMPTY", "2024-01-01", "2024-01-10")["status"] == "no_data"

    # 2) CSV ticker
    assert tasks_mod.ingest_ticker.run("CSV:fund", "2024-01-01", "2024-01-10")["status"] == "error"
    assert tasks_mod.ingest_fred.run("CSV:fund", "2024-01-01", "2024-01-10")["status"] == "error"

    # 3) Non-retryable FRED error
    async def bad_fred(series_id, start, end):
        raise data_fetch_mod.FredNonRetryableError("bad key")

    monkeypatch.setattr(data_fetch_mod, "fetch_fred_series", bad_fred)
    with pytest.raises(data_fetch_mod.FredNonRetryableError):
        tasks_mod.ingest_fred.run("FRED:DGS10", "2024-01-01", "2024-01-10")

    # 4) Upsert error triggers retry without writing fetch_log
    sample = pd.DataFrame(
        {"ticker": ["SPY"], "ts": [pd.Timestamp("2024-01-02", tz="UTC")], "close": [470.0], "volume": [10]}
    )
    monkeypatch.setattr(data_fetch_mod, "fetch_prices", lambda t, s, e: sample)
    monkeypatch.setattr(tasks_mod, "_upsert_rows", lambda rows: (_ for _ in ()).throw(RuntimeError("db down")))
    monkeypatch.setattr(
        tasks_mod.ingest_ticker,
        "retry",
        (lambda self, exc=None, countdown=None: (_ for _ in ()).throw(RuntimeError("retried"))).__get__(
            tasks_mod.ingest_ticker
        ),
    )
    with pytest.raises(RuntimeError, match="retried"):
        tasks_mod.ingest_ticker.run("SPY", "2024-01-01", "2024-01-10")

    assert logged == []


def test_record_fetch_log_sql_preserves_last_requested_on_conflict(monkeypatch):
    import psycopg2

    executed = []

    class FakeCursor:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def execute(self, sql, params):
            executed.append((sql, params))

    class FakeConn:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def cursor(self):
            return FakeCursor()

        def close(self):
            pass

    monkeypatch.setattr(psycopg2, "connect", lambda dsn: FakeConn())

    now = datetime(2026, 12, 23, 15, 0, tzinfo=timezone.utc)
    tasks_mod._record_fetch_log("SPY", date(2020, 1, 1), date(2026, 12, 23), now=now)

    assert len(executed) == 1
    sql, params = executed[0]
    assert "INSERT INTO fetch_log" in sql
    assert '"end"' in sql
    assert "ON CONFLICT (ticker) DO UPDATE" in sql
    # Daily refresh updates fetched_at/start/end without renewing last_requested_at
    update_clause = sql.split("DO UPDATE", 1)[1]
    assert "last_requested_at" not in update_clause
    assert 'LEAST(fetch_log."start", EXCLUDED."start")' in update_clause
    assert 'GREATEST(fetch_log."end", EXCLUDED."end")' in update_clause
    assert 'EXCLUDED."start" <= fetch_log."end" + 1' in update_clause
    assert 'fetch_log."start" <= EXCLUDED."end" + 1' in update_clause
    assert 'EXCLUDED."start" <= fetch_log."start"' in update_clause
    assert 'EXCLUDED."end" >= fetch_log."end"' in update_clause
    assert params == {
        "ticker": "SPY",
        "start": date(2020, 1, 1),
        "end": date(2026, 12, 23),
        "now": now,
    }


def test_load_endpoint_falls_back_when_fetch_log_errors_or_times_out(monkeypatch, caplog):
    queued = []

    class FakeTask:
        def apply_async(self, args, task_id):
            ticker, start, end = args
            queued.append((ticker, start, end))
            return SimpleNamespace(id=f"job-{ticker}")

    monkeypatch.setattr(tasks_mod, "ingest_ticker", FakeTask())
    monkeypatch.setattr(tasks_mod, "ingest_fred", FakeTask())
    monkeypatch.setattr(assets_router, "FETCH_LOG_TIMEOUT_SECONDS", 0.05)

    secret_dsn = "postgresql://user:super_secret_pw@db:5432/marketlens"

    async def failing_lookup(tickers):
        raise RuntimeError(f"cannot connect to {secret_dsn}")

    monkeypatch.setattr(assets_router, "touch_and_get_fetch_logs", failing_lookup)

    client = TestClient(app)
    with caplog.at_level(logging.WARNING):
        resp = client.post(
            "/assets/load",
            json={"tickers": ["SPY"], "start": "2024-01-01", "end": "2024-12-31"},
        )
    assert resp.status_code == 200
    assert resp.json() == {"jobs": [{"ticker": "SPY", "job_id": "job-SPY"}], "fresh": []}
    assert queued == [("SPY", "2024-01-01", "2024-12-31")]
    assert "RuntimeError" in caplog.text
    assert secret_dsn not in caplog.text
    assert "super_secret_pw" not in caplog.text

    # Hanging lookup times out and still enqueues all tickers
    queued.clear()
    caplog.clear()

    async def hanging_lookup(tickers):
        await asyncio.sleep(1.0)
        return {}

    monkeypatch.setattr(assets_router, "touch_and_get_fetch_logs", hanging_lookup)
    with caplog.at_level(logging.WARNING):
        resp_timeout = client.post(
            "/assets/load",
            json={"tickers": ["GLD"], "start": "2024-01-01", "end": "2024-12-31"},
        )
    assert resp_timeout.status_code == 200
    assert resp_timeout.json() == {"jobs": [{"ticker": "GLD", "job_id": "job-GLD"}], "fresh": []}
    assert queued == [("GLD", "2024-01-01", "2024-12-31")]
    assert "TimeoutError" in caplog.text


@pytest.mark.parametrize("working, status", [(1, 200), (0, 503)])
def test_load_endpoint_reports_jobs_queued_before_the_broker_failed(
    monkeypatch, caplog, working, status
):
    tried = []

    class FakeTask:
        def apply_async(self, args, task_id):
            ticker, start, end = args
            tried.append(ticker)
            if len(tried) > working:
                raise ConnectionError("redis://:secret_pw@redis:6379/0 refused")
            return SimpleNamespace(id=f"job-{ticker}")

    async def no_entries(tickers):
        return {}

    monkeypatch.setattr(tasks_mod, "ingest_ticker", FakeTask())
    monkeypatch.setattr(assets_router, "touch_and_get_fetch_logs", no_entries)
    resp = TestClient(app, raise_server_exceptions=False).post(
        "/assets/load",
        json={"tickers": ["SPY", "GLD", "TLT"], "start": "2024-01-01", "end": "2024-12-31"},
    )
    # A failed request would be sent again, which queues SPY twice.
    assert resp.status_code == status
    if working:
        assert resp.json() == {"jobs": [{"ticker": "SPY", "job_id": "job-SPY"}], "fresh": []}
    assert len(tried) == working + 1  # each further attempt could wait for the broker again
    assert "secret_pw" not in caplog.text + resp.text


def test_clear_demo_fetch_log_deletes_demo_tickers(monkeypatch):
    import psycopg2

    executed = []

    class FakeCursor:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def execute(self, sql, params):
            executed.append((sql, params))

    class FakeConn:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def cursor(self):
            return FakeCursor()

        def close(self):
            pass

    monkeypatch.setattr(psycopg2, "connect", lambda dsn: FakeConn())
    seed_demo_mod._clear_demo_fetch_log(seed_demo_mod.DEMO_TICKERS)
    assert len(executed) == 1
    sql, params = executed[0]
    assert "DELETE FROM fetch_log" in sql
    assert params == (seed_demo_mod.DEMO_TICKERS,)


def test_get_refresh_ticker_ranges_queries_fetch_log_last_30_days(monkeypatch):
    import psycopg2

    executed = []
    now = datetime(2026, 12, 23, 6, 0, tzinfo=timezone.utc)

    class FakeCursor:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def execute(self, sql, params):
            executed.append((sql, params))

        def fetchall(self):
            return [("SPY", date(2020, 1, 1), date(2026, 12, 22))]

    class FakeConn:
        def cursor(self):
            return FakeCursor()

        def close(self):
            pass

    monkeypatch.setattr(psycopg2, "connect", lambda dsn: FakeConn())

    rows = tasks_mod._get_refresh_ticker_ranges(now=now)
    assert rows == [("SPY", date(2020, 1, 1), date(2026, 12, 22))]
    assert len(executed) == 1
    sql, params = executed[0]
    assert "FROM fetch_log" in sql
    assert "price_data" not in sql
    assert '"end"' in sql
    assert "last_requested_at" in sql
    assert params == (now - timedelta(days=30),)
