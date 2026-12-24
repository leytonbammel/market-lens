import asyncio
import inspect
import logging
from contextlib import asynccontextmanager
from datetime import date, timedelta
from types import SimpleNamespace

import httpx
import pandas as pd
import pytest
from fastapi.testclient import TestClient

import db.timescale as timescale_mod
import routers.assets as assets_router
import routers.correlations as correlations_router
import routers.macro as macro_router
import seed_demo as seed_demo_mod
import services.cache as cache_mod
import services.data_fetch as data_fetch_mod
import workers.celery_app as celery_app_mod
import workers.tasks as tasks_mod
from conftest import walk
from main import app


# --- /assets/jobs & error sanitization ---


def test_sanitize_error_detail_strips_key_and_urls(monkeypatch):
    secret = "super_secret_fred_key_12345"
    monkeypatch.setenv("FRED_API_KEY", secret)
    raw = (
        f"Client error '400 Bad Request' for url "
        f"'https://api.stlouisfed.org/fred/series/observations?series_id=BAD&api_key={secret}&file_type=json' "
        f"(key={secret})"
    )
    cleaned = data_fetch_mod.sanitize_error_detail(raw)
    assert secret not in cleaned
    assert "stlouisfed.org" not in cleaned
    assert "api_key=" not in cleaned


def test_get_jobs_maps_celery_states_and_sanitizes_detail(monkeypatch):
    secret = "my_secret_fred_key_999"
    monkeypatch.setenv("FRED_API_KEY", secret)

    fake_results = {
        "j-pending": SimpleNamespace(state="PENDING", result=None),
        "j-received": SimpleNamespace(state="RECEIVED", result=None),
        "j-started": SimpleNamespace(state="STARTED", result=None),
        "j-retry": SimpleNamespace(state="RETRY", result=None),
        "j-ok": SimpleNamespace(state="SUCCESS", result={"status": "ok", "ticker": "SPY", "rows": 10}),
        "j-nodata": SimpleNamespace(state="SUCCESS", result={"status": "no_data", "ticker": "NOPE"}),
        "j-fail": SimpleNamespace(
            state="FAILURE",
            result=RuntimeError(
                f"Failed https://api.stlouisfed.org/fred/series/observations?api_key={secret}&series_id=X"
            ),
        ),
    }

    monkeypatch.setattr(assets_router, "AsyncResult", lambda jid, app=None: fake_results[jid])

    client = TestClient(app)
    ids = "j-pending,j-received,j-started,j-retry,j-ok,j-nodata,j-fail,j-ok"
    resp = client.get("/assets/jobs", params={"ids": ids})
    assert resp.status_code == 200
    data = resp.json()
    assert [row["job_id"] for row in data] == [
        "j-pending",
        "j-received",
        "j-started",
        "j-retry",
        "j-ok",
        "j-nodata",
        "j-fail",
    ]
    by_id = {row["job_id"]: row for row in data}
    assert by_id["j-pending"] == {"job_id": "j-pending", "state": "pending", "detail": None}
    assert by_id["j-received"] == {"job_id": "j-received", "state": "pending", "detail": None}
    assert by_id["j-started"] == {"job_id": "j-started", "state": "running", "detail": None}
    assert by_id["j-retry"] == {"job_id": "j-retry", "state": "retrying", "detail": None}
    assert by_id["j-ok"] == {"job_id": "j-ok", "state": "ok", "detail": None}
    assert by_id["j-nodata"] == {"job_id": "j-nodata", "state": "no_data", "detail": None}
    assert by_id["j-fail"]["state"] == "error"
    assert by_id["j-fail"]["detail"] is not None
    assert secret not in by_id["j-fail"]["detail"]
    assert "stlouisfed.org" not in by_id["j-fail"]["detail"]


# --- FRED non-retryable errors & worker behavior ---


def test_fetch_fred_missing_key_raises_non_retryable(monkeypatch):
    monkeypatch.delenv("FRED_API_KEY", raising=False)
    with pytest.raises(data_fetch_mod.FredNonRetryableError, match="FRED_API_KEY"):
        asyncio.run(data_fetch_mod.fetch_fred_series("FRED:DGS10", date(2024, 1, 1), date(2024, 1, 10)))


