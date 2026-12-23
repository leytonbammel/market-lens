import logging
import re
from contextlib import asynccontextmanager
from datetime import date, datetime, timezone
from pathlib import Path
from types import SimpleNamespace

import pandas as pd
import pytest
from celery.schedules import crontab
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.testclient import TestClient
from yfinance.exceptions import (
    YFDataException,
    YFPricesMissingError,
    YFRateLimitError,
    YFTzMissingError,
)

import main as main_mod
import services.correlation as correlation_mod
import services.data_fetch as data_fetch_mod
import workers.celery_app as celery_app_mod
import workers.tasks as tasks_mod


# --- CORS configuration ---


def test_parse_cors_origins_defaults_and_splits():
    assert main_mod.parse_cors_origins(None) == ["http://localhost:5173"]
    assert main_mod.parse_cors_origins("") == ["http://localhost:5173"]
    assert main_mod.parse_cors_origins("  ,  ") == ["http://localhost:5173"]
    assert main_mod.parse_cors_origins(
        "https://app.example.com, http://localhost:5173 "
    ) == ["https://app.example.com", "http://localhost:5173"]


def test_parse_cors_origins_drops_the_wildcard(caplog):
    """Any website could then read the API and pass the upload header check."""
    assert main_mod.parse_cors_origins("*") == ["http://localhost:5173"]
    assert main_mod.parse_cors_origins("*, https://a.example") == ["https://a.example"]
    assert caplog.text.count("CORS_ORIGINS") == 2


def test_allowed_hosts_extend_the_local_ones(caplog):
    local = ["localhost", "127.0.0.1", "backend"]
    assert main_mod.parse_allowed_hosts(None) == local
    assert main_mod.parse_allowed_hosts(" Lens.Example , localhost,,*.lan") == [
        *local, "lens.example", "*.lan"]
    assert main_mod.parse_allowed_hosts("*") == local
    assert "ALLOWED_HOSTS" in caplog.text


def test_allowed_hosts_accept_pasted_addresses():
    raw = "https://lens.example/app, HTTP://192.168.1.20:5173, my_box:80, lens.example?x=1"
    assert main_mod.parse_allowed_hosts(raw)[3:] == ["lens.example", "192.168.1.20", "my_box"]


def test_wildcards_need_a_domain_or_a_private_suffix():
    """Anyone can register a name under "*.com", which is all DNS rebinding needs."""
    good = ["*.lens.example", "*.local", "*.lan", "*.internal", "*.home.arpa", "*.localhost"]
    assert main_mod.parse_allowed_hosts(",".join(good))[3:] == good


@pytest.mark.parametrize(
    "bad", ["lens.*", "*.", "*lan", "*:8000", "https://*", "*/", "a.*.b", "[::1]", "a b", "https://", "a..b",
            "*.com", "https://*.com:80/", "*.arpa"]
)
def test_unusable_allowed_hosts_are_skipped_with_a_warning(bad, caplog):
    """Starlette fails on some of these at start-up, and "*" would switch the check off."""
    hosts = main_mod.parse_allowed_hosts(f"{bad}, ok.example")
    assert hosts == ["localhost", "127.0.0.1", "backend", "ok.example"]
    assert "ALLOWED_HOSTS" in caplog.text and repr(bad) in caplog.text
    TrustedHostMiddleware(main_mod.app, allowed_hosts=hosts)


def test_foreign_hosts_are_refused():
    """DNS rebinding makes another site same-origin, but its name stays in the Host header."""
    client = TestClient(main_mod.app)
    headers = {"X-Requested-With": "x"}
    for host in ("evil.test", "evil.test:8000", "localhost.evil.test"):
        for method, path in (("GET", "/health"), ("DELETE", "/assets/upload/a"), ("POST", "/assets/upload")):
            response = client.request(method, path, headers={**headers, "Host": host})
            assert response.status_code == 400, (host, path)
    for host in ("localhost:8000", "127.0.0.1", "backend:8000"):
        assert client.get("/health", headers={"Host": host}).status_code == 200


@pytest.mark.parametrize("name", ["docker-compose.yml", "docker-compose.prod.yml"])
def test_published_ports_are_local_by_default(name):
    text = (Path(__file__).resolve().parents[2] / name).read_text()
    ports = re.findall(r'^\s+- "(.*:\d+)"$', text, re.MULTILINE)
    assert ports and all(p.startswith(("127.0.0.1:", "${BIND_ADDRESS:-127.0.0.1}:")) for p in ports)


def test_failed_version_bump_is_logged(monkeypatch, caplog):
    import services.cache as cache_mod

    def down():
        raise ConnectionError("redis://:secret@redis refused")

    monkeypatch.setattr(cache_mod, "get_redis", down)
    assert cache_mod.bump_ticker_version("SPY") is None
    assert "SPY" in caplog.text and "secret" not in caplog.text


