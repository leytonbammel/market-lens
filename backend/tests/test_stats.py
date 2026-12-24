import json
import math
from statistics import NormalDist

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
    assert out["best"] == {"lag": 3, "corr": pytest.approx(1, abs=0.02), "significant": True}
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
        stats.pair_scatter(a, b, *kinds, "A", "B"),
        stats.lead_lag(frame, list(frame), 5),
        stats.asset_series(frame, list(frame)),
        stats.diversification(frame, list(frame), 30),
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


def levels(changes, index=DAYS):
    return pd.Series(100 * np.exp(np.cumsum(changes)), index=index)


@pytest.mark.parametrize("order", [["L", "F"], ["F", "L"]])
def test_lead_lag_names_the_leader_in_either_order(order):
    lead = walk(DAYS, 1)
    out = stats.lead_lag(pd.DataFrame({"L": lead, "F": lead.shift(3)}), order, 10)
    assert out["tested"] == 1
    row = out["pairs"][0]
    assert (row["leader"], row["follower"], row["lag"]) == ("L", "F", 3)
    assert row["corr"] > 0.95 and row["n"] == 396 and row["significant"] is True


def test_lead_lag_ignores_same_day_correlation():
    a = walk(DAYS, 1)
    frame = pd.DataFrame({"A": a, "B": a * np.exp(noise(2, scale=0.001))})
    row = stats.lead_lag(frame, ["A", "B"], 5)["pairs"][0]
    assert row["lag"] >= 1 and abs(row["corr"]) < 0.3


def test_lead_lag_matches_ccf_at_the_signed_lag():
    a, b = walk(DAYS, 1), walk(DAYS, 2)
    row = stats.lead_lag(pd.DataFrame({"A": a, "B": b}), ["A", "B"], 8)["pairs"][0]
    signed = row["lag"] if row["leader"] == "A" else -row["lag"]
    lags = stats.cross_correlation(a, b, "price", "price", 8)["lags"]
    assert {x["lag"]: x["corr"] for x in lags}[signed] == row["corr"]


def test_lead_lag_bonferroni_controls_false_positives():
    names = list("ABCDE")
    hits = 0
    for seed in range(40):
        frame = pd.DataFrame({t: walk(DAYS, 1000 + seed * 5 + i) for i, t in enumerate(names)})
        hits += any(r["significant"] for r in stats.lead_lag(frame, names, 10)["pairs"])
    assert hits <= 6  # family-wise 5% of 40 runs is 2


def shared_volatility(seed, n=750, assets=5):
    """Independent shocks scaled by one common GARCH(1,1) volatility path."""
    rng = np.random.default_rng(seed)
    driver, shocks = rng.normal(size=n), rng.normal(size=(n, assets))
    variance = np.ones(n)
    for t in range(1, n):
        variance[t] = 0.02 + variance[t - 1] * (0.15 * driver[t - 1] ** 2 + 0.83)
    return 0.01 * np.sqrt(variance)[:, None] * shocks


def test_lead_lag_is_not_fooled_by_shared_volatility():
    names, days = list("ABCDE"), pd.bdate_range("2020-01-01", periods=750)
    hits = 0
    for seed in range(100):
        frame = pd.DataFrame(100 * np.exp(np.cumsum(shared_volatility(seed), axis=0)), days, names)
        hits += any(r["significant"] for r in stats.lead_lag(frame, names, 10)["pairs"])
    assert hits <= 9  # nominal family-wise rate is 5 of 100


def test_lead_lag_still_finds_a_real_lead_under_shared_volatility():
    days, shocks = pd.bdate_range("2020-01-01", periods=750), shared_volatility(1)
    follower = 0.5 * np.roll(shocks[:, 0], 2) + shocks[:, 1]
    frame = pd.DataFrame({"L": levels(shocks[:, 0], days), "F": levels(follower, days)})
    row = stats.lead_lag(frame, ["F", "L"], 10)["pairs"][0]
    assert (row["leader"], row["lag"], row["significant"]) == ("L", 2, True)


