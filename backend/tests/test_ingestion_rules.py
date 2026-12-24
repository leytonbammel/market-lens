"""Yahoo retry behaviour, the ticker rule, load range limits and job states."""
from datetime import date, timedelta
from types import SimpleNamespace

import httpx
import pandas as pd
import pytest
from fastapi.testclient import TestClient
from yfinance.data import YfData
from yfinance.exceptions import YFPricesMissingError

import routers.assets as assets_router
import routers.correlations as correlations_router
import services.data_fetch as data_fetch_mod
import workers.tasks as tasks_mod
from conftest import walk
from main import app

RANGE = {"start": "2022-01-01", "end": "2023-12-31"}
DAYS = pd.bdate_range("2022-01-03", periods=400, tz="UTC")


# --- yfinance -------------------------------------------------------------


def test_fetch_prices_does_not_replay_a_cached_yahoo_failure(monkeypatch):
    calls = []

    def fake_get(self, url, params=None, timeout=None):
        calls.append(url)
        return SimpleNamespace(status_code=503)

    class FakeTicker:
        def __init__(self, ticker):
            pass

        def history(self, **kwargs):
            YfData().cache_get(url="https://example.test/tz", params={"range": "1d"})
            raise ConnectionError("503")

    monkeypatch.setattr(YfData, "get", fake_get)
    monkeypatch.setattr(data_fetch_mod.yf, "Ticker", FakeTicker)
    YfData.cache_get.cache_clear()
    for _ in range(2):
        with pytest.raises(ConnectionError):
            data_fetch_mod.fetch_prices("SPY", date(2024, 1, 1), date(2024, 1, 10))
    assert len(calls) == 2
    YfData.cache_get.cache_clear()


@pytest.mark.parametrize(
    "reason, missing",
    [
        ("No data found, symbol may be delisted", True),
        ("Data doesn't exist for startDate = 1, endDate = 2", True),
        ("Internal Server Error", False),
        ("Too Many Requests", False),
    ],
)
def test_only_known_yahoo_reasons_mean_no_data(monkeypatch, reason, missing):
    class FakeTicker:
        def __init__(self, ticker):
            pass

        def history(self, **kwargs):
            raise YFPricesMissingError("SPY", " (1d)", yahoo_reason=reason)

    monkeypatch.setattr(data_fetch_mod.yf, "Ticker", FakeTicker)
    fetch = lambda: data_fetch_mod.fetch_prices("SPY", date(2024, 1, 1), date(2024, 1, 10))
    if missing:
        assert fetch().empty
    else:
        with pytest.raises(YFPricesMissingError):
            fetch()


class _EmptyTicker:
    def __init__(self, ticker):
        pass

    def history(self, **kwargs):
        return pd.DataFrame()


def _fetch_as(monkeypatch, pid):
    monkeypatch.setattr(data_fetch_mod.os, "getpid", lambda: pid)
    return data_fetch_mod.fetch_prices("SPY", date(2024, 1, 1), date(2024, 1, 10))


def test_yfinance_cache_gets_one_private_directory_per_process(monkeypatch, tmp_path):
    locations: list[str] = []
    monkeypatch.setattr(data_fetch_mod, "_configured_yf_cache_pid", None)
    monkeypatch.setattr(data_fetch_mod.tempfile, "tempdir", str(tmp_path))
    monkeypatch.setattr(data_fetch_mod.yf, "set_tz_cache_location", locations.append)
    monkeypatch.setattr(data_fetch_mod.yf, "Ticker", _EmptyTicker)
    # A name that others can predict could already exist and belong to someone else.
    (tmp_path / "marketlens-yf-cache-1111").write_text("")

    for pid in (1111, 1111, 2222):
        _fetch_as(monkeypatch, pid)

    assert len(set(locations)) == len(locations) == 2
    for path in locations:
        assert data_fetch_mod.os.stat(path).st_mode & 0o777 == 0o700


@pytest.mark.parametrize("broken", ["mkdtemp", "set_tz_cache_location"])
def test_yfinance_cache_setup_failure_does_not_stop_a_fetch(monkeypatch, tmp_path, caplog, broken):
    calls = []

    def fail(*args, **kwargs):
        calls.append(args)
        raise OSError("read-only file system")

    monkeypatch.setattr(data_fetch_mod, "_configured_yf_cache_pid", None)
    monkeypatch.setattr(data_fetch_mod.tempfile, "tempdir", str(tmp_path))
    monkeypatch.setattr(data_fetch_mod.yf, "set_tz_cache_location", lambda path: None)
    monkeypatch.setattr(data_fetch_mod.yf, "Ticker", _EmptyTicker)
    owner = data_fetch_mod.tempfile if broken == "mkdtemp" else data_fetch_mod.yf
    monkeypatch.setattr(owner, broken, fail)

    assert _fetch_as(monkeypatch, 1111).empty
    assert _fetch_as(monkeypatch, 1111).empty
    assert len(calls) == 1  # not tried again for every ticker
    assert "read-only file system" in caplog.text


# --- ticker rule and load range -------------------------------------------


@pytest.fixture
def queued(monkeypatch):
    jobs = []

    async def no_logs(tickers):
        return {}

    def apply_async(args, task_id):
        jobs.append(args)
        return SimpleNamespace(id=task_id)

    task = SimpleNamespace(apply_async=apply_async)
    monkeypatch.setattr(assets_router, "touch_and_get_fetch_logs", no_logs)
    monkeypatch.setattr(tasks_mod, "ingest_ticker", task)
    monkeypatch.setattr(tasks_mod, "ingest_fred", task)
    return jobs