def test_fetch_fred_4xx_raises_non_retryable_without_leaking_key(monkeypatch):
    secret = "secret_key_4xx"
    monkeypatch.setenv("FRED_API_KEY", secret)

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, params=None):
            req = httpx.Request("GET", url, params=params)
            return httpx.Response(
                400,
                json={"error_code": 400, "error_message": "Bad Request. The series does not exist."},
                request=req,
            )

    monkeypatch.setattr(data_fetch_mod.httpx, "AsyncClient", FakeClient)

    with pytest.raises(data_fetch_mod.FredNonRetryableError) as exc_info:
        asyncio.run(data_fetch_mod.fetch_fred_series("FRED:BADSERIES", date(2024, 1, 1), date(2024, 1, 10)))

    msg = str(exc_info.value)
    assert "400" in msg
    assert "series does not exist" in msg
    assert secret not in msg
    assert "api_key" not in msg


def test_fetch_fred_429_is_retryable_without_leaking_key(monkeypatch):
    secret = "secret_key_429"
    monkeypatch.setenv("FRED_API_KEY", secret)

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, params=None):
            req = httpx.Request("GET", url, params=params)
            return httpx.Response(
                429,
                json={"error_code": 429, "error_message": f"Too Many Requests for api_key={secret}"},
                request=req,
            )

    monkeypatch.setattr(data_fetch_mod.httpx, "AsyncClient", FakeClient)

    with pytest.raises(RuntimeError) as exc_info:
        asyncio.run(data_fetch_mod.fetch_fred_series("FRED:DGS10", date(2024, 1, 1), date(2024, 1, 10)))

    assert not isinstance(exc_info.value, data_fetch_mod.FredNonRetryableError)
    msg = str(exc_info.value)
    assert "429" in msg
    assert secret not in msg
    assert "api_key" not in msg

    retry_args = {}

    def fake_retry(self, exc=None, countdown=None):
        retry_args["exc"] = exc
        retry_args["countdown"] = countdown
        raise RuntimeError("retry_triggered")

    monkeypatch.setattr(tasks_mod.ingest_fred, "retry", fake_retry.__get__(tasks_mod.ingest_fred))

    with pytest.raises(RuntimeError, match="retry_triggered"):
        tasks_mod.ingest_fred.run("FRED:DGS10", "2024-01-01", "2024-01-10")
    assert "429" in str(retry_args["exc"])
    assert secret not in str(retry_args["exc"])


def test_ingest_fred_no_retry_on_missing_key_or_4xx(monkeypatch):
    monkeypatch.delenv("FRED_API_KEY", raising=False)
    retry_called = False

    def fake_retry(self, *args, **kwargs):
        nonlocal retry_called
        retry_called = True
        raise RuntimeError("retried")

    monkeypatch.setattr(tasks_mod.ingest_fred, "retry", fake_retry.__get__(tasks_mod.ingest_fred))

    with pytest.raises(data_fetch_mod.FredNonRetryableError, match="FRED_API_KEY"):
        tasks_mod.ingest_fred.run("FRED:DGS10", "2024-01-01", "2024-01-10")

    assert not retry_called


