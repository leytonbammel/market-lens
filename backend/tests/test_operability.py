import logging
from contextlib import asynccontextmanager
from datetime import date, datetime, timezone
from types import SimpleNamespace

import pandas as pd
import pytest
from celery.schedules import crontab
from fastapi.testclient import TestClient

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


def test_refresh_all_tickers_refetches_full_range_staggered_and_routes_fred(monkeypatch, caplog):
    secret = "secret_fred_key_in_refresh_test"
    monkeypatch.setenv("FRED_API_KEY", secret)
    monkeypatch.setattr(tasks_mod, "REFRESH_STAGGER_SECONDS", 15)

    stored = [
        ("BTC-USD", date(2020, 1, 1), date(2025, 1, 10)),
        ("FRED:DGS10", date(2019, 6, 1), date(2025, 1, 9)),
        ("SPY", date(2021, 3, 15), date(2025, 1, 10)),
    ]
    monkeypatch.setattr(tasks_mod, "_get_stored_ticker_ranges", lambda: stored)

    dispatched = []

    def fake_ticker_apply_async(args=None, kwargs=None, countdown=None):
        dispatched.append(("ingest_ticker", args, kwargs or {}, countdown))
        return SimpleNamespace(id="t-id")

    def fake_fred_apply_async(args=None, kwargs=None, countdown=None):
        dispatched.append(("ingest_fred", args, kwargs or {}, countdown))
        return SimpleNamespace(id="f-id")

    monkeypatch.setattr(tasks_mod.ingest_ticker, "apply_async", fake_ticker_apply_async)
    monkeypatch.setattr(tasks_mod.ingest_fred, "apply_async", fake_fred_apply_async)

    today_iso = date.today().isoformat()
    with caplog.at_level(logging.DEBUG):
        result = tasks_mod.refresh_all_tickers.run()

    assert result == {
        "status": "ok",
        "scheduled": 3,
        "tickers": ["BTC-USD", "FRED:DGS10", "SPY"],
    }
    assert dispatched == [
        ("ingest_ticker", ("BTC-USD", "2020-01-01", today_iso), {"expect_data": True}, 0),
        ("ingest_fred", ("FRED:DGS10", "2019-06-01", today_iso), {}, 15),
        ("ingest_ticker", ("SPY", "2021-03-15", today_iso), {"expect_data": True}, 30),
    ]
    assert secret not in caplog.text


# --- Yahoo Finance empty-response retry ---


def test_ingest_ticker_retries_empty_response_when_expect_data(monkeypatch):
    monkeypatch.setattr(data_fetch_mod, "fetch_prices", lambda t, s, e: pd.DataFrame())
    retry_calls = []

    def fake_retry(self, exc=None, countdown=None):
        retry_calls.append((str(exc), countdown))
        raise RuntimeError("retry_triggered")

    monkeypatch.setattr(tasks_mod.ingest_ticker, "retry", fake_retry.__get__(tasks_mod.ingest_ticker))

    with pytest.raises(RuntimeError, match="retry_triggered"):
        tasks_mod.ingest_ticker.run("SPY", "2020-01-01", "2025-01-10", expect_data=True)

    assert len(retry_calls) == 1
    assert "SPY" in retry_calls[0][0]
    assert retry_calls[0][1] == 60


def test_ingest_ticker_retries_empty_response_when_stored_rows_exist(monkeypatch):
    monkeypatch.setattr(data_fetch_mod, "fetch_prices", lambda t, s, e: pd.DataFrame())
    monkeypatch.setattr(tasks_mod, "_ticker_has_stored_rows", lambda t: True)
    retry_calls = []

    def fake_retry(self, exc=None, countdown=None):
        retry_calls.append((str(exc), countdown))
        raise RuntimeError("retry_triggered")

    monkeypatch.setattr(tasks_mod.ingest_ticker, "retry", fake_retry.__get__(tasks_mod.ingest_ticker))

    with pytest.raises(RuntimeError, match="retry_triggered"):
        tasks_mod.ingest_ticker.run("SPY", "2020-01-01", "2025-01-10")

    assert len(retry_calls) == 1


def test_ingest_ticker_returns_no_data_for_new_ticker_without_stored_rows(monkeypatch):
    monkeypatch.setattr(data_fetch_mod, "fetch_prices", lambda t, s, e: pd.DataFrame())
    monkeypatch.setattr(tasks_mod, "_ticker_has_stored_rows", lambda t: False)

    out = tasks_mod.ingest_ticker.run("UNKNOWNXYZ", "2020-01-01", "2025-01-10")
    assert out == {"status": "no_data", "ticker": "UNKNOWNXYZ"}
