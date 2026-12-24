"""Preset holdout, calendar returns and benchmark drawdown, checked against plain numpy/pandas."""
import json
from datetime import date

import numpy as np
import pandas as pd
import pytest

from conftest import walk
from services import stats

DAYS = pd.bdate_range("2020-01-01", periods=400)
METHODS = ["inverse_volatility", "min_variance"]


def holdout(columns, method="inverse_volatility", kinds=None):
    out = stats.preset_weights(pd.DataFrame(columns), list(columns), method, kinds)
    json.dumps(out, allow_nan=False)
    return out["holdout"]


def run(columns, weights, benchmark="SPY", end=None):
    out = stats.portfolio(
        pd.DataFrame(columns), list(weights), list(weights.values()), None, end, benchmark
    )
    json.dumps(out, allow_nan=False)
    return out


def by_period(rows):
    return {row["period"]: row for row in rows}


def expected_result(simple, days):
    """Statistics of a series of returns; `days` has the base date first."""
    level = np.concatenate([[1], np.cumprod(1 + simple)])
    years = (days[-1] - days[0]).days / 365.25
    ann = level[-1] ** (1 / years) - 1
    vol = np.std(simple, ddof=1) * np.sqrt(len(simple) / years)
    return {
        "total_return": level[-1] - 1,
        "ann_return": ann,
        "ann_vol": vol,
        "sharpe": ann / vol,
        "max_drawdown": (level / np.maximum.accumulate(level) - 1).min(),
    }


def assert_result(got, simple, days):
    for name, value in expected_result(simple, days).items():
        assert got[name] == pytest.approx(value, abs=1e-4 if name == "sharpe" else 1e-6), name


# --- holdout ---------------------------------------------------------------


@pytest.mark.parametrize("method", METHODS)
def test_holdout_matches_numpy(method):
    columns = {"A": walk(DAYS, 1), "B": walk(DAYS, 2, vol=0.02)}
    got = holdout(columns, method)
    prices = np.column_stack(list(columns.values()))
    r = prices[1:] / prices[:-1] - 1
    k = 279  # 70% of 399 returns
    fit, test = r[:k], r[k:]
    if method == "min_variance":
        c = np.cov(fit.T)
        first = np.clip((c[1, 1] - c[0, 1]) / (c[0, 0] + c[1, 1] - 2 * c[0, 1]), 0, 1)
        w = np.array([first, 1 - first])
    else:
        w = 1 / fit.std(axis=0, ddof=1)
        w = w / w.sum()
    assert got["reason"] is None
    assert list(got["weights"].values()) == pytest.approx(w, abs=1e-6)
    assert_result(got["preset"], test @ w, DAYS[k:])
    assert_result(got["equal_weight"], test.mean(axis=1), DAYS[k:])
    assert got["fit"] == {
        "start": f"{DAYS[0]:%Y-%m-%d}", "end": f"{DAYS[k]:%Y-%m-%d}", "observations": k}
    assert got["test"] == {
        "start": f"{DAYS[k + 1]:%Y-%m-%d}", "end": f"{DAYS[-1]:%Y-%m-%d}", "observations": 399 - k}


@pytest.mark.parametrize("method", METHODS)
def test_holdout_prices_do_not_influence_the_fit(method):
    a, b = walk(DAYS, 1), walk(DAYS, 2)
    changed = a.copy()
    changed.iloc[280:] = a.iloc[279] * np.linspace(1, 5, 120)
    before, after = holdout({"A": a, "B": b}, method), holdout({"A": changed, "B": b}, method)
    assert before["weights"] == after["weights"]
    assert before["preset"] != after["preset"]


@pytest.mark.parametrize("method", METHODS)
def test_an_asset_that_only_moved_in_the_holdout_is_left_out(method):
    late = walk(DAYS, 3)
    late.iloc[:300] = 50.0
    columns = {"A": walk(DAYS, 1), "B": walk(DAYS, 2), "LATE": late}
    got = holdout(columns, method)
    assert set(got["weights"]) == {"A", "B"}
    assert got["excluded"] == [{"ticker": "LATE", "reason": "no_variation"}]
    without = holdout({k: columns[k] for k in "AB"}, method)
    assert got["preset"] == without["preset"] and got["equal_weight"] == without["equal_weight"]


