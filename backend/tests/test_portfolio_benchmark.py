"""Benchmark comparison and weight presets, checked against plain numpy."""
import json
from datetime import date
from itertools import combinations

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


def compare(columns, weights, benchmark="SPY", kinds=None, end=None):
    """The benchmark part, after checking that it leaves the portfolio itself unchanged."""
    frame, held = pd.DataFrame(columns), list(weights)
    args = (frame, held, list(weights.values()), kinds, end)
    out = stats.portfolio(*args, benchmark=benchmark)
    json.dumps(out, allow_nan=False)
    alone = stats.portfolio(*args)
    assert alone["benchmark"] is None
    assert {**out, "benchmark": None} == alone
    return out["benchmark"], alone


def presets(columns, method, kinds=None):
    out = stats.preset_weights(pd.DataFrame(columns), list(columns), method, kinds)
    json.dumps(out, allow_nan=False)
    return out


def expected_stats(portfolio_levels, benchmark_levels, days):
    """beta, tracking difference and tracking error from levels on common days."""
    p, b = np.asarray(portfolio_levels, float), np.asarray(benchmark_levels, float)
    rp, rb = p[1:] / p[:-1] - 1, b[1:] / b[:-1] - 1
    years = (days[-1] - days[0]).days / 365.25
    dp, db = rp - rp.mean(), rb - rb.mean()
    active = rp - rb
    return {
        "beta": (dp @ db) / (db @ db),
        "tracking_difference": (p[-1] / p[0]) ** (1 / years) - (b[-1] / b[0]) ** (1 / years),
        "tracking_error": np.sqrt(((active - active.mean()) ** 2).sum() / (len(active) - 1))
        * np.sqrt(len(active) / years),
    }


def assert_stats(got, portfolio_levels, benchmark_levels, days):
    want = expected_stats(portfolio_levels, benchmark_levels, days)
    for name, value in want.items():
        assert got[name] == pytest.approx(value, abs=2e-6 if name != "beta" else 1e-4), name
    assert got["observations"] == len(days) - 1


# --- benchmark -------------------------------------------------------------


def test_benchmark_statistics_match_numpy():
    a, b, spy = walk(DAYS, 1), walk(DAYS, 2, vol=0.02), walk(DAYS, 3)
    a = a * (spy / 100) ** 0.8
    got, _ = compare({"A": a, "B": b, "SPY": spy}, {"A": 3, "B": 1})
    ra, rb = (s.to_numpy()[1:] / s.to_numpy()[:-1] - 1 for s in (a, b))
    level = np.concatenate([[1], np.cumprod(1 + 0.75 * ra + 0.25 * rb)])
    assert_stats(got, level, spy, DAYS)
    assert got["ticker"] == "SPY" and got["reason"] is None and got["frequency"] == "daily"
    assert got["dates"] == DAYS.strftime("%Y-%m-%d").tolist()
    np.testing.assert_allclose(got["index"], spy / spy.iloc[0] * 100, atol=1e-4)
    assert got["portfolio_ann_return"] - got["ann_return"] == pytest.approx(
        got["tracking_difference"], abs=2e-6
    )


def test_a_benchmark_against_itself_tracks_exactly():
    got, _ = compare({"SPY": walk(DAYS, 1)}, {"SPY": 1})
    assert (got["beta"], got["tracking_difference"], got["tracking_error"]) == (1, 0, 0)


def test_crypto_portfolio_is_compared_on_the_benchmarks_days():
    """A Monday must hold the coin's whole weekend, as the benchmark's does."""
    every_day = pd.date_range("2020-01-01", periods=560)
    coin, spy = walk(every_day, 1, vol=0.03), walk(DAYS, 2)
    got, alone = compare({"BTC-USD": coin, "SPY": spy}, {"BTC-USD": 1})
    assert len(alone["dates"]) == 560 and len(got["dates"]) == 400
    assert_stats(got, coin.reindex(DAYS), spy, DAYS)


def test_late_benchmark_joins_the_portfolio_line():
    a, spy = walk(DAYS, 1), walk(DAYS[150:], 2)
    got, alone = compare({"A": a, "SPY": spy}, {"A": 1})
    assert len(alone["dates"]) == 400 and got["dates"][0] == alone["dates"][150]
    assert got["index"][0] == pytest.approx(alone["index"][150], abs=1e-4)
    assert_stats(got, a.iloc[150:], spy, DAYS[150:])