def test_ccf_threshold_is_corrected_for_every_lag():
    out = stats.cross_correlation(walk(DAYS, 1), walk(DAYS, 2), "price", "price", 30)
    z = NormalDist().inv_cdf(1 - 0.05 / (2 * 61))
    assert out["threshold"] == pytest.approx(z / math.sqrt(out["n"]), abs=1e-4)
    assert out["best"]["significant"] is False


def test_ccf_same_day_peak_can_be_significant():
    a = walk(DAYS, 1)
    out = stats.cross_correlation(a, a * np.exp(noise(2)), "price", "price", 30)
    assert out["best"]["lag"] == 0 and out["best"]["significant"] is True


def test_ccf_is_not_fooled_by_shared_volatility():
    days, flagged, above = pd.bdate_range("2020-01-01", periods=750), 0, 0
    for seed in range(200):
        shocks = shared_volatility(seed, assets=2)
        a, b = levels(shocks[:, 0], days), levels(shocks[:, 1], days)
        out = stats.cross_correlation(a, b, "price", "price", 30)
        flagged += out["best"]["significant"]
        above += abs(out["best"]["corr"]) > out["threshold"]
    assert flagged <= 18 < above  # nominal 5% of 200 is 10; the bound alone over-claims


def test_lead_lag_is_sorted_and_capped_but_counts_every_pair():
    names = [f"T{i}" for i in range(8)]
    frame = pd.DataFrame({t: walk(DAYS, i) for i, t in enumerate(names)})
    out = stats.lead_lag(frame, [*names, "NOPE", "T0"], 3)
    assert out["tested"] == 28 and len(out["pairs"]) == 25
    strength = [abs(r["corr"]) * math.sqrt(r["n"]) for r in out["pairs"]]
    assert strength == pytest.approx(sorted(strength, reverse=True), abs=0.01)


def test_scatter_regresses_a_on_b():
    x = noise(1)
    a, b = levels(0.0004 + 2 * x), levels(x)
    out = stats.pair_scatter(a, b, "price", "price", "A", "B")
    assert out["beta"] == pytest.approx(2) and out["alpha"] == pytest.approx(0.0004)
    assert out["r2"] == 1 and out["n"] == len(out["points"]) == 399
    first = out["points"][0]
    assert first["date"] == str(DAYS[1].date())
    assert first["x"] == pytest.approx(x[1]) and first["y"] == pytest.approx(0.0004 + 2 * x[1])
    assert (out["x_label"], out["y_label"]) == ("B log return", "A log return")


def test_scatter_labels_rates_and_needs_ten_points():
    out = stats.pair_scatter(walk(DAYS[:6], 1), walk(DAYS[:6], 2), "price", "rate", "A", RATE)
    assert out["x_label"] == f"{RATE} change" and len(out["points"]) == 5
    assert out["beta"] is out["alpha"] is out["r2"] is None


def test_scatter_with_a_constant_series_has_no_fit():
    out = stats.pair_scatter(walk(DAYS, 1), pd.Series(5.0, index=DAYS), "price", "price", "A", "B")
    assert out["beta"] is None and out["r2"] is None and out["n"] == 399


def test_asset_series_price_rate_and_masked_points():
    frame = pd.DataFrame(
        {
            "P": pd.Series([50, 100, -5, 75.0], index=DAYS[:4]),
            RATE: pd.Series([0.2, np.nan, -0.1], index=DAYS[:3]),
        }
    )
    out = stats.asset_series(frame, [RATE, "P", "NOPE"])
    assert list(out) == [RATE, "P"]
    assert out["P"]["index"] == [100, 200, None, 150]
    assert out["P"]["drawdown"] == [0, 0, None, -0.25]
    assert out[RATE] == {
        "kind": "rate",
        "investable": False,
        "dates": [str(DAYS[0].date()), str(DAYS[2].date())],
        "index": [0.2, -0.1],
        "drawdown": None,
    }


