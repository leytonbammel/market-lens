import json
from datetime import date

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

import routers.correlations as correlations_router
from conftest import walk
from main import app
from services import stats

DAYS = pd.bdate_range("2020-01-01", periods=400)
RANGE = {"start": "2020-01-01", "end": "2023-12-31"}


def portfolio(columns, weights):
    out = stats.portfolio(pd.DataFrame(columns), list(columns), weights)
    json.dumps(out, allow_nan=False)
    return out


def stress(columns, tickers, benchmark="SPY"):
    out = stats.stress_correlations(pd.DataFrame(columns), tickers, benchmark)
    json.dumps(out, allow_nan=False)
    return out


def prices_from(changes, index):
    return pd.Series(100 * np.exp(np.cumsum(changes)), index=index)


# --- portfolio -------------------------------------------------------------


def test_portfolio_is_rebalanced_daily():
    days = DAYS[:3]
    out = portfolio({"A": pd.Series([100, 200, 100.0], days), "B": pd.Series([50, 50, 50.0], days)}, [3, 3])
    assert out["weights"] == {"A": 0.5, "B": 0.5}
    # +50% then -25%; buying and holding would have ended back at 100.
    assert out["index"] == [100, 150, 112.5]
    assert out["drawdown"] == [0, 0, -0.25] and out["max_drawdown"] == -0.25
    assert out["dates"][0] == "2020-01-01"
    assert out["ann_return"] is None and out["sharpe"] is None  # too short to annualise


def test_single_asset_portfolio_matches_asset_stats():
    columns = {"A": walk(DAYS, 1)}
    out, alone = portfolio(columns, [7]), stats.asset_stats(pd.DataFrame(columns), ["A"])[0]
    assert out["ann_return"] == pytest.approx(alone["ann_return"], abs=1e-4)
    assert out["max_drawdown"] == alone["max_drawdown"]
    assert out["ann_vol"] == pytest.approx(alone["ann_vol"], rel=0.02)  # simple against log returns
    assert out["risk_contribution"] == {"A": 1}


def test_risk_contributions_sum_to_one_and_can_be_negative():
    a = np.random.default_rng(1).normal(0, 0.01, len(DAYS))
    out = portfolio({"A": prices_from(a, DAYS), "HEDGE": prices_from(-0.5 * a, DAYS)}, [0.8, 0.2])
    shares = out["risk_contribution"]
    assert sum(shares.values()) == pytest.approx(1, abs=1e-5)
    assert shares["HEDGE"] == pytest.approx(-0.1 / 0.7, abs=0.01)


def test_portfolio_excludes_and_renormalises():
    oil = walk(DAYS, 3)
    oil.iloc[200] = -37
    columns = {"A": walk(DAYS, 1), "FRED:DGS10": walk(DAYS, 2), "CL=F": oil, "B": walk(DAYS, 4)}
    out = stats.portfolio(pd.DataFrame(columns), [*columns, "NOPE"], [1, 5, 5, 3, 5])
    assert out["weights"] == {"A": 0.25, "B": 0.75}
    assert out["excluded"] == [
        {"ticker": "FRED:DGS10", "reason": "not_investable"},
        {"ticker": "CL=F", "reason": "non_positive_price"},  # skipping the day would hide the loss
        {"ticker": "NOPE", "reason": "no_data"},
    ]
    assert out["reason"] is None


def test_zero_weight_asset_does_not_shorten_the_history():
    out = portfolio({"A": walk(DAYS, 1), "NEW": walk(DAYS[-20:], 2)}, [1, 0])
    assert len(out["dates"]) == len(DAYS)
    assert out["weights"] == {"A": 1, "NEW": 0} and out["risk_contribution"] == {"A": 1, "NEW": 0}


def test_portfolio_uses_common_dates_across_weekends():
    every_day = pd.date_range("2020-01-01", periods=560)
    out = portfolio({"SPY": walk(DAYS, 1), "BTC-USD": walk(every_day, 2)}, [1, 1])
    assert out["dates"] == DAYS.strftime("%Y-%m-%d").tolist()


def test_portfolio_aligns_monthly_with_daily_series():
    months = pd.date_range("2020-01-01", periods=15, freq="MS")
    out = portfolio({"A": walk(DAYS, 1), "CSV:M": walk(months, 2)}, [1, 1])
    assert len(out["dates"]) == 15