def test_cors_middleware_allows_default_origin_and_blocks_unknown():
    client = TestClient(main_mod.app)

    allowed = client.get("/health", headers={"Origin": "http://localhost:5173"})
    assert allowed.status_code == 200
    assert allowed.headers.get("access-control-allow-origin") == "http://localhost:5173"

    blocked = client.get("/health", headers={"Origin": "https://untrusted.example.com"})
    assert blocked.status_code == 200
    assert "access-control-allow-origin" not in blocked.headers


# --- GET /assets/coverage ---


def test_asset_coverage_returns_ranges_in_requested_order(monkeypatch):
    fake_rows = [
        (
            "FRED:DGS10",
            datetime(2021, 1, 4, tzinfo=timezone.utc),
            datetime(2025, 3, 14, tzinfo=timezone.utc),
            1050,
        ),
        (
            "SPY",
            datetime(2020, 1, 2, tzinfo=timezone.utc),
            datetime(2025, 3, 14, tzinfo=timezone.utc),
            1305,
        ),
    ]

    class FakeResult:
        def fetchall(self):
            return fake_rows

    class FakeSession:
        async def execute(self, stmt, params):
            assert params == {"tickers": ["SPY", "NOPE", "FRED:DGS10"]}
            return FakeResult()

    @asynccontextmanager
    async def fake_session_local():
        yield FakeSession()

    monkeypatch.setattr(correlation_mod, "AsyncSessionLocal", fake_session_local)

    client = TestClient(main_mod.app)
    resp = client.get("/assets/coverage", params={"tickers": "SPY, NOPE, FRED:DGS10, SPY"})
    assert resp.status_code == 200, resp.text
    assert resp.json() == [
        {"ticker": "SPY", "first": "2020-01-02", "last": "2025-03-14", "rows": 1305},
        {"ticker": "FRED:DGS10", "first": "2021-01-04", "last": "2025-03-14", "rows": 1050},
    ]


def test_asset_coverage_rejects_more_than_25_unique_tickers():
    client = TestClient(main_mod.app)
    too_many = ",".join(f"T{i}" for i in range(26))
    assert client.get("/assets/coverage", params={"tickers": too_many}).status_code == 422


# --- Celery beat schedule & daily refresh ---


def test_celery_beat_schedule_is_once_daily():
    schedule = celery_app_mod.celery_app.conf.beat_schedule
    assert len(schedule) == 1
    entry = next(iter(schedule.values()))
    assert entry["task"] == "refresh_all_tickers"
    assert isinstance(entry["schedule"], crontab)
    assert len(entry["schedule"].hour) == 1
    assert len(entry["schedule"].minute) == 1
    assert celery_app_mod.celery_app.conf.broker_transport_options["visibility_timeout"] >= 86400


def test_refresh_all_tickers_refetches_full_range_staggered_and_routes_fred(monkeypatch, caplog):
    secret = "secret_fred_key_in_refresh_test"
    monkeypatch.setenv("FRED_API_KEY", secret)
    monkeypatch.setattr(tasks_mod, "REFRESH_STAGGER_SECONDS", 15)

    stored = [
        ("BTC-USD", date(2020, 1, 1), date(2025, 1, 10)),
        ("FRED:DGS10", date(2019, 6, 1), date(2025, 1, 9)),
        ("SPY", date(2021, 3, 15), date(2025, 1, 10)),
    ]
    monkeypatch.setattr(tasks_mod, "_get_refresh_ticker_ranges", lambda: stored)

    dispatched = []

    def fake_ticker_apply_async(args=None, kwargs=None, countdown=None):
        dispatched.append(("ingest_ticker", args, kwargs or {}, countdown))
        return SimpleNamespace(id="t-id")

    def fake_fred_apply_async(args=None, kwargs=None, countdown=None):
        dispatched.append(("ingest_fred", args, kwargs or {}, countdown))
        return SimpleNamespace(id="f-id")

    monkeypatch.setattr(tasks_mod.ingest_ticker, "apply_async", fake_ticker_apply_async)
    monkeypatch.setattr(tasks_mod.ingest_fred, "apply_async", fake_fred_apply_async)

    today_iso = datetime.now(timezone.utc).date().isoformat()
    with caplog.at_level(logging.DEBUG):
        result = tasks_mod.refresh_all_tickers.run()

    assert result == {
        "status": "ok",
        "scheduled": 3,
        "tickers": ["BTC-USD", "FRED:DGS10", "SPY"],
    }
    assert dispatched == [
        ("ingest_ticker", ("BTC-USD", "2020-01-01", today_iso), {}, 0),
        ("ingest_fred", ("FRED:DGS10", "2019-06-01", today_iso), {}, 15),
        ("ingest_ticker", ("SPY", "2021-03-15", today_iso), {}, 30),
    ]
    assert secret not in caplog.text


# --- Yahoo Finance source-level error classification & timezone preservation ---