def test_ingest_fred_retries_on_5xx_and_bumps_version_on_ok(monkeypatch):
    secret = "secret_key_5xx"
    monkeypatch.setenv("FRED_API_KEY", secret)

    # 1) 5xx triggers retry without leaking secret
    async def fail_5xx(series_id, start, end):
        raise RuntimeError("FRED API server error (503) for DGS10")

    monkeypatch.setattr(data_fetch_mod, "fetch_fred_series", fail_5xx)
    retry_args = {}

    def fake_retry(self, exc=None, countdown=None):
        retry_args["exc"] = exc
        retry_args["countdown"] = countdown
        raise RuntimeError("retry_triggered")

    monkeypatch.setattr(tasks_mod.ingest_fred, "retry", fake_retry.__get__(tasks_mod.ingest_fred))

    with pytest.raises(RuntimeError, match="retry_triggered"):
        tasks_mod.ingest_fred.run("FRED:DGS10", "2024-01-01", "2024-01-10")
    assert "503" in str(retry_args["exc"])
    assert secret not in str(retry_args["exc"])

    # 2) Success upserts and bumps ticker version
    sample = pd.DataFrame(
        {"ticker": ["FRED:DGS10"], "ts": [pd.Timestamp("2024-01-02", tz="UTC")], "close": [4.1], "volume": [0]}
    )

    async def ok_fetch(series_id, start, end):
        return sample

    async def no_metadata(series_id):
        return None

    upserted = []
    logged = []
    bumped = []
    monkeypatch.setattr(data_fetch_mod, "fetch_fred_series", ok_fetch)
    monkeypatch.setattr(data_fetch_mod, "fetch_fred_metadata", no_metadata)
    monkeypatch.setattr(tasks_mod, "_has_fred_metadata", lambda ticker: True)
    monkeypatch.setattr(tasks_mod, "_upsert_rows", lambda rows: upserted.extend(rows))
    monkeypatch.setattr(tasks_mod, "_record_fetch_log", lambda *a: logged.append(a))
    monkeypatch.setattr(tasks_mod, "bump_ticker_version", lambda t: bumped.append(t))

    out = tasks_mod.ingest_fred.run("FRED:DGS10", "2024-01-01", "2024-01-10")
    assert out == {"status": "ok", "series_id": "FRED:DGS10", "rows": 1}
    assert len(upserted) == 1
    assert logged == [("FRED:DGS10", date(2024, 1, 1), date(2024, 1, 10))]
    assert bumped == ["FRED:DGS10"]


# --- yfinance inclusive end date & ingest_ticker version bump ---


def test_fetch_prices_adds_one_day_to_end(monkeypatch):
    captured = {}

    class FakeTicker:
        def __init__(self, ticker):
            captured["ticker"] = ticker

        def history(self, start=None, end=None, auto_adjust=True):
            captured["start"] = start
            captured["end"] = end
            captured["auto_adjust"] = auto_adjust
            captured["hide_exceptions"] = data_fetch_mod.yf.config.debug.hide_exceptions
            return pd.DataFrame(
                {"Close": [100.0], "Volume": [1000]},
                index=pd.DatetimeIndex(
                    [pd.Timestamp("2024-01-10 00:00:00", tz="America/New_York")],
                    name="Date",
                ),
            )

    monkeypatch.setattr(data_fetch_mod.yf, "Ticker", FakeTicker)

    end = date(2024, 1, 10)
    df = data_fetch_mod.fetch_prices("SPY", date(2024, 1, 1), end)
    assert captured["ticker"] == "SPY"
    assert captured["start"] == date(2024, 1, 1)
    assert captured["end"] == end + timedelta(days=1)
    assert captured["auto_adjust"] is True
    assert captured["hide_exceptions"] is False
    assert len(df) == 1
    assert df["ts"].iloc[0] == pd.Timestamp("2024-01-10 00:00:00", tz="UTC")


def test_ingest_ticker_bumps_version_after_upsert(monkeypatch):
    sample = pd.DataFrame(
        {"ticker": ["SPY"], "ts": [pd.Timestamp("2024-01-02", tz="UTC")], "close": [470.0], "volume": [100]}
    )
    events = []
    monkeypatch.setattr(data_fetch_mod, "fetch_prices", lambda t, s, e: sample)
    monkeypatch.setattr(tasks_mod, "_upsert_rows", lambda rows: events.append(("upsert", len(rows))))
    monkeypatch.setattr(tasks_mod, "_record_fetch_log", lambda t, s, e: events.append(("log", t)))
    monkeypatch.setattr(tasks_mod, "bump_ticker_version", lambda t: events.append(("bump", t)))

    out = tasks_mod.ingest_ticker.run("SPY", "2024-01-01", "2024-01-10")
    assert out == {"status": "ok", "ticker": "SPY", "rows": 1}
    assert events == [("upsert", 1), ("bump", "SPY"), ("log", "SPY")]


# --- Cache correctness (versions + Yahoo search failure) ---