def test_portfolio_names_the_asset_that_limits_its_history():
    old, new = walk(DAYS, 1), walk(DAYS[100:], 2)
    assert portfolio({"OLD": old, "NEW": new}, [1, 1])["limited_by"] == "NEW"
    assert portfolio({"OLD": old, "NEW": new}, [1, 0])["limited_by"] is None
    assert portfolio({"OLD": old, "ALSO": walk(DAYS, 3)}, [1, 1])["limited_by"] is None
    # A few days' difference (a weekend, a holiday) does not cut anything worth reporting.
    for gap in (1, 2, 3):
        assert portfolio({"OLD": old, "LATE": walk(DAYS[gap:], 2)}, [1, 1])["limited_by"] is None
    assert portfolio({"OLD": old, "LATE": walk(DAYS[8:], 2)}, [1, 1])["limited_by"] == "LATE"
    # A month's label is its first day, before the daily series' first date.
    months = walk(pd.date_range("2020-01-01", periods=15, freq="MS"), 2)
    assert portfolio({"OLD": old.iloc[3:], "CSV:M": months}, [1, 1])["limited_by"] is None


def test_portfolio_reports_the_frequency_it_was_reduced_to():
    months = walk(pd.date_range("2020-01-01", periods=15, freq="MS"), 2)
    weeks = walk(pd.date_range("2020-01-06", periods=70, freq="7D"), 3)
    day = walk(DAYS, 1)

    def frequency(columns, weights):
        out = portfolio(columns, weights)
        return out["frequency"], out["frequency_limited_by"]

    assert frequency({"A": day, "B": walk(DAYS, 4)}, [1, 1]) == ("daily", None)
    assert frequency({"A": day, "CSV:M": months}, [1, 1]) == ("monthly", "CSV:M")
    assert frequency({"A": day, "CSV:M": months}, [1, 0]) == ("daily", None)  # not held
    assert frequency({"A": day, "W": weeks}, [1, 1]) == ("weekly", "W")
    assert frequency({"W": weeks, "CSV:M": months}, [1, 1]) == ("monthly", "CSV:M")
    assert frequency({"M": months, "N": months * 2}, [1, 1]) == ("monthly", None)  # nothing lost
    assert frequency({"FRED:DGS10": day}, [1]) == (None, None)


def test_portfolio_names_the_asset_that_cuts_the_end():
    full, short = walk(DAYS, 1), walk(DAYS[:300], 2)
    out = portfolio({"A": full, "OLD": short}, [1, 1])
    assert out["end_limited_by"] == "OLD" and out["limited_by"] is None
    assert portfolio({"A": full, "OLD": short}, [1, 0])["end_limited_by"] is None
    for gap in (1, 4):  # up to a week is a holiday or a late update
        assert portfolio({"A": full, "B": walk(DAYS[:-gap], 2)}, [1, 1])["end_limited_by"] is None
    assert portfolio({"A": full, "B": walk(DAYS[:-8], 2)}, [1, 1])["end_limited_by"] == "B"


def test_monthly_labels_do_not_look_like_a_cut_end():
    """A month is labelled with its first day, but covers the daily data up to its last."""
    days = pd.bdate_range("2020-01-01", "2021-06-29")
    day, other = walk(days, 1), walk(days[:-12], 3)
    covered = walk(pd.date_range("2020-01-01", "2021-06-01", freq="MS"), 2)
    assert portfolio({"A": day, "M": covered}, [1, 1])["end_limited_by"] is None
    # Two weeks missing in the last common month cut nothing from monthly data.
    assert portfolio({"A": day, "B": other, "M": covered}, [1, 1, 1])["end_limited_by"] is None
    assert portfolio({"A": day, "M": covered[:-2]}, [1, 1])["end_limited_by"] == "M"
    assert portfolio({"A": day[:-60], "M": covered}, [1, 1])["end_limited_by"] == "A"


def test_two_monthly_values_are_monthly():
    """Over about two months a monthly series has two values, which is one gap to judge by."""
    days = pd.bdate_range("2021-05-03", "2021-06-30")
    months = walk(pd.date_range("2021-05-01", periods=2, freq="MS"), 2)
    alone = portfolio({"M": months}, [1])
    assert alone["frequency"] == "monthly" and alone["dates"] == ["2021-05-01", "2021-06-01"]
    mixed = portfolio({"A": walk(days, 1), "M": months}, [1, 1])
    assert (mixed["frequency"], mixed["frequency_limited_by"]) == ("monthly", "M")
    assert mixed["dates"] == ["2021-05-01", "2021-06-01"]
    # Two daily values, even over a long holiday, are still daily.
    assert portfolio({"A": walk(days[[0, 8]], 1)}, [1])["frequency"] == "daily"


