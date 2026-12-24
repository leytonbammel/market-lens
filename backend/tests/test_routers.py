import pandas as pd
import pytest
from fastapi.testclient import TestClient

import routers.correlations as correlations_router
from conftest import walk
from main import app

RANGE = {"start": "2022-01-01", "end": "2023-12-31"}
PAIR = {"a": "SPY", "b": "FRED:DGS10", **RANGE}


@pytest.fixture
def cache(monkeypatch):
    store = {}
    monkeypatch.setattr(correlations_router, "cache_get", store.get)
    monkeypatch.setattr(correlations_router, "cache_set", lambda k, v, ttl: store.update({k: v}))
    return store


@pytest.fixture
def client(use_prices, cache):
    days = pd.bdate_range("2022-01-03", periods=300, tz="UTC")
    use_prices({"SPY": walk(days, 1), "GLD": walk(days, 2), "FRED:DGS10": walk(days, 3, start=4)})
    return TestClient(app)  # not entered, so the database lifespan never runs


def get(client, path, **params):
    response = client.get(path, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def test_matrix(client, cache):
    out = get(client, "/correlations/matrix", tickers="SPY, GLD,SPY", **RANGE)
    assert set(out) == {"tickers", "missing", "window", "matrix", "observations", "changes", "order"}
    assert out["tickers"] == ["SPY", "GLD"] and out["window"] == 90
    assert len(cache) == 1
    assert get(client, "/correlations/matrix", tickers="GLD,SPY", **RANGE)["tickers"] == ["GLD", "SPY"]


def test_matrix_with_missing_ticker_is_not_cached(client, cache):
    out = get(client, "/correlations/matrix", tickers="SPY,NOPE", **RANGE)
    assert out["missing"] == ["NOPE"] and out["tickers"] == ["SPY"]
    assert cache == {}


def test_pair_endpoints(client):
    chart = get(client, "/pairs/chart", **PAIR)
    assert len(chart["dates"]) == len(chart["a"]) == len(chart["b"]) == 300
    assert (chart["a_kind"], chart["b_kind"]) == ("price", "rate")
    ccf = get(client, "/pairs/ccf", max_lag=7, **PAIR)
    assert set(ccf) == {"lags", "n", "bound", "threshold", "best"} and len(ccf["lags"]) == 15
    assert set(ccf["best"]) == {"lag", "corr", "significant"}
    rolling = get(client, "/pairs/rolling", window=30, **PAIR)
    assert len(rolling["dates"]) == len(rolling["corr"]) == len(rolling["beta"]) > 0
    coint = get(client, "/pairs/cointegration", **PAIR)
    assert set(coint) == {
        "is_cointegrated", "p_value", "interpretation", "hedge_ratio", "intercept", "half_life", "spread",
    }


@pytest.mark.parametrize("path", ["chart", "ccf", "rolling", "cointegration", "scatter"])
@pytest.mark.parametrize("b", ["SPY", "NOPE"])
def test_pair_endpoints_with_same_or_missing_ticker(client, path, b):
    get(client, f"/pairs/{path}", a="SPY", b=b, **RANGE)


def test_asset_stats(client):
    out = get(client, "/assets/stats", tickers="GLD,NOPE,FRED:DGS10", **RANGE)
    assert [r["ticker"] for r in out] == ["GLD", "FRED:DGS10"]
    assert set(out[0]) == {
        "ticker", "kind", "investable", "observations", "start", "end", "last", "total_return",
        "ann_return", "ann_vol", "sharpe", "risk_free", "max_drawdown", "change", "currency",
    }


@pytest.mark.parametrize(
    "path, params",
    [
        ("/correlations/matrix", {"tickers": "SPY,GLD"}),
        ("/assets/stats", {"tickers": "SPY"}),
        ("/assets/series", {"tickers": "SPY"}),
        ("/correlations/leadlag", {"tickers": "SPY,GLD"}),
        ("/correlations/diversification", {"tickers": "SPY,GLD"}),
        ("/macro/series", {"series_id": "FRED:DGS10"}),
        *((f"/pairs/{p}", {"a": "SPY", "b": "GLD"}) for p in ("chart", "ccf", "rolling", "cointegration", "scatter")),
    ],
)
def test_bad_date_is_422(client, path, params):
    assert client.get(path, params={**params, "start": "yesterday", "end": "2023-01-01"}).status_code == 422


def test_ticker_limit_counts_unique_tickers(client):
    many = [f"T{i}" for i in range(26)]
    assert client.get("/correlations/matrix", params={"tickers": ",".join(many), **RANGE}).status_code == 422
    get(client, "/correlations/matrix", tickers=",".join(many[:25] * 2), **RANGE)


def test_scatter(client):
    out = get(client, "/pairs/scatter", **PAIR)
    assert set(out) == {"points", "beta", "alpha", "r2", "n", "x_label", "y_label"}
    assert set(out["points"][0]) == {"date", "x", "y"} and out["n"] == 299
    assert (out["x_label"], out["y_label"]) == ("FRED:DGS10 change", "SPY log return")


def test_lead_lag(client):
    out = get(client, "/correlations/leadlag", tickers="SPY,GLD,FRED:DGS10,NOPE", **RANGE)
    assert out["tested"] == len(out["pairs"]) == 3
    assert set(out["pairs"][0]) == {"leader", "follower", "lag", "corr", "n", "significant"}
    assert all(1 <= row["lag"] <= 10 for row in out["pairs"])
    assert client.get(
        "/correlations/leadlag", params={"tickers": "SPY,GLD", "max_lag": 0, **RANGE}
    ).status_code == 422


def test_asset_series(client):
    out = get(client, "/assets/series", tickers="GLD,NOPE,FRED:DGS10", **RANGE)
    assert list(out) == ["GLD", "FRED:DGS10"]
    assert out["GLD"]["index"][0] == 100 and out["FRED:DGS10"]["drawdown"] is None
    assert len(out["GLD"]["dates"]) == len(out["GLD"]["index"]) == len(out["GLD"]["drawdown"]) == 300


def test_diversification(client):
    out = get(client, "/correlations/diversification", tickers="SPY,GLD,FRED:DGS10", window=60, **RANGE)
    assert set(out) == {"avg_corr", "effective_bets", "n_assets", "reason"} and out["n_assets"] == 2


def test_new_endpoints_with_no_data(client):
    assert get(client, "/correlations/leadlag", tickers="NOPE", **RANGE) == {
        "pairs": [], "tested": 0, "significant_total": 0,
    }
    assert get(client, "/assets/series", tickers="NOPE", **RANGE) == {}
    assert get(client, "/correlations/diversification", tickers="NOPE", **RANGE) == {
        "avg_corr": None, "effective_bets": None, "n_assets": 0, "reason": "too_few_assets",
    }


def test_lead_lag_is_cached_by_version_and_params(client, cache, monkeypatch):
    versions = {"SPY": 1, "GLD": 1}
    monkeypatch.setattr(correlations_router, "get_ticker_versions", lambda tickers: dict(versions))
    first = get(client, "/correlations/leadlag", tickers="SPY,GLD", **RANGE)
    assert list(cache.values()) == [first]
    key = next(iter(cache))
    cache[key] = {"pairs": [], "tested": 99}
    assert get(client, "/correlations/leadlag", tickers="SPY,GLD", **RANGE)["tested"] == 99
    get(client, "/correlations/leadlag", tickers="SPY,GLD", max_lag=5, **RANGE)
    assert len(cache) == 2
    versions["GLD"] = 2
    assert get(client, "/correlations/leadlag", tickers="SPY,GLD", **RANGE) == first


def test_lead_lag_with_missing_ticker_is_not_cached(client, cache):
    get(client, "/correlations/leadlag", tickers="SPY,GLD,NOPE", **RANGE)
    assert cache == {}


def test_asset_series_is_serialised_off_the_event_loop(client, monkeypatch):
    import asyncio
    import services.correlation as service

    class Response(service.JSONResponse):
        def render(self, content):
            with pytest.raises(RuntimeError):
                asyncio.get_running_loop()
            return super().render(content)

    monkeypatch.setattr(service, "JSONResponse", Response)
    assert list(get(client, "/assets/series", tickers="GLD", **RANGE)) == ["GLD"]
