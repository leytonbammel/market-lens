import json
import math

import numpy as np
import pandas as pd
import pytest

from conftest import walk
from services import stats

DAYS = pd.bdate_range("2020-01-01", periods=400)
RATE = "FRED:T10Y2Y"


def noise(seed, n=len(DAYS), scale=0.01):
    return np.random.default_rng(seed).normal(0, scale, n)


def matrix(columns, window=60):
    return stats.correlation_matrix(pd.DataFrame(columns), list(columns), window)


def test_non_positive_price_is_masked_not_bridged():
    days = pd.bdate_range("2020-04-14", periods=8)
    oil = pd.Series([20, 19, 18, 17, -37, 10, 12, 13.0], index=days)
    changes = stats.pair_changes(oil, walk(days, 1), "price", "price")
    assert changes["a"].isna().tolist() == [False] * 3 + [True, True] + [False] * 2


def test_ccf_lags_do_not_slip_across_a_masked_gap():
    a = walk(DAYS, 1)
    b = a.shift(3)
    a.iloc[200] = -1
    out = stats.cross_correlation(a, b, "price", "price", 5)
    assert out["best"] == {"lag": 3, "corr": pytest.approx(1, abs=0.02)}
    assert out["bound"] == pytest.approx(1.96 / math.sqrt(out["n"]), abs=1e-4)


def test_ccf_lags_beyond_the_data_are_null():
    out = stats.cross_correlation(walk(DAYS[:20], 1), walk(DAYS[:20], 2), "price", "price", 30)
    assert len(out["lags"]) == 61
    assert out["lags"][0]["corr"] is None and out["lags"][30]["corr"] is not None


def test_changes_compare_with_the_preceding_window():
    x, y = noise(1), noise(2)
    y[-120:-60], y[-60:] = -x[-120:-60], x[-60:]
    out = matrix({k: pd.Series(np.exp(np.cumsum(v)), index=DAYS) for k, v in {"A": x, "B": y}.items()})
    assert out["matrix"]["A"]["B"] == 1
    assert out["changes"]["A"]["B"] == 2
    assert out["observations"]["A"]["B"] == 60


def test_changes_null_without_a_full_enough_preceding_window():
    out = matrix({"A": walk(DAYS[:90], 1), "B": walk(DAYS[:90], 2)})
    assert out["matrix"]["A"]["B"] is not None
    assert out["changes"]["A"]["B"] is None


@pytest.mark.parametrize("levels, expected", [(10, None), (11, float)])
def test_ten_observations_are_required(levels, expected):
    value = matrix({"A": walk(DAYS[:levels], 1), "B": walk(DAYS[:levels], 2)})["matrix"]["A"]["B"]
    assert value is None if expected is None else isinstance(value, float)


def test_matrix_reports_missing_and_keeps_order():
    frame = pd.DataFrame({"B": walk(DAYS, 1), "A": walk(DAYS, 2), "N": np.nan})
    out = stats.correlation_matrix(frame, ["B", "X", "A", "N", "B"], 60)
    assert out["tickers"] == ["B", "A"] and out["missing"] == ["X", "N"]
    assert list(out["matrix"]["A"]) == ["B", "A"]


def test_order_puts_similar_assets_together():
    a, b = walk(DAYS, 1), walk(DAYS, 2)
    wobble = np.exp(noise(3, scale=0.001))
    order = matrix({"A1": a, "B1": b, "A2": a * wobble, "B2": b * wobble})["order"]
    assert sorted(order) == ["A1", "A2", "B1", "B2"]
    assert abs(order.index("A1") - order.index("A2")) == 1
    assert abs(order.index("B1") - order.index("B2")) == 1


@pytest.mark.parametrize("length", [400, 50, 15])
def test_last_rolling_value_equals_matrix(length):
    a, b = walk(DAYS[:length], 1), walk(DAYS[:length], 2)
    out = stats.rolling_pair(a, b, "price", "price", 90)
    assert out["dates"][-1] == str(DAYS[length - 1].date())
    assert out["corr"][-1] == matrix({"A": a, "B": b}, 90)["matrix"]["A"]["B"]