def test_portfolio_names_series_that_stop_within_the_last_period():
    days = pd.bdate_range("2020-01-01", "2021-06-29")
    day, stale = walk(days, 1), walk(days[:-12], 3)
    months = walk(pd.date_range("2020-01-01", "2021-06-01", freq="MS"), 2)
    flag = [{"ticker": "B", "last": "2021-06-11"}]

    def flagged(columns, weights=None, end=None):
        frame, weights = pd.DataFrame(columns), weights or [1] * len(columns)
        return stats.portfolio(frame, list(columns), weights, end=end)["stale_in_last_period"]

    assert flagged({"A": day, "B": stale, "M": months}) == flag
    assert flagged({"A": day, "B": stale, "M": months}, [1, 0, 1]) == []  # not held
    assert flagged({"A": day, "B": walk(days[:-4], 3), "M": months}) == []  # a late update
    assert flagged({"A": day, "B": stale}) == []  # daily values: end_limited_by covers it
    # Without another daily series, the requested end tells; the month may not be over by then.
    assert flagged({"B": stale, "M": months}) == []
    assert flagged({"B": stale, "M": months}, end=date(2021, 12, 31)) == flag
    assert flagged({"B": stale, "M": months}, end=date(2021, 6, 14)) == []
    # Cut off a month early, it is named as the end's limit instead.
    out = portfolio({"A": day, "B": walk(days[:-30], 3), "M": months}, [1, 1, 1])
    assert out["end_limited_by"] == "B" and out["stale_in_last_period"] == []


def test_portfolio_without_usable_data():
    empty = portfolio({"FRED:DGS10": walk(DAYS, 1)}, [1])
    assert empty["reason"] == "no_assets" and empty["dates"] == [] and empty["sharpe"] is None
    apart = portfolio({"A": walk(DAYS[:50], 1), "B": walk(DAYS[100:], 2)}, [1, 1])
    assert apart["reason"] == "no_common_dates" and apart["index"] == []
    assert apart["risk_contribution"] == {"A": None, "B": None}
    flat = portfolio({"A": pd.Series(5.0, DAYS)}, [1])
    assert flat["sharpe"] is None and flat["risk_contribution"] == {"A": None}
    assert stats.portfolio(pd.DataFrame(), ["A"], [1])["reason"] == "no_assets"


# --- stress correlations ---------------------------------------------------


def test_stress_separates_the_two_regimes():
    rng = np.random.default_rng(5)
    bench, x, y = rng.normal(0, 0.01, (3, len(DAYS)))
    worst = bench <= np.quantile(bench[1:], 0.1)
    y = np.where(worst, x, y)
    columns = {k: prices_from(v, DAYS) for k, v in {"SPY": bench, "X": x, "Y": y}.items()}
    out = stress(columns, ["X", "Y"])
    assert out["n_stress"] == 40 and out["n_calm"] == 359
    assert out["threshold"] == pytest.approx(np.quantile(bench[1:], 0.1), rel=1e-4)
    assert out["stress"]["X"]["Y"] == 1 and abs(out["calm"]["Y"]["X"]) < 0.15
    assert out["tickers"] == ["X", "Y"]  # the benchmark is not added
    assert out["observations"]["stress"]["X"]["Y"] == 40
    assert (out["benchmark_first"], out["benchmark_last"]) == ("2020-01-01", "2021-07-13")


def test_splitting_alone_lowers_a_constant_gaussian_correlation():
    """The documented bias: one unchanging relationship, two different answers."""
    days = pd.date_range("1960-01-01", periods=20000)
    bench, e = np.random.default_rng(6).normal(0, 0.01, (2, len(days)))
    y = 0.7 * bench + np.sqrt(1 - 0.49) * e
    out = stress({"SPY": prices_from(bench, days), "Y": prices_from(y, days)}, ["SPY", "Y"])
    assert out["stress"]["SPY"]["Y"] == pytest.approx(0.37, abs=0.05)
    assert out["calm"]["SPY"]["Y"] == pytest.approx(0.64, abs=0.03)
    assert "either direction" in out["note"]


def test_stress_measures_every_change_over_one_benchmark_period():
    every_day = pd.date_range("2020-01-01", periods=560)
    coin, other = walk(every_day, 1), walk(every_day, 2)
    bench = walk(DAYS, 3)
    out = stress({"SPY": bench, "BTC-USD": coin, "ETH-USD": other}, ["BTC-USD", "ETH-USD"])
    changes = pd.DataFrame(
        {k: np.log(s.reindex(DAYS)).diff() for k, s in (("s", bench), ("a", coin), ("b", other))}
    ).dropna()
    bad = changes[changes["s"] <= changes["s"].quantile(0.1)]
    assert out["stress"]["BTC-USD"]["ETH-USD"] == pytest.approx(bad["a"].corr(bad["b"]), abs=1e-4)
    # Assets missing a benchmark day: the change spanning the gap is not a one-day change.
    gappy = walk(DAYS, 4)
    gappy.iloc[100] = np.nan
    out = stress({"SPY": bench, "A": gappy}, ["A", "SPY"])
    total = sum(out["observations"][k]["A"]["SPY"] for k in ("stress", "calm"))
    assert total == out["n_stress"] + out["n_calm"] - 2