def test_cache_version_helpers():
    class FakeRedis:
        def __init__(self):
            self.store = {}

        def incr(self, key):
            self.store[key] = int(self.store.get(key, 0)) + 1
            return self.store[key]

        def mget(self, keys):
            return [str(self.store[k]) if k in self.store else None for k in keys]

    fake = FakeRedis()
    old_client = cache_mod._client
    cache_mod._client = fake
    try:
        assert cache_mod.get_ticker_versions(["SPY", "GLD"]) == {"SPY": 0, "GLD": 0}
        assert cache_mod.bump_ticker_version("SPY") == 1
        assert cache_mod.bump_ticker_version("SPY") == 2
        assert cache_mod.get_ticker_versions(["SPY", "GLD"]) == {"SPY": 2, "GLD": 0}
    finally:
        cache_mod._client = old_client


def test_matrix_cache_key_invalidates_when_ticker_version_increments(use_prices, monkeypatch):
    days = pd.bdate_range("2022-01-03", periods=150, tz="UTC")
    use_prices({"SPY": walk(days, 1), "GLD": walk(days, 2)})

    store = {}
    versions = {"SPY": 0, "GLD": 0}
    monkeypatch.setattr(correlations_router, "cache_get", store.get)
    monkeypatch.setattr(correlations_router, "cache_set", lambda k, v, ttl: store.update({k: v}))
    monkeypatch.setattr(
        correlations_router,
        "get_ticker_versions",
        lambda tickers: {t: versions.get(t, 0) for t in tickers},
    )

    client = TestClient(app)
    params = {"tickers": "SPY,GLD", "start": "2022-01-01", "end": "2023-12-31"}
    assert client.get("/correlations/matrix", params=params).status_code == 200
    assert len(store) == 1

    # Bump SPY version -> new cache key must be used
    versions["SPY"] = 1
    assert client.get("/correlations/matrix", params=params).status_code == 200
    assert len(store) == 2


def test_failed_yahoo_search_is_not_cached(monkeypatch):
    store = {}
    monkeypatch.setattr(assets_router, "cache_get", store.get)
    monkeypatch.setattr(assets_router, "cache_set", lambda k, v, ttl: store.update({k: v}))

    class FailingClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, *args, **kwargs):
            raise httpx.ConnectError("network down")

    monkeypatch.setattr(assets_router.httpx, "AsyncClient", FailingClient)

    client = TestClient(app)
    resp = client.get("/assets/search", params={"q": "treasury"})
    assert resp.status_code == 200
    assert any(item["ticker"] == "FRED:DGS10" for item in resp.json())
    assert store == {}


# --- LoadRequest validation ---


def test_load_request_defaults_and_validation(monkeypatch):
    queued = []

    class FakeTask:
        def __init__(self, name):
            self.name = name

        def apply_async(self, args, task_id):
            ticker, start, end = args
            queued.append((self.name, ticker, start, end))
            return SimpleNamespace(id=f"job-{ticker}")

    async def no_logs(tickers):
        return {}

    monkeypatch.setattr(assets_router, "touch_and_get_fetch_logs", no_logs)
    monkeypatch.setattr(tasks_mod, "ingest_ticker", FakeTask("ticker"))
    monkeypatch.setattr(tasks_mod, "ingest_fred", FakeTask("fred"))

    client = TestClient(app)
    resp = client.post(
        "/assets/load",
        json={"tickers": ["SPY", "FRED:DGS10", "BTC-USD", "DX-Y.NYB", "CL=F", "^GSPC"]},
    )
    assert resp.status_code == 200, resp.text
    assert len(resp.json()["jobs"]) == 6
    assert resp.json()["fresh"] == []
    assert queued[0] == ("ticker", "SPY", "2020-01-01", date.today().isoformat())
    assert queued[1] == ("fred", "FRED:DGS10", "2020-01-01", date.today().isoformat())


@pytest.mark.parametrize(
    "payload",
    [
        {"tickers": []},
        {"tickers": [f"T{i}" for i in range(26)]},
        {"tickers": ["BAD TICKER"]},
        {"tickers": ["SPY;DROP"]},
        {"tickers": ["A" * 21]},
        {"tickers": ["SPY"], "start": "not-a-date"},
        {"tickers": ["SPY"], "start": "2024-05-01", "end": "2024-01-01"},
    ],
)
def test_load_request_invalid_payloads_return_422(payload):
    client = TestClient(app)
    resp = client.post("/assets/load", json=payload)
    assert resp.status_code == 422