@pytest.mark.parametrize("method", METHODS)
def test_a_short_flat_series_the_preset_drops_does_not_shorten_the_holdout(method):
    columns = {"A": walk(DAYS, 1), "B": walk(DAYS, 2)}
    flat = pd.Series(50.0, index=DAYS[-13:])
    got = holdout({**columns, "FLAT": flat}, method)
    assert got["reason"] is None
    assert got == holdout(columns, method)


@pytest.mark.parametrize("returns, reason", [(30, "too_few_test"), (31, None)])
def test_holdout_needs_ten_returns_to_test_on(returns, reason):
    days = DAYS[: returns + 1]
    got = holdout({"A": walk(days, 1), "B": walk(days, 2)})
    assert got["reason"] == reason
    assert got["fit"]["observations"] + got["test"]["observations"] == returns
    assert (got["preset"] is None) == (got["equal_weight"] is None) == bool(reason)
    if reason:
        assert got["needed"] == 10 and got["test"]["observations"] == 9
    else:  # ten business days are too short a span to annualise
        assert got["preset"]["ann_return"] is None and got["preset"]["sharpe"] is None
        assert got["preset"]["total_return"] is not None


@pytest.mark.parametrize("returns, reason", [(57, "too_few_fit"), (58, None)])
def test_minimum_variance_holdout_needs_two_returns_per_asset_to_fit(returns, reason):
    days = DAYS[: returns + 1]
    got = holdout({f"A{i}": walk(days, i) for i in range(20)}, "min_variance")
    assert got["reason"] == reason
    assert got["fit"]["observations"] == returns * 7 // 10
    if reason:
        assert got["needed"] == 40


def test_holdout_is_absent_without_preset_weights():
    days = DAYS[:8]
    assert holdout({"A": walk(days, 1), "B": walk(days, 2)}) is None


def test_monthly_holdout_uses_months():
    months = pd.date_range("2015-01-01", periods=61, freq="MS")
    got = holdout({"A": walk(months, 1), "B": walk(months, 2)})
    assert (got["fit"]["observations"], got["test"]["observations"]) == (42, 18)
    assert got["test"]["start"] == "2018-08-01"
    assert got["frequency"] == "monthly"


# --- walk-forward ----------------------------------------------------------


def walk_forward(columns, method="inverse_volatility"):
    return holdout(columns, method)["walk_forward"]


@pytest.mark.parametrize("method", METHODS)
def test_walk_forward_matches_numpy(method):
    columns = {"A": walk(DAYS, 1), "B": walk(DAYS, 2, vol=0.02)}
    got = walk_forward(columns, method)
    prices = np.column_stack(list(columns.values()))
    r = prices[1:] / prices[:-1] - 1
    edges = [199, 239, 279, 319, 359, 399]  # five equal parts of the later half of 399 returns
    assert got["reason"] is None and len(got["splits"]) == 5
    higher = lower = 0
    for split, k, stop in zip(got["splits"], edges, edges[1:]):
        fit, test, days = r[:k], r[k:stop], DAYS[k : stop + 1]
        if method == "min_variance":
            c = np.cov(fit.T)
            first = np.clip((c[1, 1] - c[0, 1]) / (c[0, 0] + c[1, 1] - 2 * c[0, 1]), 0, 1)
            w = np.array([first, 1 - first])
        else:
            w = 1 / fit.std(axis=0, ddof=1)
            w = w / w.sum()
        assert list(split["weights"].values()) == pytest.approx(w, abs=1e-6)
        assert_result(split["preset"], test @ w, days)
        assert_result(split["equal_weight"], test.mean(axis=1), days)
        assert split["fit"] == {
            "start": f"{DAYS[0]:%Y-%m-%d}", "end": f"{DAYS[k]:%Y-%m-%d}", "observations": k}
        assert split["test"] == {
            "start": f"{DAYS[k + 1]:%Y-%m-%d}", "end": f"{DAYS[stop]:%Y-%m-%d}",
            "observations": stop - k}
        higher += np.prod(1 + test @ w) > np.prod(1 + test.mean(axis=1))
        lower += np.std(test @ w) < np.std(test.mean(axis=1))
    assert (got["higher_return"], got["lower_volatility"]) == (higher, lower)
    assert (got["return_tests"], got["volatility_tests"]) == (5, 5)
    assert 0 < lower  # the volatile asset gets less weight