def test_stress_pair_with_little_overlap_is_null_alone():
    columns = {"SPY": walk(DAYS, 1), "A": walk(DAYS, 2), "NEW": walk(DAYS[-60:], 3)}
    out = stress(columns, ["SPY", "A", "NEW"])
    assert out["stress"]["SPY"]["A"] is not None and out["stress"]["A"]["NEW"] is None
    assert out["calm"]["A"]["NEW"] is not None
    assert out["reason"] is None


def test_stress_excludes_a_series_with_two_monthly_values():
    months = pd.date_range("2020-01-01", periods=2, freq="MS")
    columns = {"SPY": walk(DAYS, 1), "A": walk(DAYS, 2), "CSV:M": walk(months, 3)}
    assert stress(columns, ["A", "CSV:M"])["excluded"] == [
        {"ticker": "CSV:M", "reason": "low_frequency"}
    ]


def test_stress_excludes_missing_and_low_frequency_series():
    months = pd.date_range("2020-01-01", periods=18, freq="MS")
    columns = {"SPY": walk(DAYS, 1), "A": walk(DAYS, 2), "FRED:CPIAUCSL": walk(months, 3)}
    out = stress(columns, ["A", "FRED:CPIAUCSL", "NOPE"])
    assert out["tickers"] == ["A"]
    assert out["excluded"] == [
        {"ticker": "FRED:CPIAUCSL", "reason": "low_frequency"},
        {"ticker": "NOPE", "reason": "no_data"},
    ]


@pytest.mark.parametrize(
    "bench, reason",
    [
        (walk(DAYS[:150], 1), "too_few_stress_days"),
        (pd.Series(5.0, DAYS), "benchmark_constant"),
        (walk(pd.date_range("2000-01-01", periods=300, freq="MS"), 1), "benchmark_low_frequency"),
        (None, "benchmark_no_data"),
    ],
)
def test_stress_is_null_when_the_benchmark_cannot_be_split(bench, reason):
    columns = {"A": walk(DAYS, 2)} | ({} if bench is None else {"SPY": bench})
    out = stress(columns, ["A"])
    assert out["reason"] == reason and out["stress"] is None and out["calm"] is None
    assert (out["n_stress"] == 15) == (reason == "too_few_stress_days")
    # A benchmark that starts late or ends early is a common cause, so its dates are always given.
    dates = (None, None) if bench is None else tuple(bench.index[[0, -1]].strftime("%Y-%m-%d"))
    assert (out["benchmark_first"], out["benchmark_last"]) == dates


def test_rate_benchmark_uses_differences():
    rate = pd.Series(np.cumsum(np.random.default_rng(8).normal(0, 0.05, len(DAYS))), index=DAYS)
    out = stress({"FRED:T10Y2Y": rate, "A": walk(DAYS, 2)}, ["A"], "FRED:T10Y2Y")
    assert out["benchmark_kind"] == "rate"
    assert out["threshold"] == pytest.approx(rate.diff().quantile(0.1), rel=1e-4)


@pytest.mark.parametrize("ticker", ["FRED:BAMLH0A0HYM2", "^VIX"])
def test_stress_is_a_rise_for_spreads_and_volatility(ticker):
    steps = np.random.default_rng(9).normal(0, 0.05, len(DAYS))
    rate = stats.kind_of(ticker) == "rate"
    level = pd.Series(5 + np.cumsum(steps), DAYS) if rate else prices_from(steps, DAYS)
    out = stress({ticker: level, "A": walk(DAYS, 2)}, ["A"], ticker)
    assert out["stress_direction"] == "rise" and out["n_stress"] == 40
    assert out["threshold"] == pytest.approx(np.quantile(steps[1:], 0.9), rel=1e-4)
    assert stress({"SPY": walk(DAYS, 1)}, ["SPY"])["stress_direction"] == "fall"