@pytest.fixture
def cache(monkeypatch):
    store = {}
    for router in (correlations_router, assets_router):
        monkeypatch.setattr(router, "cache_get", store.get)
        monkeypatch.setattr(router, "cache_set", lambda k, v, ttl: store.update({k: v}))
    return store


@pytest.fixture
def client(use_prices, cache):
    use_prices({"SPY": walk(DAYS, 1), "GLD": walk(DAYS, 2), "M&M.NS": walk(DAYS, 3)})
    return TestClient(app)


def test_load_accepts_every_character_yahoo_uses(client, queued):
    tickers = ["M&M.NS", "NIFTY_FIN_SERVICE.NS", "^GSPC", "CL=F", "BRK-B"]
    assert client.post("/assets/load", json={"tickers": tickers}).status_code == 200
    assert [job[0] for job in queued] == tickers


def test_load_caps_the_end_date(client, queued):
    latest = date.today() + timedelta(days=1)
    body = {"tickers": ["SPY"], "start": "2024-01-01", "end": "9999-12-31"}
    assert client.post("/assets/load", json=body).status_code == 200
    assert queued == [("SPY", "2024-01-01", latest.isoformat())]
    assert client.post("/assets/load", json={**body, "start": "9999-01-01"}).status_code == 422


def test_ampersand_ticker_reads_back(client):
    out = client.get("/correlations/matrix", params={"tickers": "SPY,M&M.NS", **RANGE}).json()
    assert out["tickers"] == ["SPY", "M&M.NS"]


@pytest.mark.parametrize("bad", ["SPY\x00", "A B", "SPY/../x", "X" * 21, "SPY\nX", ""])
def test_malformed_ticker_is_422_on_read_endpoints(client, bad):
    for path in ("matrix", "leadlag", "diversification"):
        if bad:
            assert client.get(f"/correlations/{path}", params={"tickers": f"GLD,{bad}", **RANGE}).status_code == 422
    for path in ("stats", "series", "coverage"):
        if bad:
            assert client.get(f"/assets/{path}", params={"tickers": bad, **RANGE}).status_code == 422
    for path in ("chart", "ccf", "rolling", "cointegration", "scatter"):
        assert client.get(f"/pairs/{path}", params={"a": bad, "b": "GLD", **RANGE}).status_code == 422
        assert client.get(f"/pairs/{path}", params={"a": "GLD", "b": bad, **RANGE}).status_code == 422
    assert client.get("/macro/series", params={"series_id": bad, **RANGE}).status_code == 422


def test_search_only_offers_tickers_that_can_be_loaded(client, cache, monkeypatch):
    quotes = [{"symbol": s} for s in ("M&M.NS", "BAD SYMBOL", "WAY-TOO-LONG-TO-BE-A-TICKER")]

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, *args, **kwargs):
            return SimpleNamespace(raise_for_status=lambda: None, json=lambda: {"quotes": quotes})

    monkeypatch.setattr(assets_router.httpx, "AsyncClient", FakeClient)
    out = client.get("/assets/search", params={"q": "zzz"}).json()
    assert [r["ticker"] for r in out] == ["M&M.NS"]


# --- job states ------------------------------------------------------------


def test_retry_is_reported_as_retrying_without_the_api_key(client, monkeypatch):
    monkeypatch.setattr(
        assets_router,
        "AsyncResult",
        lambda job_id, app: SimpleNamespace(state="RETRY", result=RuntimeError("503 for ?api_key=abc123")),
    )
    (job,) = client.get("/assets/jobs", params={"ids": "x"}).json()
    assert job["state"] == "retrying" and "503" in job["detail"] and "abc123" not in job["detail"]


def test_search_drops_option_contracts_labels_types_and_finds_share_classes(
    client, cache, monkeypatch
):
    asked = []

    class Response:
        def raise_for_status(self):
            pass

        def json(self):
            return {
                "quotes": [
                    {"symbol": "BRKB270115P00530000", "quoteType": "OPTION"},
                    {"symbol": "BRK-B", "quoteType": "EQUITY"},
                    {"symbol": "^GSPC", "quoteType": "INDEX"},
                    {"symbol": "GC=F", "quoteType": "FUTURE"},
                    {"symbol": "EURUSD=X", "quoteType": "CURRENCY"},
                    {"symbol": "VFIAX", "quoteType": "MUTUALFUND"},
                ]
            }

    async def fake_get(self, url, params=None, **kwargs):
        asked.append(params["q"])
        return Response()

    monkeypatch.setattr("httpx.AsyncClient.get", fake_get)
    out = client.get("/assets/search", params={"q": "brk.b"}).json()
    assert [(r["ticker"], r["type"]) for r in out] == [
        ("BRK-B", "stock"),
        ("^GSPC", "index"),
        ("GC=F", "future"),
        ("EURUSD=X", "fx"),
        ("VFIAX", "fund"),
    ]
    client.get("/assets/search", params={"q": "VOD.L"})
    assert asked == ["BRK-B", "VOD.L"]


@pytest.mark.parametrize(
    "failure, query, expected",
    [
        (httpx.ConnectError("down"), "toyota", 503),
        (429, "toyota", 503),
        (502, "toyota", 503),
        (400, "日本", 200),  # Yahoo refuses the characters: there really is no match
        (502, "treasury", 200),  # the FRED matches are still useful
    ],
)
def test_a_search_outage_is_not_reported_as_no_results(
    client, cache, monkeypatch, failure, query, expected
):
    async def fake_get(self, url, **kwargs):
        if isinstance(failure, Exception):
            raise failure
        return httpx.Response(failure, request=httpx.Request("GET", url))

    monkeypatch.setattr("httpx.AsyncClient.get", fake_get)
    assert client.get("/assets/search", params={"q": query}).status_code == expected