@pytest.mark.parametrize("method", METHODS)
def test_walk_forward_does_not_look_ahead(method):
    a, b = walk(DAYS, 1), walk(DAYS, 2)
    changed = a.copy()
    changed.iloc[280:] = a.iloc[279] * np.linspace(1, 5, 120)  # the third split tests from here
    before = walk_forward({"A": a, "B": b}, method)["splits"]
    after = walk_forward({"A": changed, "B": b}, method)["splits"]
    assert before[:2] == after[:2]
    assert before[2]["weights"] == after[2]["weights"]
    assert before[2]["preset"] != after[2]["preset"]
    assert before[3]["weights"] != after[3]["weights"]


def test_walk_forward_adds_an_asset_once_it_has_moved():
    late = walk(DAYS, 3)
    late.iloc[:300] = 50.0
    columns = {"A": walk(DAYS, 1), "B": walk(DAYS, 2), "LATE": late}
    splits = walk_forward(columns)["splits"]
    assert [set(s["weights"]) == {"A", "B"} for s in splits] == [True] * 3 + [False] * 2
    assert splits[2]["excluded"] == [{"ticker": "LATE", "reason": "no_variation"}]
    assert splits[3]["excluded"] == []
    without = walk_forward({k: columns[k] for k in "AB"})["splits"]
    assert splits[:3] == [{**s, "excluded": splits[0]["excluded"]} for s in without[:3]]


def test_walk_forward_leaves_out_splits_without_a_moving_asset():
    late = walk(DAYS, 3)
    late.iloc[:250] = 50.0
    got = walk_forward({"LATE": late})
    assert [s["fit"]["observations"] for s in got["splits"]] == [279, 319, 359]
    # Alone, an asset has the same weight in both mixes: there is nothing to win.
    assert (got["higher_return"], got["lower_volatility"]) == (0, 0)
    assert (got["return_tests"], got["volatility_tests"]) == (0, 0)


def test_walk_forward_counts_only_splits_that_compare_two_mixes():
    late = walk(DAYS, 3, vol=0.02)
    late.iloc[:300] = 50.0  # the first three splits hold A alone
    got = walk_forward({"A": walk(DAYS, 1), "LATE": late})
    assert [len(s["weights"]) for s in got["splits"]] == [1, 1, 1, 2, 2]
    assert (got["return_tests"], got["volatility_tests"]) == (2, 2)


def test_walk_forward_does_not_count_a_figure_that_could_not_be_calculated(monkeypatch):
    real, calls = stats._against_equal_weight, []

    def overflow(*args):
        out = real(*args)
        calls.append(1)
        if len(calls) == 2:  # the first call is the 70/30 test
            out["equal_weight"]["total_return"] = None
        return out

    monkeypatch.setattr(stats, "_against_equal_weight", overflow)
    got = walk_forward({"A": walk(DAYS, 1), "B": walk(DAYS, 2)})
    assert len(got["splits"]) == 5
    assert (got["return_tests"], got["volatility_tests"]) == (4, 5)


def test_walk_forward_has_its_own_frequency():
    months = pd.date_range("2015-01-01", periods=100, freq="MS")
    days = pd.bdate_range("2015-01-01", months[-1] + pd.offsets.MonthEnd())
    late = walk(months, 3)
    late.iloc[:80] = 50.0  # left out of the 70/30 test, which can then use daily values
    got = holdout({"A": walk(days, 1), "B": walk(days, 2), "LATE": late})
    assert got["frequency"] == "daily"
    assert got["walk_forward"]["frequency"] == "monthly"
    assert walk_forward({"A": walk(DAYS, 1), "B": walk(DAYS, 2)})["frequency"] == "daily"