@pytest.mark.parametrize("ticker, sign", [("FRED:DGS10", -1), ("FRED:BAMLH0A0HYM2", 1)])
def test_unchanged_days_are_never_stress(ticker, sign):
    """Fewer than a tenth of the days are adverse, so the decile lands on the zeros."""
    steps = np.zeros(len(DAYS))
    steps[5:380:15] = 0.1 * sign  # 25 adverse days
    steps[6:380:15] = -0.1 * sign
    out = stress({ticker: pd.Series(5 + np.cumsum(steps), DAYS), "A": walk(DAYS, 2)}, ["A"], ticker)
    assert out["threshold"] == pytest.approx(0, abs=1e-9)
    assert (out["n_stress"], out["n_calm"]) == (25, 374)


# --- endpoints -------------------------------------------------------------


@pytest.fixture
def cache(monkeypatch):
    store = {}
    monkeypatch.setattr(correlations_router, "cache_get", store.get)
    monkeypatch.setattr(correlations_router, "cache_set", lambda k, v, ttl: store.update({k: v}))
    return store


@pytest.fixture
def versions(monkeypatch):
    out = {}
    monkeypatch.setattr(correlations_router, "get_ticker_versions", lambda tickers: dict(out))
    return out


@pytest.fixture
def client(use_prices, cache, versions):
    days = DAYS.tz_localize("UTC")
    use_prices({"SPY": walk(days, 1), "GLD": walk(days, 2), "FRED:DGS10": walk(days, 3, start=4)})
    return TestClient(app)


def get(client, path, **params):
    response = client.get(path, params=params, follow_redirects=False)
    assert response.status_code == 200, response.text
    return response.json()


def test_portfolio_endpoint(client, cache):
    out = get(client, "/portfolio", tickers="SPY,GLD", weights="60,40", **RANGE)
    assert set(out) == {
        "dates", "index", "drawdown", "ann_return", "ann_vol", "sharpe", "risk_free", "max_drawdown",
        "risk_contribution", "excluded", "weights", "reason", "limited_by",
        "end_limited_by", "stale_in_last_period", "frequency", "frequency_limited_by", "benchmark",
        "data_version", "calendar_returns",
    }
    assert isinstance(out["data_version"], str) and 8 <= len(out["data_version"]) <= 16
    assert out["weights"] == {"SPY": 0.6, "GLD": 0.4}
    assert list(cache.values()) == [out]
    get(client, "/portfolio", tickers="SPY,GLD", weights="0.6,0.4", **RANGE)
    assert len(cache) == 1  # same proportions
    get(client, "/portfolio", tickers="SPY,GLD", weights="1,1", **RANGE)
    assert len(cache) == 2


@pytest.mark.parametrize(
    "tickers, weights",
    [
        ("SPY,GLD", "1"), ("SPY", "1,2"), ("SPY,GLD", "1,-1"), ("SPY,GLD", "0,0"),
        ("SPY,GLD", "nan,1"), ("SPY,GLD", "inf,1"), ("SPY,GLD", "1e308,1e308"),
        ("SPY,GLD", "1,x"), ("SPY,GLD", "1,,2"), ("SPY,SPY,GLD", "1,2"), ("SPY,SPY", "1,1"),
        ("", ""), ("SPY,,GLD", "1,2"),
    ],
)
def test_bad_weights_are_422(client, tickers, weights):
    response = client.get("/portfolio", params={"tickers": tickers, "weights": weights, **RANGE})
    assert response.status_code == 422


def test_stress_endpoint(client, cache, versions):
    out = get(client, "/correlations/stress", tickers="GLD,FRED:DGS10", **RANGE)
    assert set(out) == {
        "benchmark", "benchmark_kind", "benchmark_first", "benchmark_last", "stress_direction", "threshold", "n_stress", "n_calm", "tickers", "excluded",
        "stress", "calm", "observations", "reason", "note",
    }
    assert out["benchmark"] == "SPY" and out["n_stress"] == 40
    assert len(cache) == 1
    versions["SPY"] = 2  # the benchmark was re-ingested
    get(client, "/correlations/stress", tickers="GLD,FRED:DGS10", **RANGE)
    get(client, "/correlations/stress", tickers="GLD,FRED:DGS10", benchmark="GLD", **RANGE)
    assert len(cache) == 3


def test_incomplete_results_are_not_cached(client, cache):
    get(client, "/portfolio", tickers="SPY,NOPE", weights="1,1", **RANGE)
    get(client, "/correlations/stress", tickers="SPY,NOPE", **RANGE)
    out = get(client, "/correlations/stress", tickers="SPY", benchmark="NOPE", **RANGE)
    assert out["reason"] == "benchmark_no_data" and cache == {}


@pytest.mark.parametrize("path", ["/portfolio", "/correlations/stress"])
def test_bad_date_is_422(client, path):
    params = {"tickers": "SPY", "weights": "1", "start": "yesterday", "end": "2023-01-01"}
    assert client.get(path, params=params).status_code == 422