def test_rolling_beta_is_a_on_b():
    b = walk(DAYS, 1)
    out = stats.rolling_pair(b**2, b, "price", "price", 60)
    assert out["beta"][-1] == 2 and out["corr"][-1] == 1


def test_chart_rebases_prices_and_keeps_rates_raw():
    price = pd.Series([-5.0, 50, 55, 60], index=DAYS[:4])
    rate = pd.Series([0.2, -0.1, 0.3], index=DAYS[:3])
    out = stats.pair_chart(price, rate, "price", "rate")
    assert out["dates"] == [str(d.date()) for d in DAYS[:3]]
    assert out["a"] == [-10, 100, 110]
    assert out["b"] == [0.2, -0.1, 0.3]
    assert (out["a_kind"], out["b_kind"]) == ("price", "rate")


def test_cointegrated_pair_recovers_hedge_and_half_life():
    index = pd.bdate_range("2010-01-01", periods=3000)
    log_b = 4 + np.cumsum(noise(1, 3000))
    shocks, spread = noise(2, 3000), np.zeros(3000)
    for t in range(1, 3000):
        spread[t] = 0.9 * spread[t - 1] + shocks[t]
    a = pd.Series(np.exp(0.5 + 1.5 * log_b + spread), index=index)
    out = stats.cointegration(a, pd.Series(np.exp(log_b), index=index), "price", "price")
    assert out["is_cointegrated"] is True and out["p_value"] < 0.01
    assert out["hedge_ratio"] == pytest.approx(1.5, abs=0.05)
    assert out["half_life"] == pytest.approx(math.log(2) / -math.log(0.9), rel=0.25)
    assert np.mean(out["spread"]["z"]) == pytest.approx(0, abs=1e-3)
    assert np.std(out["spread"]["z"]) == pytest.approx(1, abs=1e-2)
    assert len(out["spread"]["dates"]) == 3000


def test_independent_walks_are_rarely_called_cointegrated():
    # A 5% test flags about 1 in 20 unrelated pairs, so check the rate, not one seed.
    hits = [
        stats.cointegration(walk(DAYS, i), walk(DAYS, i + 1), "price", "price")["is_cointegrated"]
        for i in range(100, 200, 2)
    ]
    assert np.mean(hits) <= 0.15


def test_asset_stats_price():
    index = pd.to_datetime(["2020-01-01", "2020-07-01", "2021-01-01", "2022-01-01"])
    row = stats.asset_stats(pd.DataFrame({"A": pd.Series([100, 150, 75, 121.0], index=index)}), ["A", "X"])
    assert len(row) == 1
    row = row[0]
    years = 731 / 365.25
    logs = np.diff(np.log([100, 150, 75, 121]))
    assert row["total_return"] == pytest.approx(0.21)
    assert row["ann_return"] == pytest.approx(1.21 ** (1 / years) - 1, abs=1e-4)
    assert row["ann_vol"] == pytest.approx(logs.std(ddof=1) * math.sqrt(3 / years), abs=1e-4)
    assert row["sharpe"] == pytest.approx(row["ann_return"] / row["ann_vol"], abs=1e-3)
    assert row["max_drawdown"] == -0.5
    assert (row["start"], row["end"], row["observations"]) == ("2020-01-01", "2022-01-01", 4)


def test_asset_stats_rate():
    rate = pd.Series(np.cumsum(noise(1)), index=DAYS)
    row = stats.asset_stats(pd.DataFrame({RATE: rate}), [RATE])[0]
    assert row["kind"] == "rate"
    assert all(row[k] is None for k in ("total_return", "ann_return", "sharpe", "max_drawdown"))
    assert row["change"] == pytest.approx(rate.iloc[-1] - rate.iloc[0], abs=1e-4)
    assert row["ann_vol"] == pytest.approx(0.01 * math.sqrt(261), rel=0.1)