@pytest.mark.parametrize("returns, splits", [(38, 0), (39, 2), (59, 3), (99, 5), (300, 5)])
def test_walk_forward_has_fewer_splits_for_short_histories(returns, splits):
    days = DAYS[: returns + 1]
    got = walk_forward({"A": walk(days, 1), "B": walk(days, 2)})
    assert len(got["splits"]) == splits
    assert all(s["test"]["observations"] >= 10 for s in got["splits"])
    if splits:
        assert got["reason"] is None and got["needed"] is None
        assert got["splits"][-1]["test"]["end"] == f"{days[-1]:%Y-%m-%d}"
    else:
        assert (got["reason"], got["needed"]) == ("too_few_returns", 39)
        assert got["observations"] == returns


@pytest.mark.parametrize("returns, splits", [(59, 0), (60, 2)])
def test_walk_forward_minimum_variance_fits_two_returns_per_asset(returns, splits):
    days = DAYS[: returns + 1]
    got = walk_forward({f"A{i}": walk(days, i) for i in range(20)}, "min_variance")
    assert len(got["splits"]) == splits
    if splits:
        assert got["splits"][0]["fit"]["observations"] == 40
    else:
        assert got["needed"] == 60


def test_walk_forward_is_absent_without_a_holdout_result():
    days = DAYS[:31]
    assert walk_forward({"A": walk(days, 1), "B": walk(days, 2)}) is None


# --- calendar returns ------------------------------------------------------


def test_monthly_and_yearly_returns_match_pandas():
    a, spy = walk(DAYS, 1), walk(DAYS, 3)
    out = run({"A": a, "SPY": spy}, {"A": 1}, end=date(2021, 7, 13))
    for rows, series in ((out["calendar_returns"], a), (out["benchmark"]["calendar_returns"], spy)):
        for name, freq, fmt in (("monthly", "ME", "%Y-%m"), ("yearly", "YE", "%Y")):
            closes = series.resample(freq).last()
            want = (closes / closes.shift().fillna(series.iloc[0]) - 1).to_dict()
            got = {row["period"]: row["return"] for row in rows[name]}
            assert got == pytest.approx({f"{d:{fmt}}": v for d, v in want.items()}, abs=1e-6)


def test_months_compound_to_years_and_years_to_the_total():
    out = run({"A": walk(DAYS, 1), "B": walk(DAYS, 2)}, {"A": 2, "B": 1}, end=date(2021, 7, 13))
    rows = out["calendar_returns"]
    for year in rows["yearly"]:
        months = [m["return"] for m in rows["monthly"] if m["period"][:4] == year["period"]]
        assert np.prod(1 + np.array(months)) - 1 == pytest.approx(year["return"], abs=2e-5)
    total = np.prod([1 + y["return"] for y in rows["yearly"]])
    assert total * 100 == pytest.approx(out["index"][-1], abs=1e-3)


def test_only_incomplete_periods_are_marked_partial():
    out = run({"A": walk(DAYS, 1)}, {"A": 1}, end=date(2021, 7, 13))
    assert DAYS[-1] == pd.Timestamp("2021-07-13")
    rows = out["calendar_returns"]
    partial = [r["period"] for r in rows["monthly"] if r["partial"]]
    assert partial == ["2020-01", "2021-07"]
    assert [r["partial"] for r in rows["yearly"]] == [True, True]
    first = rows["monthly"][0]
    assert (first["start"], first["end"]) == ("2020-01-01", "2020-01-31")
    assert rows["monthly"][1]["start"] == "2020-01-31"