@pytest.mark.parametrize(
    "exc",
    [
        YFTzMissingError("UNKNOWNXYZ"),
        YFPricesMissingError("SPY", " (1d 2025-01-01 -> 2025-01-02)"),
    ],
)
def test_fetch_prices_maps_missing_ticker_or_prices_to_no_data_without_retry(monkeypatch, exc):
    class FakeTicker:
        def __init__(self, ticker):
            pass

        def history(self, start=None, end=None, auto_adjust=True):
            raise exc

    monkeypatch.setattr(data_fetch_mod.yf, "Ticker", FakeTicker)

    retry_called = False

    def fake_retry(self, *args, **kwargs):
        nonlocal retry_called
        retry_called = True
        raise RuntimeError("retried")

    monkeypatch.setattr(tasks_mod.ingest_ticker, "retry", fake_retry.__get__(tasks_mod.ingest_ticker))

    out = tasks_mod.ingest_ticker.run("UNKNOWNXYZ", "2020-01-01", "2025-01-10")
    assert out == {"status": "no_data", "ticker": "UNKNOWNXYZ"}
    assert not retry_called


def test_fetch_prices_maps_v7_quote_fallback_401_to_no_data_without_retry(monkeypatch):
    class FakeHttpError(Exception):
        def __init__(self, status_code, url):
            self.response = SimpleNamespace(status_code=status_code, url=url)

    class FakeTicker:
        def __init__(self, ticker):
            pass

        def history(self, start=None, end=None, auto_adjust=True):
            raise FakeHttpError(
                401, "https://query1.finance.yahoo.com/v7/finance/quote?symbols=UNKNOWNXYZ"
            )

    monkeypatch.setattr(data_fetch_mod.yf, "Ticker", FakeTicker)
    assert data_fetch_mod.fetch_prices("UNKNOWNXYZ", date(2024, 1, 1), date(2024, 1, 10)).empty


@pytest.mark.parametrize(
    "exc",
    [
        YFRateLimitError(),
        YFDataException("*** YAHOO! FINANCE IS CURRENTLY DOWN! ***"),
        YFPricesMissingError("SPY", " (Yahoo status_code = 503)"),
        ConnectionError("connection reset by peer"),
    ],
)
def test_fetch_prices_propagates_rate_limit_and_network_errors_to_retry(monkeypatch, exc):
    class FakeTicker:
        def __init__(self, ticker):
            pass

        def history(self, start=None, end=None, auto_adjust=True):
            raise exc

    monkeypatch.setattr(data_fetch_mod.yf, "Ticker", FakeTicker)

    retry_calls = []

    def fake_retry(self, exc=None, countdown=None):
        retry_calls.append((type(exc), countdown))
        raise RuntimeError("retry_triggered")

    monkeypatch.setattr(tasks_mod.ingest_ticker, "retry", fake_retry.__get__(tasks_mod.ingest_ticker))

    with pytest.raises(RuntimeError, match="retry_triggered"):
        tasks_mod.ingest_ticker.run("SPY", "2020-01-01", "2025-01-10")

    assert retry_calls == [(type(exc), 30)]


@pytest.mark.parametrize(
    "tz_name, raw_dates, expected_dates",
    [
        (
            "America/New_York",
            ["2024-03-08 00:00:00", "2024-03-11 00:00:00"],  # spans US DST change
            ["2024-03-08", "2024-03-11"],
        ),
        (
            "Asia/Tokyo",
            ["2024-06-03 00:00:00", "2024-06-04 00:00:00"],  # +09:00 must not shift to prior UTC day
            ["2024-06-03", "2024-06-04"],
        ),
        (
            "UTC",
            ["2024-06-03 00:00:00", "2024-06-04 00:00:00"],
            ["2024-06-03", "2024-06-04"],
        ),
    ],
)
def test_fetch_prices_preserves_exchange_calendar_date_at_midnight_utc(
    monkeypatch, tz_name, raw_dates, expected_dates
):
    idx = pd.DatetimeIndex([pd.Timestamp(d, tz=tz_name) for d in raw_dates], name="Date")

    class FakeTicker:
        def __init__(self, ticker):
            pass

        def history(self, start=None, end=None, auto_adjust=True):
            return pd.DataFrame(
                {
                    "Open": [100.0, 101.0],
                    "High": [102.0, 103.0],
                    "Low": [99.0, 100.0],
                    "Close": [101.5, 102.5],
                    "Volume": [1000, 2000],
                    "Dividends": [0.0, 0.0],
                    "Stock Splits": [0.0, 0.0],
                },
                index=idx,
            )

    monkeypatch.setattr(data_fetch_mod.yf, "Ticker", FakeTicker)

    df = data_fetch_mod.fetch_prices("TEST", date(2024, 1, 1), date(2024, 12, 31))
    assert list(df.columns) == ["ticker", "ts", "close", "volume"]
    assert [ts.isoformat() for ts in df["ts"]] == [f"{d}T00:00:00+00:00" for d in expected_dates]