# --- init_db separate transaction ---


def test_init_db_runs_create_hypertable_in_separate_transaction(monkeypatch):
    tx_log = []

    class FakeConn:
        def __init__(self, tx_id):
            self.tx_id = tx_id

        async def run_sync(self, fn):
            tx_log.append(("create_all", self.tx_id))

        async def execute(self, stmt):
            sql = str(stmt)
            if "pg_advisory_xact_lock" in sql:
                tx_log.append(("advisory_lock", self.tx_id))
                return
            if "ALTER TABLE uploaded_series ADD COLUMN IF NOT EXISTS kind" in sql:
                tx_log.append(("add_kind", self.tx_id))
                return
            tx_log.append(("create_hypertable", self.tx_id))
            raise RuntimeError("TimescaleDB extension not installed")

    class FakeEngine:
        def __init__(self):
            self.tx_counter = 0

        @asynccontextmanager
        async def begin(self):
            self.tx_counter += 1
            tx_id = self.tx_counter
            tx_log.append(("begin", tx_id))
            try:
                yield FakeConn(tx_id)
            except Exception:
                tx_log.append(("rollback", tx_id))
                raise
            else:
                tx_log.append(("commit", tx_id))

    monkeypatch.setattr(timescale_mod, "engine", FakeEngine())

    asyncio.run(timescale_mod.init_db())
    assert tx_log == [
        ("begin", 1),
        ("advisory_lock", 1),
        ("create_all", 1),
        ("add_kind", 1),
        ("commit", 1),
        ("begin", 2),
        ("advisory_lock", 2),
        ("create_hypertable", 2),
        ("rollback", 2),
    ]


# --- seed_demo.py ---


def test_seed_demo_is_deterministic_and_prints_synthetic(monkeypatch, capsys):
    fixed_end = date(2025, 1, 15)
    rows_a = seed_demo_mod.generate_demo_rows(end_date=fixed_end, seed=42)
    rows_b = seed_demo_mod.generate_demo_rows(end_date=fixed_end, seed=42)
    assert rows_a == rows_b

    tickers = {r["ticker"] for r in rows_a}
    assert tickers == {"SPY", "GLD", "TLT", "BTC-USD", "DX-Y.NYB", "CL=F", "FRED:DGS10"}
    assert all(r["ts"].tzinfo is not None for r in rows_a)

    upserted = []
    cleared = []

    def upsert(rows):
        assert cleared, "a failure after the upsert would leave synthetic data marked fresh"
        upserted.extend(rows)

    monkeypatch.setattr(seed_demo_mod, "_existing_demo_tickers", lambda tickers: [])
    monkeypatch.setattr(tasks_mod, "_upsert_rows", upsert)
    quoted = []
    monkeypatch.setattr(tasks_mod, "_store_asset_quote", lambda t, code, kind: quoted.append(t))
    monkeypatch.setattr(seed_demo_mod, "_clear_demo_fetch_log", lambda tickers: cleared.extend(tickers))
    monkeypatch.setattr(cache_mod, "bump_ticker_version", lambda t: 1)

    count = seed_demo_mod.seed_demo(end_date=fixed_end, seed=42)
    captured = capsys.readouterr().out
    assert "SYNTHETIC" in captured
    assert count == len(upserted) == len(rows_a)
    assert cleared == seed_demo_mod.DEMO_TICKERS
    assert [*quoted, "FRED:DGS10"] == seed_demo_mod.DEMO_TICKERS