def test_monthly_portfolio_uses_the_benchmarks_month_ends():
    months = pd.date_range("2020-01-01", periods=18, freq="MS")
    days = pd.bdate_range("2020-01-01", "2021-06-30")
    m, spy = walk(months, 1, vol=0.04), walk(days, 2)
    got, alone = compare({"M": m, "SPY": spy}, {"M": 1})
    month_end = [spy[(spy.index.year == d.year) & (spy.index.month == d.month)].iloc[-1] for d in months]
    assert got["frequency"] == "monthly" and got["dates"] == alone["dates"]
    assert_stats(got, m, month_end, months)


def test_monthly_benchmark_samples_a_daily_portfolio():
    months = pd.date_range("2020-01-01", periods=18, freq="MS")
    days = pd.bdate_range("2020-01-01", "2021-06-30")
    a, m = walk(days, 1), walk(months, 2, vol=0.04)
    got, alone = compare({"A": a, "CSV:M": m}, {"A": 1}, "CSV:M")
    ends = [d for d, after in zip(days, [*days[1:], None]) if after is None or after.month != d.month]
    assert alone["frequency"] == "daily" and got["frequency"] == "monthly"
    # Drawn where the portfolio was measured, not at the start of the month.
    assert got["dates"] == [d.strftime("%Y-%m-%d") for d in ends]
    assert_stats(got, a.reindex(ends), m, ends)
    assert got["index"][0] == pytest.approx(a.reindex(ends).iloc[0] / a.iloc[0] * 100, abs=1e-4)


def test_monthly_benchmark_puts_a_week_in_the_month_it_was_measured_in():
    fridays = pd.date_range("2020-01-03", "2021-06-30", freq="7D")
    months = pd.date_range("2020-01-01", periods=18, freq="MS")
    w, m = walk(fridays, 1), walk(months, 2, vol=0.04)
    got, alone = compare({"W": w, "CSV:M": m}, {"W": 1}, "CSV:M")
    assert alone["frequency"] == "weekly"
    last = {d.strftime("%Y-%m"): d for d in fridays}
    ends = list(last.values())
    want = expected_stats(w.reindex(ends), m, ends)
    assert got["observations"] == 17 and got["beta"] == pytest.approx(want["beta"], abs=1e-4)


def test_a_week_across_a_month_end_has_no_date_in_the_new_month():
    """The weekly asset was last dated in June, while the daily one takes the week into July."""
    columns = {
        "A": walk(pd.bdate_range("2020-01-01", "2021-07-02"), 1),
        "W": walk(pd.date_range("2020-01-06", "2021-06-28", freq="7D"), 2),
        "CSV:M": walk(pd.date_range("2020-01-01", "2021-07-01", freq="MS"), 3, vol=0.04),
    }
    got, _ = compare(columns, {"A": 1, "W": 1}, "CSV:M", end=date(2021, 7, 2))
    assert got["reason"] is None and got["observations"] == 18
    assert got["stale_in_last_period"] == []


def test_a_benchmark_that_stops_within_the_last_month_is_named():
    days = pd.bdate_range("2020-01-01", "2021-06-29")
    months = walk(pd.date_range("2020-01-01", "2021-06-01", freq="MS"), 2)
    columns = {"M": months, "SPY": walk(days[:-12], 3)}
    got, _ = compare(columns, {"M": 1}, end=date(2021, 6, 30))
    assert got["stale_in_last_period"] == [{"ticker": "SPY", "last": "2021-06-11"}]
    got, _ = compare({**columns, "SPY": walk(days, 3)}, {"M": 1}, end=date(2021, 6, 30))
    assert got["stale_in_last_period"] == []


@pytest.mark.parametrize(
    "ticker, series, reason",
    [
        ("NOPE", None, "no_data"),
        ("FRED:DGS10", walk(DAYS, 2), "not_investable"),
        ("FRED:CPIAUCSL", walk(DAYS, 2), "not_investable"),
        ("CL=F", walk(DAYS, 2) - 100, "non_positive_price"),
        ("OLD", walk(pd.bdate_range("2015-01-01", periods=50), 2), "no_common_dates"),
    ],
)
def test_unusable_benchmark_gives_a_reason(ticker, series, reason):
    columns = {"A": walk(DAYS, 1)} | ({} if series is None else {ticker: series})
    got, alone = compare(columns, {"A": 1}, ticker)
    assert got["reason"] == reason and got["dates"] == [] and got["beta"] is None
    assert alone["reason"] is None


def test_an_imported_rate_is_no_benchmark():
    columns = {"A": walk(DAYS, 1), "CSV:y": walk(DAYS, 2)}
    got, _ = compare(columns, {"A": 1}, "CSV:y", kinds={"CSV:y": "rate"})
    assert got["reason"] == "not_investable"