@pytest.mark.parametrize(
    "last, end, partial",
    [
        ("2021-05-28", date(2021, 6, 30), False),  # the 31st was a holiday
        ("2021-05-28", date(2021, 5, 28), True),  # the range ends before the month does
        ("2021-05-26", date(2021, 6, 30), True),
        ("2021-04-30", date(2021, 4, 30), False),
        ("2021-05-28", date(2021, 5, 31), False),
        ("2024-03-28", date(2024, 3, 31), False),  # Good Friday
        ("2021-06-29", date(2021, 6, 30), True),  # the 30th was a trading day
        ("2021-06-29", date(2021, 7, 2), True),
    ],
)
def test_a_holiday_at_the_month_end_does_not_make_it_partial(last, end, partial):
    days = pd.bdate_range(pd.bdate_range(end=f"{last[:4]}-01-31", periods=1)[0], last)
    rows = run({"A": walk(days, 1)}, {"A": 1}, end=end)["calendar_returns"]["monthly"]
    assert rows[-1]["period"] == last[:7] and rows[-1]["partial"] is partial
    # January holds only the base value, so it has no return and February is complete.
    assert rows[0]["period"] == f"{last[:4]}-02" and not rows[0]["partial"]


def test_an_asset_that_trades_every_day_gets_no_holiday():
    days = pd.date_range("2021-01-31", "2021-05-30")
    rows = run({"BTC-USD": walk(days, 1)}, {"BTC-USD": 1}, end=date(2021, 6, 30))
    assert rows["calendar_returns"]["monthly"][-1]["partial"] is True


def test_a_missing_month_is_not_hidden_in_the_next_one():
    days = DAYS[(DAYS < "2020-05-01") | (DAYS >= "2020-06-01")]
    rows = by_period(run({"A": walk(days, 1)}, {"A": 1})["calendar_returns"]["monthly"])
    assert "2020-04" in rows and "2020-07" in rows
    assert "2020-05" not in rows and "2020-06" not in rows


def test_weeks_belong_to_the_month_they_were_measured_in():
    fridays = pd.date_range("2020-01-03", periods=60, freq="W-FRI")
    a = walk(fridays, 1)
    rows = run({"A": a}, {"A": 1})["calendar_returns"]["monthly"]
    closes = a.resample("ME").last()
    # The week of 2020-04-27 was measured on Friday 1 May.
    want = closes["2020-05-31"] / closes["2020-04-30"] - 1
    may = by_period(rows)["2020-05"]
    assert may["return"] == pytest.approx(want, abs=1e-6)
    assert (may["start"], may["end"], may["partial"]) == ("2020-04-24", "2020-05-29", False)


def test_monthly_portfolio_starts_with_its_second_month():
    months = pd.date_range("2020-01-01", periods=24, freq="MS")
    a, spy = walk(months, 1), walk(pd.bdate_range("2020-01-01", "2021-12-31"), 3)
    out = run({"A": a, "SPY": spy}, {"A": 1}, end=date(2021, 12, 31))
    mine, theirs = (x["calendar_returns"] for x in (out, out["benchmark"]))
    assert len(mine["monthly"]) == len(theirs["monthly"]) == 23
    assert mine["monthly"][0]["period"] == "2020-02"
    assert not any(r["partial"] for r in mine["monthly"])
    closes = spy.resample("ME").last()
    want = (closes / closes.shift() - 1).iloc[1:]
    assert [r["return"] for r in theirs["monthly"]] == pytest.approx(want.tolist(), abs=1e-6)
    assert [r["partial"] for r in mine["yearly"]] == [True, False]


def test_quarterly_portfolio_has_only_yearly_returns():
    quarters = pd.date_range("2018-01-01", periods=12, freq="QS")
    rows = run({"A": walk(quarters, 1)}, {"A": 1})["calendar_returns"]
    assert rows["monthly"] == []
    assert [r["period"] for r in rows["yearly"]] == ["2018", "2019", "2020"]