EMPTY = pd.Series(dtype=float, index=pd.DatetimeIndex([]))
AWKWARD = {
    "empty": (EMPTY, EMPTY),
    "one empty": (walk(DAYS, 1), EMPTY),
    "single": (walk(DAYS[:1], 1), walk(DAYS[:1], 2)),
    "short": (walk(DAYS[:5], 1), walk(DAYS[:5], 2)),
    "disjoint": (walk(DAYS[:100], 1), walk(DAYS[200:], 2)),
    "constant": (pd.Series(5.0, index=DAYS), walk(DAYS, 1)),
    "constant growth": (pd.Series(1.01 ** np.arange(400), index=DAYS), walk(DAYS, 1)),
    "identical": (walk(DAYS, 1), walk(DAYS, 1)),
    "all negative": (-walk(DAYS, 1), walk(DAYS, 2)),
    "infinite": (walk(DAYS, 1).where(DAYS != DAYS[9], np.inf), walk(DAYS, 2)),
    "explosive": (pd.Series([1e-6, 1e9], index=DAYS[:2]), walk(DAYS[:2], 1)),
    "tz-aware": (walk(DAYS, 1).tz_localize("UTC"), walk(DAYS, 2).tz_localize("UTC")),
}


@pytest.mark.parametrize("name", AWKWARD)
@pytest.mark.parametrize("kinds", [("price", "price"), ("rate", "price")])
def test_every_output_is_json_safe(name, kinds):
    a, b = AWKWARD[name]
    frame = pd.DataFrame({RATE if kinds[0] == "rate" else "A": a, "B": b})
    results = [
        stats.correlation_matrix(frame, list(frame), 30),
        stats.asset_stats(frame, list(frame)),
        stats.pair_chart(a, b, *kinds),
        stats.cross_correlation(a, b, *kinds, 5),
        stats.rolling_pair(a, b, *kinds, 30),
        stats.cointegration(a, b, *kinds),
    ]
    json.dumps(results, allow_nan=False)
    if name == "constant":
        assert results[0]["matrix"][list(frame)[0]]["B"] is None
        assert results[4]["corr"] == []


def test_asset_stats_keeps_sub_cent_prices():
    tiny = pd.Series([1.23e-5, 1.3e-5, 1.5e-5], index=DAYS[:3])
    row = stats.asset_stats(pd.DataFrame({"SHIB-USD": tiny}), ["SHIB-USD"])[0]
    assert row["last"] == 1.5e-5
    assert row["change"] == pytest.approx(2.7e-6)


def test_ccf_best_is_not_edge_lag_noise_on_short_samples():
    days, found = DAYS[:51], []
    for seed in range(200):
        x = noise(seed, 51)
        y = 0.7 * x + math.sqrt(1 - 0.7**2) * noise(seed + 1000, 51)
        a, b = (pd.Series(np.exp(np.cumsum(v)), index=days) for v in (x, y))
        found.append(stats.cross_correlation(a, b, "price", "price", 40)["best"]["lag"] == 0)
    assert np.mean(found) >= 0.95


def test_ccf_damps_each_lag_by_its_overlap():
    a = walk(DAYS[:51], 1)
    lags = stats.cross_correlation(a, a, "price", "price", 20)["lags"]
    changes = np.diff(np.log(a.to_numpy()))
    raw = np.corrcoef(changes[:-20], changes[20:])[0, 1]
    assert lags[20]["corr"] == 1
    assert lags[-1]["corr"] == pytest.approx(raw * 30 / 50, abs=1e-4)


@pytest.mark.parametrize("days, annualised", [(29, False), (30, True)])
def test_short_spans_are_not_annualised(days, annualised):
    s = walk(pd.date_range("2022-01-01", periods=days + 1), 1)
    row = stats.asset_stats(pd.DataFrame({"A": s}), ["A"])[0]
    assert (row["ann_return"] is not None) is annualised
    assert (row["sharpe"] is not None) is annualised
    assert row["total_return"] is not None and row["ann_vol"] is not None