def test_constant_or_short_benchmarks_have_no_misleading_numbers():
    a = walk(DAYS, 1)
    flat, _ = compare({"A": a, "SPY": pd.Series(5.0, DAYS)}, {"A": 1})
    assert flat["beta"] is None and flat["tracking_error"] > 0
    short, _ = compare({"A": a, "SPY": walk(DAYS[:8], 2)}, {"A": 1})
    assert len(short["index"]) == 8 and short["reason"] is None
    assert [short[k] for k in ("beta", "tracking_difference", "tracking_error")] == [None] * 3


def test_no_portfolio_means_no_comparison():
    out = stats.portfolio(pd.DataFrame({"SPY": walk(DAYS, 1)}), ["NOPE"], [1], benchmark="SPY")
    assert out["reason"] == "no_assets" and out["benchmark"] is None


# --- presets ---------------------------------------------------------------


def simple_returns(columns):
    return np.array([s.to_numpy()[1:] / s.to_numpy()[:-1] - 1 for s in columns.values()])


def best_by_enumeration(cov):
    """Long-only minimum variance by trying every set of held assets."""
    n, best, answer = len(cov), np.inf, None
    for size in range(1, n + 1):
        for held in map(list, combinations(range(n), size)):
            raw = np.linalg.solve(cov[np.ix_(held, held)], np.ones(size))
            w = np.zeros(n)
            w[held] = raw / raw.sum()
            if (w >= 0).all() and w @ cov @ w < best:
                best, answer = w @ cov @ w, w
    return answer


def market(seed, vols, loadings):
    """Assets that share one factor, so that some minimum-variance weights are zero."""
    rng = np.random.default_rng(seed)
    factor = rng.normal(0, 0.01, len(DAYS))
    return {
        f"A{i}": pd.Series(100 * np.exp(np.cumsum(b * factor + rng.normal(0, v, len(DAYS)))), DAYS)
        for i, (v, b) in enumerate(zip(vols, loadings))
    }


def test_inverse_volatility_matches_numpy():
    columns = market(1, [0.005, 0.01, 0.03], [0, 1, 0.5])
    out = presets(columns, "inverse_volatility")
    inverse = 1 / simple_returns(columns).std(axis=1, ddof=1)
    np.testing.assert_allclose(list(out["weights"].values()), inverse / inverse.sum(), atol=1e-6)
    assert (out["start"], out["end"], out["observations"]) == ("2020-01-01", "2021-07-13", 399)
    assert out["frequency"] == "daily" and out["reason"] is None and "in-sample" in out["note"].lower()


@pytest.mark.parametrize("seed", range(5))
def test_minimum_variance_matches_enumeration(seed):
    columns = market(seed, [0.004, 0.006, 0.01, 0.012, 0.005], [0.5, 1, 2, 1.5, -0.3])
    cov = np.cov(simple_returns(columns))
    want = best_by_enumeration(cov)
    assert (want == 0).any()  # the long-only limit matters here
    out = presets(columns, "min_variance")
    got = np.array(list(out["weights"].values()))
    np.testing.assert_allclose(got, want, atol=2e-6)
    assert (got[want == 0] == 0).all()  # a speck of weight would cut the history
    assert got.sum() == pytest.approx(1, abs=5e-6)


def test_minimum_variance_of_two_assets_has_a_closed_form():
    columns = market(9, [0.005, 0.01], [0.2, 0.2])
    (va, c), (_, vb) = np.cov(simple_returns(columns))
    got = presets(columns, "min_variance")["weights"]
    assert got["A0"] == pytest.approx((vb - c) / (va + vb - 2 * c), abs=2e-6)


def test_minimum_variance_survives_duplicates_and_wild_scales():
    a, b = walk(DAYS, 1), walk(DAYS, 2)
    got = presets({"A": a, "TWIN": a * 3, "B": b}, "min_variance")["weights"]
    alone = presets({"A": a, "B": b}, "min_variance")["weights"]
    assert got["A"] + got["TWIN"] == pytest.approx(alone["A"], abs=3e-6)
    wild = pd.Series(np.where(np.arange(400) % 2, 1e15, 1e-12), DAYS)
    got = presets({"WILD": wild, "A": a, "B": b}, "min_variance")["weights"]
    # Even 1e-28 of it is a hedge of some use, which moves the others a little.
    assert got["WILD"] == 0 and got["A"] == pytest.approx(alone["A"], abs=0.005)


