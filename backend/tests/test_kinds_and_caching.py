"""Yield and non-investable tickers, diversification reasons, scanner totals and caching."""
import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

import routers.correlations as correlations_router
from conftest import walk
from main import app
from services import stats

RANGE = {"start": "2022-01-01", "end": "2023-12-31"}
DAYS = pd.bdate_range("2022-01-03", periods=400, tz="UTC")
CPI = "FRED:CPIAUCSL"


@pytest.fixture
def cache(monkeypatch):
    store = {}
    monkeypatch.setattr(correlations_router, "cache_get", store.get)
    monkeypatch.setattr(correlations_router, "cache_set", lambda k, v, ttl: store.update({k: v}))
    return store


@pytest.fixture
def client(use_prices, cache):
    use_prices({"SPY": walk(DAYS, 1), "GLD": walk(DAYS, 2)})
    return TestClient(app)


# --- kinds and investability ------------------------------------------------


@pytest.mark.parametrize("ticker", ["^TNX", "^IRX", "^FVX", "^TYX"])
def test_yahoo_yields_are_rates(ticker):
    assert stats.kind_of(ticker) == "rate"


def test_cpi_keeps_log_changes_but_is_not_treated_as_an_investment():
    assert stats.kind_of(CPI) == "price"
    frame = pd.DataFrame({"SPY": walk(DAYS, 1), CPI: walk(DAYS, 2), "GLD": walk(DAYS, 3)})
    cpi, spy = stats.asset_stats(frame, [CPI, "SPY"])
    assert cpi["investable"] is False and cpi["sharpe"] is None and cpi["total_return"] is not None
    assert spy["investable"] is True and spy["sharpe"] is not None
    series = stats.asset_series(frame, [CPI, "SPY"])
    assert series[CPI]["investable"] is False and series["SPY"]["investable"] is True
    assert stats.diversification(frame, list(frame), 90) == stats.diversification(frame, ["SPY", "GLD"], 90)


def test_diversification_says_why_effective_bets_is_missing():
    a, b, c = walk(DAYS, 1), walk(DAYS, 2), walk(DAYS, 3)
    reason = lambda frame, window=90: stats.diversification(pd.DataFrame(frame), list(frame), window)["reason"]
    assert reason({"A": a, "B": b}) is None
    assert reason({"A": a}) == "too_few_assets"
    assert reason({"A": a[:150], "B": b[200:], "C": c}) == "missing_overlap"
    many = {t: walk(DAYS, i) for i, t in enumerate("ABCDEF")}
    assert reason(many, 11) == "too_few_observations"


# --- scanner and caching -----------------------------------------------------


def test_significant_total_counts_past_the_row_limit_and_significant_rows_come_first():
    lead = np.random.default_rng(0).normal(0, 0.01, len(DAYS))
    frame = {"L": 100 * np.exp(np.cumsum(lead))}
    for i in range(9):
        own = np.random.default_rng(i + 1).normal(0, 0.002, len(DAYS))
        frame[f"F{i}"] = 100 * np.exp(np.cumsum(np.roll(lead, i + 1) + own))
    out = stats.lead_lag(pd.DataFrame(frame, index=DAYS), list(frame), 10)
    assert out["tested"] == 45 and len(out["pairs"]) == 25
    assert out["significant_total"] > 25 and all(r["significant"] for r in out["pairs"])


def test_diversification_is_cached_by_version_unless_a_ticker_is_missing(client, cache, monkeypatch):
    versions = {"SPY": 1}
    monkeypatch.setattr(correlations_router, "get_ticker_versions", lambda tickers: dict(versions))
    get = lambda tickers: client.get("/correlations/diversification", params={"tickers": tickers, **RANGE}).json()
    get("SPY,NOPE")
    assert cache == {}
    first = get("SPY,GLD")
    assert list(cache.values()) == [first]
    versions["SPY"] = 2
    get("SPY,GLD")
    assert len(cache) == 2