def test_diversification_ranges_from_one_bet_to_n():
    a = walk(DAYS, 1)
    same = stats.diversification(pd.DataFrame({"A": a, "B": a * 2, "C": a * 3}), list("ABC"), 300)
    assert same == {"avg_corr": 1, "effective_bets": 1, "n_assets": 3, "reason": None}
    frame = pd.DataFrame({t: walk(DAYS, i) for i, t in enumerate("ABCD")})
    spread = stats.diversification(frame, list("ABCD"), 300)
    assert 3.8 < spread["effective_bets"] <= 4 and abs(spread["avg_corr"]) < 0.1


def test_diversification_uses_only_measurable_price_assets():
    frame = pd.DataFrame(
        {"A": walk(DAYS, 1), "B": walk(DAYS, 2), RATE: walk(DAYS, 3), "K": pd.Series(5.0, index=DAYS)}
    )
    out = stats.diversification(frame, list(frame), 90)
    assert out == stats.diversification(frame, ["A", "B"], 90) and out["n_assets"] == 2
    assert stats.diversification(frame, ["A", RATE], 90) == {
        "avg_corr": None, "effective_bets": None, "n_assets": 1, "reason": "too_few_assets",
    }


def test_diversification_does_not_assume_unknown_pairs_are_uncorrelated():
    frame = pd.DataFrame({"A": walk(DAYS[:150], 1), "B": walk(DAYS[200:], 2), "C": walk(DAYS, 3)})
    out = stats.diversification(frame, list("ABC"), 90)
    assert out["effective_bets"] is None and out["avg_corr"] is not None and out["n_assets"] == 3


@pytest.mark.parametrize("window, known", [(11, False), (12, True)])
def test_effective_bets_need_two_observations_per_asset(window, known):
    names = list("ABCDEF")
    frame = pd.DataFrame({t: walk(DAYS, i) for i, t in enumerate(names)})
    out = stats.diversification(frame, names, window)
    assert (out["effective_bets"] is not None) is known
    assert out["avg_corr"] is not None and out["n_assets"] == 6


def test_all_pair_changes_match_each_pair_computed_alone():
    days = pd.bdate_range("2024-01-01", periods=400, tz="UTC")
    prices = {"A": walk(days, 1), "B": walk(days, 2).drop(days[50:60])}
    prices["A"].iloc[100] = -1.0  # masked, and nothing may span it
    prices["CRYPTO"] = walk(pd.date_range("2024-01-01", periods=500, tz="UTC"), 3)
    prices["WEEKLY"] = walk(pd.date_range("2024-01-05", periods=80, freq="W-FRI", tz="UTC"), 4)
    prices["MONTHLY"] = walk(pd.date_range("2024-01-01", periods=18, freq="MS", tz="UTC"), 5)
    prices["RATE"] = walk(days, 6) - 100
    prices["EMPTY"] = pd.Series(np.nan, index=days)
    frame, kinds = pd.DataFrame(prices), {"RATE": "rate"}

    pair = stats._all_pair_changes(frame, list(frame), kinds)
    for x in frame:
        for y in frame:
            alone = stats.pair_changes(
                frame[x], frame[y], stats.kind_of(x, kinds), stats.kind_of(y, kinds)
            )
            np.testing.assert_array_equal(pair(x, y), alone.to_numpy(), err_msg=f"{x} {y}")


def test_returns_keep_enough_digits_to_round_to_one_decimal_percent():
    # 12.2468% must not first become 12.25% and then be displayed as 12.3%.
    days = pd.DatetimeIndex(["2024-01-01", "2024-06-01"])
    prices = pd.DataFrame({"A": [100.0, 112.2468]}, index=days)
    assert stats.asset_stats(prices, ["A"])[0]["total_return"] == pytest.approx(0.122468, abs=1e-9)