def test_seed_demo_refuses_when_rows_exist_unless_forced(monkeypatch, capsys):
    upserted = []
    monkeypatch.setattr(seed_demo_mod, "_existing_demo_tickers", lambda tickers: ["GLD", "SPY"])
    monkeypatch.setattr(tasks_mod, "_upsert_rows", lambda rows: upserted.extend(rows))
    monkeypatch.setattr(tasks_mod, "_store_asset_quote", lambda *a: None)
    monkeypatch.setattr(seed_demo_mod, "_clear_demo_fetch_log", lambda tickers: None)
    monkeypatch.setattr(cache_mod, "bump_ticker_version", lambda t: 1)

    with pytest.raises(SystemExit) as exc_info:
        seed_demo_mod.seed_demo(end_date=date(2025, 1, 15), seed=42, force=False)
    assert exc_info.value.code != 0
    assert upserted == []
    err = capsys.readouterr().err
    assert "GLD" in err and "SPY" in err and "--force" in err

    # With --force via CLI entrypoint, seeding proceeds
    assert seed_demo_mod.main(["--force"]) == 0
    assert len(upserted) > 0


# --- Review fixes: httpx log suppression, jobs cap/sync/timeouts, macro errors ---


def test_fetch_fred_does_not_log_api_key_at_info(monkeypatch, caplog):
    secret = "ultra_secret_fred_key_log_test"
    monkeypatch.setenv("FRED_API_KEY", secret)

    transport = httpx.MockTransport(
        lambda request: httpx.Response(
            200,
            json={"observations": [{"date": "2024-01-02", "value": "4.10"}]},
            request=request,
        )
    )
    real_async_client = httpx.AsyncClient

    def client_with_mock_transport(*args, **kwargs):
        kwargs["transport"] = transport
        return real_async_client(*args, **kwargs)

    monkeypatch.setattr(data_fetch_mod.httpx, "AsyncClient", client_with_mock_transport)

    with caplog.at_level(logging.INFO):
        df = asyncio.run(
            data_fetch_mod.fetch_fred_series("FRED:DGS10", date(2024, 1, 1), date(2024, 1, 10))
        )

    assert len(df) == 1
    assert secret not in caplog.text
    assert "api_key" not in caplog.text


def test_get_jobs_is_sync_and_caps_at_50_ids(monkeypatch):
    assert not inspect.iscoroutinefunction(assets_router.get_jobs)
    monkeypatch.setattr(
        assets_router,
        "AsyncResult",
        lambda jid, app=None: SimpleNamespace(state="PENDING", result=None),
    )

    client = TestClient(app)
    ids_50 = ",".join(f"job-{i}" for i in range(50))
    assert client.get("/assets/jobs", params={"ids": ids_50}).status_code == 200

    ids_51 = ",".join(f"job-{i}" for i in range(51))
    assert client.get("/assets/jobs", params={"ids": ids_51}).status_code == 422


def test_celery_redis_socket_timeouts_configured():
    assert celery_app_mod.celery_app.conf.redis_socket_timeout == 5
    assert celery_app_mod.celery_app.conf.redis_socket_connect_timeout == 5


def test_macro_series_maps_fred_errors_to_400_and_502_with_sanitized_detail(monkeypatch):
    secret = "macro_secret_fred_key_777"
    monkeypatch.setenv("FRED_API_KEY", secret)

    async def raise_non_retryable(series_id, start, end):
        raise data_fetch_mod.FredNonRetryableError(
            f"Bad request for https://api.stlouisfed.org/fred?api_key={secret}"
        )

    monkeypatch.setattr(macro_router, "fetch_fred_series", raise_non_retryable)
    client = TestClient(app)
    resp_400 = client.get(
        "/macro/series",
        params={"series_id": "FRED:BAD", "start": "2024-01-01", "end": "2024-01-10"},
    )
    assert resp_400.status_code == 400
    assert secret not in resp_400.json()["detail"]
    assert "api_key" not in resp_400.json()["detail"]

    async def raise_upstream(series_id, start, end):
        raise RuntimeError(
            f"Upstream 503 https://api.stlouisfed.org/fred?api_key={secret}&series_id=DGS10"
        )

    monkeypatch.setattr(macro_router, "fetch_fred_series", raise_upstream)
    resp_502 = client.get(
        "/macro/series",
        params={"series_id": "FRED:DGS10", "start": "2024-01-01", "end": "2024-01-10"},
    )
    assert resp_502.status_code == 502
    assert secret not in resp_502.json()["detail"]
    assert "api_key" not in resp_502.json()["detail"]