@pytest.mark.parametrize("method", ["inverse_volatility", "min_variance"])
def test_presets_exclude_what_the_portfolio_excludes(method):
    good = {"A": walk(DAYS, 1), "B": walk(DAYS, 2)}
    bad = {
        "FRED:DGS10": walk(DAYS, 3), "CL=F": walk(DAYS, 4) - 100,
        "CSV:y": walk(DAYS, 5), "FLAT": pd.Series(5.0, DAYS),
    }
    frame = pd.DataFrame({**bad, **good})
    out = stats.preset_weights(frame, [*frame, "NOPE"], method, {"CSV:y": "rate"})
    assert out["weights"] == presets(good, method)["weights"]
    assert {e["ticker"]: e["reason"] for e in out["excluded"]} == {
        "FRED:DGS10": "not_investable", "CL=F": "non_positive_price", "CSV:y": "not_investable",
        "FLAT": "no_variation", "NOPE": "no_data",
    }


@pytest.mark.parametrize("method", ["inverse_volatility", "min_variance"])
def test_presets_reduce_everything_to_the_slowest_frequency(method):
    months = pd.date_range("2020-01-01", periods=18, freq="MS")
    days = pd.bdate_range("2020-01-01", "2021-06-30")
    m, a = walk(months, 1, vol=0.04), walk(days, 2)
    ends = a.groupby(a.index.to_period("M")).last().set_axis(months)
    out = presets({"A": a, "M": m}, method)
    assert out["frequency"] == "monthly" and out["observations"] == 17
    assert out["weights"] == presets({"A": ends, "M": m}, method)["weights"]


def test_presets_use_common_dates_and_name_the_limit():
    out = presets({"OLD": walk(DAYS, 1), "NEW": walk(DAYS[200:], 2)}, "inverse_volatility")
    assert out["limited_by"] == "NEW" and out["observations"] == 199
    assert out["start"] == DAYS[200].strftime("%Y-%m-%d")


def test_presets_refuse_too_little_data():
    ten = {f"A{i}": walk(DAYS[:15], i) for i in range(10)}
    out = presets(ten, "min_variance")
    assert out["reason"] == "too_few_observations" and out["weights"] == {}
    assert presets(ten, "inverse_volatility")["reason"] is None
    few = {k: s.iloc[:9] for k, s in ten.items()}
    assert presets(few, "inverse_volatility")["reason"] == "too_few_observations"
    apart = {"A": walk(DAYS[:50], 1), "B": walk(DAYS[100:], 2)}
    assert presets(apart, "min_variance")["reason"] == "no_common_dates"
    assert presets({"FRED:DGS10": walk(DAYS, 1)}, "min_variance")["reason"] == "no_assets"
    assert presets({"A": walk(DAYS, 1)}, "min_variance")["weights"] == {"A": 1}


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
    use_prices({"SPY": walk(days, 1), "GLD": walk(days, 2), "TLT": walk(days, 3)})
    return TestClient(app)


def test_portfolio_endpoint_compares_with_the_benchmark(client, cache, versions):
    params = {"tickers": "GLD,TLT", "weights": "1,1", **RANGE}

    def ask(**extra):
        response = client.get("/portfolio", params={**params, **extra})
        assert response.status_code == 200, response.text
        return response.json()

    out = ask()
    assert set(out["benchmark"]) == {
        "ticker", "reason", "dates", "index", "beta", "ann_return", "portfolio_ann_return",
        "tracking_difference", "tracking_error", "observations", "frequency",
        "stale_in_last_period", "drawdown", "calendar_returns",
    }
    assert out["benchmark"]["ticker"] == "SPY" and list(out["weights"]) == ["GLD", "TLT"]
    assert ask(benchmark="GLD")["benchmark"]["ticker"] == "GLD"
    assert len(cache) == 2
    versions["SPY"] = 2  # the benchmark was re-ingested
    ask()
    assert len(cache) == 3
    assert ask(benchmark="NOPE")["benchmark"]["reason"] == "no_data"
    assert len(cache) == 3  # it may still be loading
    assert client.get("/portfolio", params={**params, "benchmark": "a/b"}).status_code == 422


def test_preset_endpoint(client, cache):
    params = {"tickers": "SPY,GLD", "method": "min_variance", **RANGE}
    out = client.get("/portfolio/preset", params=params).json()
    assert set(out) == {
        "method", "weights", "excluded", "reason", "start", "end", "observations", "frequency",
        "limited_by", "note", "data_version", "holdout",
    }
    assert isinstance(out["data_version"], str) and 8 <= len(out["data_version"]) <= 16
    assert sum(out["weights"].values()) == pytest.approx(1, abs=1e-5) and len(cache) == 1
    other = client.get("/portfolio/preset", params={**params, "method": "inverse_volatility"})
    assert other.json()["weights"] != out["weights"] and len(cache) == 2
    assert other.json()["data_version"] == out["data_version"]
    client.get("/portfolio/preset", params={**params, "tickers": "SPY,NOPE"})
    assert len(cache) == 2
    assert client.get("/portfolio/preset", params={**params, "method": "best"}).status_code == 422
    assert client.get("/portfolio/preset", params={**params, "tickers": ""}).status_code == 422