def test_benchmark_returns_cover_the_same_span_as_the_portfolios():
    spy = walk(DAYS, 3)
    spy = spy[(spy.index >= "2020-03-16") & (spy.index <= "2021-05-14")]
    out = run({"A": walk(DAYS, 1), "SPY": spy}, {"A": 1})
    months = [r["period"] for r in out["benchmark"]["calendar_returns"]["monthly"]]
    assert months[0] == "2020-04" and months[-1] == "2021-04"
    assert out["benchmark"]["calendar_returns"]["yearly"] == []
    assert out["calendar_returns"]["monthly"][0]["period"] == "2020-01"


def test_crypto_months_are_compared_with_the_benchmarks_last_trading_day():
    every_day = pd.date_range("2020-02-01", "2020-12-31")  # starts on a Saturday
    spy = walk(pd.bdate_range("2020-02-01", "2020-12-31"), 3)
    out = run({"BTC-USD": walk(every_day, 1), "SPY": spy}, {"BTC-USD": 1}, end=date(2020, 12, 31))
    theirs = by_period(out["benchmark"]["calendar_returns"]["monthly"])
    assert len(theirs) == 11
    assert theirs["2020-05"]["end"] == "2020-05-29"
    assert theirs["2020-05"]["return"] == pytest.approx(
        spy["2020-05-29"] / spy["2020-04-30"] - 1, abs=1e-6
    )


    btc = walk(every_day, 1)
    assert theirs["2020-05"]["portfolio_return"] == pytest.approx(
        btc["2020-05-29"] / btc["2020-04-30"] - 1, abs=1e-6
    )


@pytest.mark.parametrize("last", ["2020-07-31", "2020-05-29"])
def test_a_benchmark_without_the_last_sessions_is_compared_over_its_own_dates(last):
    a = walk(pd.bdate_range("2020-01-31", last), 1)
    a["2020-05-26":] *= 1.13  # a jump the benchmark has no values for
    spy = a.drop(a["2020-05-25":"2020-05-29"].index)
    out = run({"A": a, "SPY": spy}, {"A": 1}, end=date.fromisoformat(last))
    theirs = by_period(out["benchmark"]["calendar_returns"]["monthly"])
    assert theirs["2020-05"]["end"] == "2020-05-22"
    assert by_period(out["calendar_returns"]["monthly"])["2020-05"]["end"] == "2020-05-29"
    rows = [r for name in ("monthly", "yearly") for r in out["benchmark"]["calendar_returns"][name]]
    assert rows
    for row in rows:
        assert row["portfolio_return"] == pytest.approx(row["return"], abs=2e-6)
        want = a[row["end"]] / a[row["start"]] - 1
        assert row["portfolio_return"] == pytest.approx(want, abs=2e-6)


def test_a_weekly_benchmark_is_compared_with_the_sampled_portfolio():
    a = walk(pd.bdate_range("2020-01-03", "2020-12-31"), 1)
    out = run({"A": a, "SPY": a.resample("W-FRI").last().iloc[:-1]}, {"A": 1})
    rows = out["benchmark"]["calendar_returns"]["monthly"]
    assert len(rows) > 5
    for row in rows:
        assert row["portfolio_return"] == pytest.approx(row["return"], abs=2e-6)


def test_no_result_has_no_calendar_returns():
    out = run({"A": walk(DAYS, 1)}, {"A": 0})
    assert out["calendar_returns"] == {"monthly": [], "yearly": []}


# --- benchmark drawdown ----------------------------------------------------


def test_benchmark_drawdown_matches_numpy():
    spy = walk(DAYS, 3).iloc[50:]
    got = run({"A": walk(DAYS, 1), "SPY": spy}, {"A": 1})["benchmark"]
    level = spy.to_numpy()
    assert len(got["drawdown"]) == len(got["dates"]) == 350
    np.testing.assert_allclose(
        got["drawdown"], level / np.maximum.accumulate(level) - 1, atol=5.1e-5
    )


def test_unusable_benchmark_has_no_drawdown():
    got = run({"A": walk(DAYS, 1)}, {"A": 1})["benchmark"]
    assert got["reason"] == "no_data" and got["drawdown"] == []
    assert got["calendar_returns"] == {"monthly": [], "yearly": []}