def test_portfolio_and_preset_share_data_version_for_basket_tickers(
    use_prices, cache, versions, monkeypatch
):
    days = DAYS.tz_localize("UTC")
    gld, tlt, spy = walk(days, 2), walk(days, 3), walk(days, 1)
    use_prices({"SPY": spy, "GLD": gld, "TLT": tlt})
    client = TestClient(app)

    preset = client.get(
        "/portfolio/preset", params={"tickers": "GLD,TLT", "method": "min_variance", **RANGE}
    ).json()
    port = client.get(
        "/portfolio", params={"tickers": "GLD,TLT", "weights": "1,1", "benchmark": "SPY", **RANGE}
    ).json()
    assert port["data_version"] == preset["data_version"]

    # Bumping Redis ticker versions when in-range data is unchanged keeps the same data_version.
    versions["GLD"] = 2
    versions["SPY"] = 3
    port_same = client.get(
        "/portfolio", params={"tickers": "GLD,TLT", "weights": "1,1", "benchmark": "SPY", **RANGE}
    ).json()
    preset_same = client.get(
        "/portfolio/preset", params={"tickers": "GLD,TLT", "method": "min_variance", **RANGE}
    ).json()
    assert port_same["data_version"] == preset["data_version"]
    assert preset_same["data_version"] == preset["data_version"]

    # A Redis failure must not change data_version.
    def redis_down(*_a, **_k):
        raise RuntimeError("redis down")

    monkeypatch.setattr("services.cache.get_redis", redis_down)
    monkeypatch.setattr(correlations_router, "get_ticker_versions", lambda tickers: {t: 0 for t in tickers})
    cache.clear()
    port_no_redis = client.get(
        "/portfolio", params={"tickers": "GLD,TLT", "weights": "1,1", "benchmark": "SPY", **RANGE}
    ).json()
    assert port_no_redis["data_version"] == preset["data_version"]

    # An external benchmark with different dates (e.g. weekend crypto) does not change data_version.
    every_day = pd.date_range("2020-01-01", periods=560, tz="UTC")
    use_prices({"SPY": spy, "GLD": gld, "TLT": tlt, "BTC-USD": walk(every_day, 4)})
    cache.clear()
    port_crypto_bench = client.get(
        "/portfolio",
        params={"tickers": "GLD,TLT", "weights": "1,1", "benchmark": "BTC-USD", **RANGE},
    ).json()
    assert port_crypto_bench["data_version"] == preset["data_version"]

    # Changing actual in-range prices changes data_version on both endpoints.
    gld_changed = gld.copy()
    gld_changed.iloc[-1] = gld_changed.iloc[-1] * 1.05
    use_prices({"SPY": spy, "GLD": gld_changed, "TLT": tlt})
    versions["GLD"] = 3
    port_after = client.get(
        "/portfolio", params={"tickers": "GLD,TLT", "weights": "1,1", "benchmark": "SPY", **RANGE}
    ).json()
    preset_after = client.get(
        "/portfolio/preset", params={"tickers": "GLD,TLT", "method": "min_variance", **RANGE}
    ).json()
    assert port_after["data_version"] != preset["data_version"]
    assert port_after["data_version"] == preset_after["data_version"]

    # Changing a ticker's kind changes data_version.
    use_prices({"SPY": spy, "GLD": gld_changed, "CSV:x": tlt}, {"CSV:x": "price"})
    cache.clear()
    as_price = client.get(
        "/portfolio", params={"tickers": "GLD,CSV:x", "weights": "1,1", **RANGE}
    ).json()
    use_prices({"SPY": spy, "GLD": gld_changed, "CSV:x": tlt}, {"CSV:x": "rate"})
    cache.clear()
    as_rate = client.get(
        "/portfolio", params={"tickers": "GLD,CSV:x", "weights": "1,1", **RANGE}
    ).json()
    assert as_price["data_version"] != as_rate["data_version"]

    # Cached bodies keep their own data_version.
    cached_key = next(iter(cache))
    assert cache[cached_key]["data_version"] == as_rate["data_version"]
