import json
from dataclasses import replace
from datetime import date

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

import routers.correlations as correlations_router
from conftest import walk
from main import app
from services import backtest, backtest_checks, backtest_insight, stats
from services.backtest import Settings

DAYS = pd.bdate_range("2020-01-01", periods=600)
FREE = Settings(fee=0, slippage=0, holdout=0.3)


def simulated(columns, script, settings=FREE, start=None, end=None, others=None, bills=None):
    frame = pd.DataFrame({**columns, **(others or {})})
    market = backtest.build_market(frame, list(columns), list(others or {}), {})
    start, end = start or frame.index[0].date(), end or frame.index[-1].date()
    prepared, reason = backtest.prepare(market, script, {}, start, end)
    assert reason is None
    return backtest.simulate(
        market, prepared.program, settings, prepared.first, prepared.last, bills
    )


def few(values, start="2020-01-06"):
    return pd.Series(values, pd.bdate_range(start, periods=len(values)), dtype=float)


def test_a_position_earns_only_after_its_fill():
    prices = few([100, 110, 121, 133.1])
    result = simulated({"A": prices}, "target(1)")
    # Decided at 100, filled at 110: the first 10% is missed.
    np.testing.assert_allclose(result.equity, [10000, 10000, 11000, 12100])
    same = simulated({"A": prices}, "target(1)", replace(FREE, fill="same"))
    np.testing.assert_allclose(same.equity, [10000, 11000, 12100, 13310])


def test_rules_enter_and_leave_at_the_next_close():
    prices = few([10, 12, 12, 9, 6, 6])
    result = simulated({"A": prices}, "enter(close > 11)\nexit(close < 10)")
    # Entered at the second 12, left at the first 6.
    np.testing.assert_allclose(result.equity, [10000, 10000, 10000, 7500, 5000, 5000])
    (trade,) = result.trades
    assert (trade["entry"], trade["exit"]) == ("2020-01-08", "2020-01-10")
    assert (trade["return"], trade["pnl"], trade["exit_reason"]) == (-0.5, -5000, "rule")
    assert (trade["worst"], trade["best"]) == (-0.5, 0)


def test_costs_are_charged_on_what_is_traded():
    flat = few([100] * 6)
    costly = replace(FREE, fee=0.01, slippage=0.01, fixed_fee=5)
    result = simulated({"A": flat}, "enter(close > 1)\nmax_hold(2)", costly)
    # equity = E - 2% of the position - 5, all of it invested
    invested = (10000 - 5) / 1.02
    left = invested - invested * 0.02 - 5
    np.testing.assert_allclose(result.equity, [10000, invested, invested, invested, left, left])
    assert result.costs.sum() == pytest.approx(10000 - left)
    assert result.trades[0]["pnl"] == pytest.approx(left - 10000, abs=0.01)
    assert result.weights.max() <= 1 + 1e-12


def test_a_steady_mix_matches_the_portfolio():
    columns = {"A": walk(DAYS, 1), "B": walk(DAYS, 2)}
    result = simulated(columns, "target(0.5)\nrebalance('daily')")
    out = stats.portfolio(pd.DataFrame(columns).iloc[1:], ["A", "B"], [0.5, 0.5])
    np.testing.assert_allclose(result.equity[1:] / 100, out["index"], rtol=1e-4)


def test_weights_drift_between_rebalances():
    up, flat = few([100, 100, 200, 200]), few([50, 50, 50, 50])
    result = simulated({"A": up, "B": flat}, "target(0.5)")
    np.testing.assert_allclose(result.equity, [10000, 10000, 15000, 15000])
    np.testing.assert_allclose(result.weights[-1], [2 / 3, 1 / 3])


def test_small_drifts_can_be_left_alone():
    columns = {"A": walk(DAYS, 1), "B": walk(DAYS, 2)}
    often = simulated(columns, "target(0.5)")
    seldom = simulated(columns, "target(0.5)\nrebalance('monthly', 0.03)")
    days = np.flatnonzero(seldom.traded)[1:]
    assert 0 < len(days) < np.count_nonzero(often.traded) - 1
    assert (np.abs(seldom.weights[days - 1] - 0.5).max(axis=1) >= 0.03).all()


def test_monthly_targets_are_decided_on_the_first_day_of_a_month():
    result = simulated({"A": walk(DAYS, 1), "B": walk(DAYS, 2)}, "target(0.5)")
    months = result.index.to_period("M")
    decided = np.concatenate([[True], months[1:] != months[:-1]])
    assert (np.flatnonzero(result.traded) == np.flatnonzero(decided[:-1]) + 1).all()


def test_the_day_of_the_month_can_be_moved():
    columns = {"A": walk(DAYS, 1), "B": walk(DAYS, 2)}
    result = simulated(columns, "target(0.5)", replace(FREE, offset=5))
    first = np.flatnonzero(np.diff(result.index.to_period("M").asi8)) + 1
    assert (np.flatnonzero(result.traded)[1:] == first[: len(np.flatnonzero(result.traded)) - 1] + 6).all()
    frame = pd.DataFrame(columns)
    out = backtest_checks.stress(frame, {}, ["A", "B"], [], "target(0.5)", {}, FREE,
                                 DAYS[0].date(), DAYS[-1].date(), None)
    assert [len(g["rows"]) for g in out["groups"] if g["id"] == "schedule"] == [3]


def test_an_asset_can_have_its_own_costs():
    columns = {"A": walk(DAYS, 1), "B": walk(DAYS, 2)}
    usual = replace(FREE, fee=0.001, slippage=0.001)
    same = simulated(columns, "target(0.5)", replace(usual, asset_costs={"A": 0.002, "Z": 0.05}))
    np.testing.assert_allclose(same.equity, simulated(columns, "target(0.5)", usual).equity)
    own = simulated(columns, "target(0.5)", replace(FREE, asset_costs={"B": 0.01}))
    paid = {t: sum(x["costs"] for x in own.trades if x["ticker"] == t) for t in columns}
    assert paid["A"] == 0 and paid["B"] > 0
    assert own.costs.sum() == pytest.approx(paid["B"], abs=0.02)
    # The first purchase: 1% of half of what is left after it.
    assert own.costs[own.costs > 0][0] == pytest.approx(FREE.capital * 0.005 / 1.005, rel=1e-6)


def test_stress_multiplies_an_assets_own_costs():
    frame = pd.DataFrame({"A": walk(DAYS, 1), "B": walk(DAYS, 2)})
    out = backtest_checks.stress(frame, {}, ["A", "B"], [], "target(0.5)", {},
                                 replace(FREE, asset_costs={"B": 0.01}),
                                 DAYS[0].date(), DAYS[-1].date(), None)
    rows = next(g["rows"] for g in out["groups"] if g["id"] == "costs")
    assert [r["label"] for r in rows] == ["No costs", "2× the costs", "5× the costs"]
    grown = [r["total_return"] for r in rows]
    assert grown[0] > grown[1] > grown[2]


def test_a_stop_with_daily_targets_is_explained():
    columns = {"A": walk(DAYS, 1)}
    script = 'target(1)\nstop_loss(0.05)\nrebalance("{}")'
    said = lambda every: simulated(columns, script.format(every), FREE).warnings  # noqa: E731
    assert any("opens again the next day" in w for w in said("daily"))
    assert not any("opens again" in w for w in said("monthly"))


def test_a_result_is_split_into_market_and_the_rest():
    days = pd.bdate_range("2015-01-01", periods=1500)
    rng = np.random.default_rng(3)
    market, own = rng.normal(0.0004, 0.01, 1499), rng.normal(0, 0.002, 1499)
    cash = 1.03 ** (1 / 261) - 1
    line = lambda r: pd.Series(np.concatenate([[1], np.cumprod(1 + r)]), days)  # noqa: E731
    bills = pd.Series(3.0, pd.bdate_range("2014-12-01", periods=1600))
    free = stats.RiskFree(bills)
    strategy = cash + 0.5 * (market - cash) + own - own.mean() + 0.0001
    out = backtest._against(line(strategy), line(market), free)
    fit = np.polyfit(market, strategy, 1)
    assert out["beta"] == pytest.approx(fit[0], abs=1e-4)
    yearly = 1499 / ((days[-1] - days[0]).days / 365.25)
    rate = free.over(days[0], days[-1])["rate"]
    daily = (1 + rate) ** (1 / yearly) - 1
    assert out["alpha"] == pytest.approx((fit[1] - daily * (1 - fit[0])) * yearly, abs=1e-6)
    assert out["alpha_low"] < out["alpha"] < out["alpha_high"]
    assert out["up_capture"] == pytest.approx(0.55, abs=0.12)
    # Half in the market is as volatile as half in the market, and returns the same.
    half = backtest._against(line(daily + 0.5 * (market - daily)), line(market), free)
    assert half["same_risk_share"] == pytest.approx(0.5, abs=1e-4)
    years = (days[-1] - days[0]).days / 365.25
    assert half["same_risk_return"] == pytest.approx(
        np.prod(1 + daily + 0.5 * (market - daily)) ** (1 / years) - 1, abs=1e-6)
    assert half["alpha"] == pytest.approx(0, abs=1e-6)
    # Too short for yearly figures, and a line that never moves.
    short = backtest._against(line(strategy)[:22], line(market)[:22], free)
    assert short["beta"] is not None and short["alpha"] is None
    assert set(backtest._against(line(strategy), line(market * 0), free).values()) == {None}


def test_a_deposit_does_not_undo_a_wipe_out():
    turn = int(np.argmax(DAYS.month != DAYS[0].month))
    price = np.where(np.arange(len(DAYS)) < turn, 100.0, 70.0)
    how = replace(FREE, max_leverage=5, deposit=30_000)
    result = report(pd.DataFrame({"A": pd.Series(price, DAYS), "B": walk(DAYS, 1)}),
                    "target(where(is_asset('A'), 5, 0))", how)
    assert result["bust"] and result["metrics"]["total_return"] == -1
    account = result["account"]
    assert account["total_paid_in"] == FREE.capital and account["final_value"] == 0
    assert account["hold_values"][-1] is None and account["hold_final_value"] < FREE.capital


@pytest.mark.parametrize("script", [
    'target(0.5)\nrebalance("yearly")',
    'target(where(close > sma(close, 50), 0.5, 0))\nrebalance("yearly")',
    'target(0.5)\nrebalance("yearly")\nstop_loss(0.05)',
    'target(0.5)\nrebalance("monthly", 0.05)',
    "enter(close > sma(close, 20))\nstop_loss(0.05)",
    "enter(close > sma(close, 20))\nallocate('held')",
])
@pytest.mark.parametrize("fill", ["next", "same"])
def test_a_tiny_deposit_changes_nothing(script, fill):
    columns = {"A": walk(DAYS, 1), "B": walk(DAYS, 2)}
    how = replace(FREE, fill=fill)
    plain = simulated(columns, script, how)
    tiny = simulated(columns, script, replace(how, deposit=1e-4))
    np.testing.assert_allclose(tiny.weights, plain.weights, atol=1e-6)
    np.testing.assert_allclose(tiny.equity, plain.equity, rtol=1e-6)


def test_deposits_go_into_what_is_held():
    columns = {"A": walk(DAYS, 1), "B": walk(DAYS, 2)}
    result = simulated(columns, 'target(where(is_asset("A"), 0.3, 0.2))\nrebalance("yearly")',
                       replace(FREE, deposit=5000))
    day = np.flatnonzero(result.deposits)[2]
    before, after = result.weights[day - 1], result.weights[day + 1]
    assert result.weights[day].sum() < before.sum() - 0.05  # still in cash
    np.testing.assert_allclose(after, before, atol=0.01)
    assert result.traded[day + 1] == pytest.approx(5000 * before.sum(), rel=0.03)


def test_figures_after_a_wipe_out_stop_there():
    from_market = walk(DAYS, 1)
    line = from_market.copy()
    line.iloc[300:] = 0.0
    free = stats.RiskFree(None)
    cut = backtest._against(line, from_market, free)
    assert cut == backtest._against(line.iloc[:301], from_market.iloc[:301], free)


def test_a_very_high_money_weighted_return():
    days = pd.date_range("2024-01-01", periods=101)
    result = simulated({"A": pd.Series(1.012 ** np.arange(101.0), days)}, "target(1)",
                       replace(FREE, deposit=0.01, fill="same"))
    rate = backtest._money_weighted(result, FREE.capital)
    assert rate == pytest.approx(1.012 ** 365.25 - 1, rel=0.01)


def test_timing_with_many_assets_and_seven_day_weeks():
    rng = np.random.default_rng(1)
    days = 1200
    price = np.cumprod(1 + rng.normal(0.001, 0.02, days))
    on = np.repeat(rng.random(days // 20) > 0.4, 20) * 0.9
    one = backtest_insight.timing(on[:, None], price[:, None], years=days / 365.25)
    many = backtest_insight.timing(np.tile(on[:, None] / 25, 25), np.tile(price[:, None], 25),
                                   years=days / 365.25)
    assert one == many
    moves = price[1:] / price[:-1] - 1
    assert one["actual"] == pytest.approx(
        np.prod(1 + on[:-1] * moves) ** (365.25 / days) - 1, abs=1e-5)


def test_cost_multiples_that_mean_nothing_are_left_out():
    frame = pd.DataFrame({"A": walk(DAYS, 1)})
    out = backtest_checks.stress(frame, {}, ["A"], [], "target(1)", {},
                                 replace(FREE, fee=0.04, slippage=0.04),
                                 DAYS[0].date(), DAYS[-1].date(), None)
    rows = next(g["rows"] for g in out["groups"] if g["id"] == "costs")
    assert [r["label"] for r in rows] == ["No costs", "2× the costs"]


def test_a_sweep_that_takes_too_long_to_check_is_stopped(monkeypatch):
    from services import backtest_run
    monkeypatch.setattr(backtest_run, "MAX_CHECK_SECONDS", 0.0)
    with pytest.raises(backtest_run.ScriptError, match="too long"):
        backtest_run.widest('n = param("N", 5, 1, 50)\ntarget(sma(close, n))', {}, {"N": [5, 6]})


@pytest.mark.parametrize("body", [
    '{"script": "target(1)", "tickers": ["SPY"], "start": "2020-01-01", "end": "2021-01-01",'
    ' "settings": {"fee": NaN}}',
    '{"script": "target(1)", "tickers": ["SPY"], "start": "2020-01-01", "end": "2021-01-01",'
    ' "settings": {"asset_costs": {"SPY": Infinity}}}',
])
def test_numbers_that_are_not_finite_are_refused(body):
    from fastapi.testclient import TestClient

    import main
    client = TestClient(main.app, base_url="http://localhost", raise_server_exceptions=False)
    answer = client.post("/backtest", content=body, headers={"content-type": "application/json"})
    assert answer.status_code == 422
    assert "finite" in json.dumps(answer.json()) or "less than" in json.dumps(answer.json())


def test_how_much_came_from_a_few_days_and_trades():
    days = pd.bdate_range("2010-01-01", periods=900)
    line, hold = walk(days, 5), walk(days, 6)
    trades = [{"pnl": p} for p in [100.0, 50, 25, 10, 5, *[-4.0] * 20]]
    out = backtest_insight.concentration(line, hold, trades)
    years = (days[-1] - days[0]).days / 365.25
    for name, values in (("strategy", line), ("hold", hold)):
        change = values.pct_change()
        for row in out["days"]:
            best = change.drop(change.nlargest(row["count"]).index)
            worst = change.drop(change.nsmallest(row["count"]).index)
            for key, kept in (("without_best", best), ("without_worst", worst)):
                assert row[key][name] == pytest.approx((1 + kept).prod() ** (1 / years) - 1, abs=2e-6)
    assert [row["count"] for row in out["days"]] == [0, 5, 10, 20]
    assert out["trades"] == {
        "count": 25, "profit": 110,
        "best": [{"count": 1, "profit": 100}, {"count": 3, "profit": 175}, {"count": 5, "profit": 190}],
    }
    assert backtest_insight.concentration(line, hold, trades[:19])["trades"] is None
    assert backtest_insight.concentration(line[:400], hold[:400], trades) is None
    line.iloc[-1] = 0
    assert backtest_insight.concentration(line, hold, trades) is None


def test_results_by_market_condition():
    days = pd.bdate_range("2010-01-01", periods=2000)
    hold, line = walk(days, 5), walk(days, 6)
    rows = {r["id"]: r for r in backtest_insight.conditions(line, hold)}
    # Day by day, using only what came before each day.
    sums = {k: [0.0, 0.0, 0.0, 0] for k in rows}
    swings = []
    for i in range(1, len(days)):
        past = hold.iloc[:i]
        change = [np.log(s.iloc[i] / s.iloc[i - 1]) for s in (line, hold)]
        names = []
        if i >= 200:
            names.append("rising" if past.iloc[-1] > past.iloc[-200:].mean() else "falling")
        if i >= 22:
            swings.append(np.diff(np.log(past.iloc[-22:])).std(ddof=1))
            if len(swings) >= 200:
                names.append("calm" if swings[-1] <= np.median(swings) else "turbulent")
        for name in names:
            sums[name][0] += change[0]
            sums[name][1] += change[1]
            sums[name][2] += (days[i] - days[i - 1]).days / 365.25
            sums[name][3] += 1
    for name, (own, other, years, count) in sums.items():
        assert rows[name]["days"] == count
        assert rows[name]["strategy"] == pytest.approx(np.expm1(own / years), abs=1e-5)
        assert rows[name]["hold"] == pytest.approx(np.expm1(other / years), abs=1e-5)
    assert rows["rising"]["share"] + rows["falling"]["share"] == pytest.approx(1, abs=1e-3)
    assert backtest_insight.conditions(line[:150], hold[:150]) is None
    flat = pd.Series(100.0, days)
    json.dumps(backtest_insight.conditions(line, flat), allow_nan=False)


def test_a_quick_wipe_out_is_a_full_loss_a_year():
    line = pd.Series([100.0, 50, 0, 0], DAYS[:4])
    assert backtest.measure(line, stats.RiskFree(None))["ann_return"] == -1


def test_why_a_test_starts_late():
    frame = pd.DataFrame({"A": walk(DAYS, 1)})
    assert report(frame, "target(1)")["late_reason"] is None
    late = report(frame, "enter(close > sma(close, 60))")
    assert late["late_start"] and late["late_reason"] == "warm_up"
    frame.iloc[:100] = np.nan
    assert report(frame, "target(1)")["late_reason"] == "prices"


def test_a_sweep_without_a_single_valid_combination_explains_why():
    market = backtest.build_market(pd.DataFrame({"A": walk(DAYS, 1)}), ["A"], [], {})
    with pytest.raises(backtest_checks.ScriptError):
        backtest_checks.sweep(market, 'n = param("N", 5)\ntarget(sma(close, n))', {},
                              {"N": [0, -5]}, FREE, DAYS[0].date(), DAYS[-1].date(), None)


SCRIPTS = [
    "enter(close > sma(close, 20))",
    "enter(crosses_above(sma(close, 5), sma(close, 20)))\nexit(rsi(close, 5) > 70)\nallocate('held')",
    "target(top(roc(close, 20), 1))\nrebalance('weekly')",
    "target(normalize(1 / volatility(close, 20)))\nstop_loss(0.05)",
    "enter(close > sma(close, 20))\nenter_short(close < sma(close, 20))\ntrailing_stop(0.04)",
    "enter(rsi(close, 5) < 60)\nmax_positions(1, roc(close, 10))\ntake_profit(0.03)\nmax_hold(9)",
    "enter(close > lowest(close, 9))\nallocate('inverse_volatility', 20)\nrebalance('monthly')",
    "target(sign(roc(close, 20)))\nrebalance('signal')",
    "enter(close > sma(close, 10))\ntrailing_stop(4 * stdev(returns(close), 20))",
    "enter(series('X') > sma(series('X'), 10))",
]
HARSH = Settings(allow_short=True, max_leverage=1.5)


def three():
    return {"A": walk(DAYS, 1, 0.02), "B": walk(DAYS, 2), "C": walk(DAYS[200:450], 3)}


@pytest.mark.parametrize("script", SCRIPTS)
def test_later_prices_do_not_change_earlier_results(script):
    cut = 400
    columns, other = three(), {"X": walk(DAYS, 4)}
    full = simulated(columns, script, HARSH, others=other)
    # Long before the cut nothing may know that C is about to end.
    changed = {t: s.where(s.index < DAYS[cut], s * 0.4 + 7) for t, s in columns.items()}
    other = {"X": other["X"].where(DAYS < DAYS[cut], 1.0)}
    again = simulated(changed, script, HARSH, others=other)
    rows = full.index < DAYS[cut]
    np.testing.assert_allclose(again.equity[: rows.sum()], full.equity[rows], rtol=1e-9)
    np.testing.assert_allclose(again.weights[: rows.sum()], full.weights[rows], atol=1e-9)


@pytest.mark.parametrize("script", SCRIPTS)
def test_the_books_balance(script):
    result = simulated(three(), script, HARSH, others={"X": walk(DAYS, 4)})
    earned = sum(t["pnl"] for t in result.trades)
    assert result.asset_pnl.sum() == pytest.approx(earned, abs=1)
    borrowed = result.equity[-1] - HARSH.capital - result.asset_pnl.sum()
    assert borrowed <= 0.01  # only interest is missing from the trades
    assert np.abs(result.weights).sum(axis=1).max() < 2.2


@pytest.mark.parametrize("script", [s for s in SCRIPTS if "stop" not in s and "hold(" not in s])
def test_quiet_days_worked_out_together_change_nothing(script):
    bills = pd.Series(4.0, pd.bdate_range("2019-12-01", periods=700))
    how = {"others": {"X": walk(DAYS, 4)}, "bills": bills}
    for settings in (Settings(deposit=100), HARSH, replace(FREE, fill="same")):
        fast = simulated(three(), script, settings, **how)
        # A stop that is never reached makes the simulator look at every day.
        slow = simulated(three(), script + "\ntake_profit(90)", settings, **how)
        np.testing.assert_allclose(fast.equity, slow.equity, rtol=1e-10)
        np.testing.assert_allclose(fast.weights, slow.weights, atol=1e-10)
        assert fast.trades == slow.trades


def test_long_only_never_borrows():
    for script in SCRIPTS:
        result = simulated(three(), script, Settings(), others={"X": walk(DAYS, 4)})
        assert (result.weights >= -1e-12).all()
        assert (result.weights.sum(axis=1) <= 1 + 1e-9).all()
        assert result.equity[-1] - 10000 == pytest.approx(result.asset_pnl.sum(), abs=0.01)


def test_a_late_asset_joins_and_an_ended_one_leaves():
    result = simulated(three(), "enter(close > 0)\nallocate('held')")
    held = result.weights[:, 2] > 0
    first, last = np.flatnonzero(held)[[0, -1]]
    assert result.index[first] == DAYS[201]
    assert DAYS[449] <= result.index[last] <= DAYS[449 + 9]
    (trade,) = [t for t in result.trades if t["ticker"] == "C"]
    assert trade["exit_reason"] == "data_ended"
    assert result.weights[-1, :2].sum() == pytest.approx(1)


def test_an_asset_is_only_traded_on_its_own_days():
    every = pd.date_range("2020-01-01", periods=200)
    stock = walk(pd.bdate_range("2020-01-01", "2020-07-18"), 1)
    result = simulated({"S": stock, "BTC": walk(every, 2)}, "target(0.5)\nrebalance('daily')")
    units = result.weights[:, 0] * result.equity / stock.reindex(result.index).ffill()
    weekend = result.index.dayofweek >= 5
    assert np.abs(np.diff(units)[weekend[1:]]).max() < 1e-9
    assert (result.weights.sum(axis=1) <= 1 + 1e-9).all()


def test_stops_and_the_wait_for_a_new_signal():
    prices = few([100, 100, 89, 89, 95, 50, 100, 100, 100])
    result = simulated({"A": prices}, "enter(close > 60)\nstop_loss(0.1)")
    # Out at 89. The rule still holds, so nothing reopens until it was false (50).
    assert [(t["entry_price"], t["exit_price"], t["exit_reason"]) for t in result.trades] == [
        (100, 89, "stop_loss"), (100, 100, None),
    ]
    assert result.trades[1]["entry"] == "2020-01-15"


def test_trailing_stop_and_take_profit():
    prices = few([100, 100, 150, 130, 130, 130])
    trail = simulated({"A": prices}, "enter(close > 60)\ntrailing_stop(0.1)").trades[0]
    assert (trail["exit_reason"], trail["exit_price"]) == ("trailing_stop", 130)
    gain = simulated({"A": prices}, "enter(close > 60)\ntake_profit(0.4)").trades[0]
    assert (gain["exit_reason"], gain["exit"]) == ("take_profit", "2020-01-09")


def test_a_stop_can_be_a_series_read_at_the_entry():
    prices = few([100, 100, 100, 94, 80, 80, 80])
    script = "enter(close > 60)\nstop_loss(where(close > 90, {}, 0.01))"
    near = simulated({"A": prices}, script.format(0.05)).trades[0]
    far = simulated({"A": prices}, script.format(0.1)).trades[0]
    assert (near["exit_price"], far["exit_price"]) == (80, 80)
    assert (near["exit"], far["exit"]) == ("2020-01-10", "2020-01-13")
    result = simulated(three(), "enter(close > 0)\nstop_loss(3 * stdev(returns(close), 20))")
    assert any(t["exit_reason"] == "stop_loss" for t in result.trades)


def test_shorts_gain_when_prices_fall_and_pay_to_borrow():
    prices = few([100, 100, 50, 50])
    short = replace(FREE, allow_short=True, borrow_rate=0)
    result = simulated({"A": prices}, "enter_short(close > 1)", short)
    np.testing.assert_allclose(result.equity, [10000, 10000, 15000, 15000])
    assert result.trades[0]["side"] == "short"
    paid = simulated({"A": prices}, "enter_short(close > 1)", replace(short, borrow_rate=0.365))
    assert paid.equity[2] == pytest.approx(15000 - 10000 * 0.365 / 365.25)
    off = simulated({"A": prices}, "enter_short(close > 1)\nenter(close > 1e9)", FREE)
    assert off.equity[-1] == 10000 and "ignored" in off.warnings[0]


def test_a_wipe_out_ends_the_test():
    prices = few([100, 100, 210, 100, 50])
    result = simulated({"A": prices}, "enter_short(close > 1)", replace(FREE, allow_short=True))
    assert result.bust and result.equity[-1] == 0 and len(result.trades) == 1


def test_cash_earns_the_bill_rate():
    bills = pd.Series(5.0, pd.bdate_range("2019-12-01", periods=700))
    result = simulated({"A": walk(DAYS, 1)}, "enter(close > 1e9)", bills=bills)
    risk_free = stats.RiskFree(bills)
    rate = risk_free.over(result.index[0], result.index[-1])["rate"]
    years = (result.index[-1] - result.index[0]).days / 365.25
    assert result.equity[-1] == pytest.approx(10000 * (1 + rate) ** years, rel=1e-4)


def test_a_pair_trade_holds_one_against_the_other():
    gap = np.sin(np.arange(600) / 20) * 0.1
    base = walk(DAYS, 1)
    columns = {"KO": base * np.exp(gap), "PEP": base}
    script = """
z = zscore(log(series("KO")) - log(series("PEP")), 120)
enter((z < -1 and is_asset("KO")) or (z > 1 and is_asset("PEP")))
enter_short((z > 1 and is_asset("KO")) or (z < -1 and is_asset("PEP")))
exit(abs(z) < 0.2)
exit_short(abs(z) < 0.2)
"""
    result = simulated(columns, script, replace(FREE, allow_short=True), others=columns)
    held = np.abs(result.weights).max(axis=1) > 0
    assert held.any() and result.equity[-1] > 11000
    assert (np.sign(result.weights[held, 0]) == -np.sign(result.weights[held, 1])).mean() > 0.95


def test_max_positions_prefers_the_highest_rank():
    result = simulated(
        {"A": few([10] * 5), "B": few([20] * 5), "C": few([30] * 5)},
        "enter(close > 1)\nmax_positions(2, close)",
    )
    np.testing.assert_allclose(result.weights[-1], [0, 0.5, 0.5])


def test_economic_data_is_delayed_until_it_was_published():
    months = pd.Series(range(12), pd.date_range("2020-01-01", periods=12, freq="MS"), dtype=float)
    assert backtest.released("FRED:CPIAUCSL", months).index[0] == pd.Timestamp("2020-03-16")
    assert backtest.released("SPY", months) is months
    daily = walk(DAYS, 1)
    assert backtest.released("FRED:DGS10", daily).index[0] == daily.index[0] + pd.Timedelta(days=1)


def test_a_monthly_signal_keeps_the_test_daily():
    months = pd.Series(range(30), pd.date_range("2019-06-01", periods=30, freq="MS"), dtype=float)
    result = simulated(
        {"A": walk(DAYS, 1)}, "enter(series('FRED:UNRATE') > sma(series('FRED:UNRATE'), 3))",
        others={"FRED:UNRATE": months},
    )
    assert len(result.index) > 500 and result.weights[-1, 0] == pytest.approx(1)


def test_sweep_walk_forward_and_stress():
    frame = pd.DataFrame(three())
    market = backtest.build_market(frame, list(frame), [], {})
    script = "enter(close > sma(close, param('Days', 20, 1, 300)))"
    args = (Settings(), DAYS[0].date(), DAYS[-1].date(), None)
    out = backtest_checks.sweep(market, script, {}, {"Days": [5, 10, 20, 40, 400]}, *args)
    json.dumps(out, allow_nan=False)
    assert [c["error"] is None for c in out["cells"]] == [True] * 4 + [False]
    assert out["start"] == DAYS[39].strftime("%Y-%m-%d")  # the longest warm-up, for all
    assert 0 <= out["overfit_share"] <= 1
    walk_forward = out["walk_forward"]
    assert len(walk_forward["folds"]) == 5
    assert len(walk_forward["values"]) == len(walk_forward["dates"]) == len(walk_forward["hold_values"])
    checks = backtest_checks.stress(frame, {}, list(frame), [], script, {}, *args)
    json.dumps(checks, allow_nan=False)
    assert [g["id"] for g in checks["groups"]] == ["costs", "delay", "period", "assets"]
    totals = [r["total_return"] for r in checks["groups"][0]["rows"]]
    assert totals[0] > checks["base"]["total_return"] > totals[1] > totals[2]


def test_overfitting_is_near_a_half_for_noise_and_low_for_merit():
    rng = np.random.default_rng(3)
    noise = np.mean([
        backtest_checks.overfit_share(rng.normal(0, 0.01, (20, 800))) for _ in range(20)
    ])
    assert 0.35 < noise < 0.65
    merit = rng.normal(0, 0.01, (20, 800))
    merit[4] += 0.003
    assert backtest_checks.overfit_share(merit) < 0.05


def test_resampling_is_centred_on_the_result():
    returns = np.random.default_rng(2).normal(0.0005, 0.01, 1000)
    out = backtest.resample(returns)
    assert out["total_return"]["5"] < np.prod(1 + returns) - 1 < out["total_return"]["95"]
    assert out == backtest.resample(returns)


def report(frame, script, settings=FREE, **kwargs):
    market = backtest.build_market(frame, list(frame), [], {})
    span = (frame.index[0].date(), frame.index[-1].date())
    prepared, _ = backtest.prepare(market, script, {}, *span)
    out = backtest.report(prepared, settings, None, None, span)
    json.dumps(out, allow_nan=False)
    return out


def test_a_single_asset_is_not_a_shared_series():
    frame = pd.DataFrame({"A": walk(DAYS, 1)})
    out = report(frame, "target(where(rank(close) == 1, 1, 0) * normalize(close))\nplot(close, 'P')")
    assert out["plots"][0]["lines"][0]["ticker"] == "A"
    every = {"X": walk(pd.date_range(DAYS[0], DAYS[-1]), 5)}
    script = "enter(correlation(close, series('X'), 20) > 0.2)"
    alone = simulated({"A": frame["A"]}, script, others=every)
    pair = simulated({"A": frame["A"], "B": walk(DAYS, 2)}, script, others=every)
    assert ((alone.weights[:, 0] > 0) == (pair.weights[:, 0] > 0)).all()


def test_the_cap_holds_when_a_position_cannot_trade():
    every = pd.date_range("2020-01-01", periods=400)
    stock = pd.bdate_range("2020-01-01", "2021-01-30")
    columns = {"S": walk(stock, 1, 0.03), "T": walk(stock, 2, 0.03), "BTC": walk(every, 3, 0.05),
               "ETH": walk(every, 4, 0.05)}
    for n in (2, 3, 5):
        result = simulated(columns, f"enter(top(roc(close, {n}), 2))\nallocate('held')")
        assert result.weights.sum(axis=1).max() <= 1 + 1e-9


def test_first_day_costs_count_when_filled_at_once():
    frame = pd.DataFrame({"A": pd.Series(100.0, DAYS)})
    out = report(frame, "target(1)", replace(FREE, fee=0.01, fill="same"))
    assert out["metrics"]["total_return"] == pytest.approx(1 / 1.01 - 1, abs=1e-6)
    assert out["comparisons"][0]["metrics"]["total_return"] == out["metrics"]["total_return"]


def test_deposits_are_not_a_return():
    frame = pd.DataFrame({"A": walk(DAYS, 1)})
    monthly = replace(FREE, deposit=500)
    without = report(frame, "target(1)")
    with_them = report(frame, "target(1)", monthly)
    # The deposit waits one day for its fill, so a little cash drags at each one.
    assert with_them["metrics"]["total_return"] == pytest.approx(
        without["metrics"]["total_return"], abs=0.02)
    account = with_them["account"]
    months = len(set(DAYS.to_period("M"))) - 1
    assert account["total_paid_in"] == 10000 + 500 * months == account["paid_in"][-1]
    assert without["account"] is None
    flat = report(pd.DataFrame({"A": pd.Series(100.0, DAYS)}), "target(1)", monthly)
    assert flat["account"]["final_value"] == flat["account"]["total_paid_in"]
    assert flat["account"]["money_weighted_return"] == pytest.approx(0, abs=1e-5)
    assert flat["metrics"]["total_return"] == 0
    rules = simulated({"A": frame["A"], "B": walk(DAYS, 2)}, SCRIPTS[0], monthly)
    earned = rules.equity[-1] - 10000 - rules.deposits.sum()
    assert rules.asset_pnl.sum() == pytest.approx(earned, abs=0.01)


def test_a_wipe_out_is_measured_until_it_happens():
    growth = pd.Series([100.0, 110] * 20 + [0.0] * 200, DAYS[:240])
    assert backtest.measure(growth, stats.RiskFree(None))["end"] == DAYS[40].strftime("%Y-%m-%d")


def test_falls_of_the_market():
    days = DAYS[:8]
    hold = pd.Series([100, 120, 90, 100, 130, 125, 65, 70.0], days)
    own = pd.Series([100, 110, 99, 99, 99, 99, 99, 99.0], days)
    first, second = backtest_insight.falls(hold, own)
    assert (first["hold"], first["strategy"], first["end"]) == (-0.5, 0, None)
    assert (second["hold"], second["strategy"]) == (-0.25, -0.1)
    assert second["end"] == days[4].strftime("%Y-%m-%d")
    assert backtest_insight.falls(pd.Series(range(1, 9), days), own) == []


def test_rolling_years():
    days = pd.bdate_range("2020-01-01", periods=600)
    line = pd.Series(1.1 ** ((days - days[0]).days / 365.25), days)
    out = backtest_insight.rolling_year(line, line * 0 + 1)
    assert out["ahead_share"] == 1 and out["dates"][-1] == days[-1].strftime("%Y-%m-%d")
    assert out["summary"]["strategy"]["median"] == pytest.approx(0.1, abs=0.002)
    assert backtest_insight.rolling_year(line[:200], line[:200]) is None


def test_timing_tells_foresight_from_chance():
    prices = pd.DataFrame({t: walk(DAYS, i) for i, t in enumerate("AB")}).to_numpy()
    moves = np.vstack([prices[1:] / prices[:-1] - 1, [0, 0]])
    foresight = (moves > 0) * 0.5
    assert backtest_insight.timing(foresight, prices)["better_share"] == 0
    rng = np.random.default_rng(0)
    shares = [
        backtest_insight.timing(np.repeat(rng.random((60, 2)) > 0.5, 10, axis=0) * 0.5, prices)[
            "better_share"] for _ in range(40)
    ]
    assert 0.35 < np.mean(shares) < 0.65
    assert backtest_insight.timing(np.full((600, 2), 0.5), prices) is None


# --- routes ----------------------------------------------------------------

BODY = {"tickers": ["A", "B"], "script": SCRIPTS[0], "start": "2020-06-01", "end": "2022-03-01",
        "benchmark": "SPY"}


@pytest.fixture
def client(use_prices, monkeypatch):
    store = {}
    monkeypatch.setattr(correlations_router, "cache_get", store.get)
    monkeypatch.setattr(correlations_router, "cache_set", lambda k, v, ttl: store.update({k: v}))
    days = DAYS.tz_localize("UTC")
    use_prices({t: walk(days, i) for i, t in enumerate(["A", "B", "SPY", "FRED:DTB3", "FRED:DGS10"])})
    client = TestClient(app)
    client.store = store
    return client


def post(client, path="", **changes):
    response = client.post(f"/backtest{path}", json={**BODY, **changes})
    assert response.status_code == 200, response.text
    json.dumps(response.json(), allow_nan=False)
    return response.json()


def test_run_route(client):
    out = post(client)
    assert out["reason"] is None and out["start"] == "2020-06-01" and not out["late_start"]
    size = len(out["dates"])
    assert size == len(out["equity"]) == len(out["gross"]) == len(out["weights"]["A"])
    assert [c["id"] for c in out["comparisons"]] == ["hold", "benchmark"]
    assert all(len(c["values"]) == size for c in out["comparisons"])
    assert out["split"]["date"] > out["start"] and out["resampled"] and out["calendar"]["monthly"]
    assert len(client.store) == 1
    post(client)
    assert len(client.store) == 1
    post(client, settings={"fee": 0.01})
    assert len(client.store) == 2


def test_run_route_explains_empty_results(client):
    assert post(client, tickers=["NOPE"])["reason"] == "no_assets"
    assert post(client, tickers=["FRED:DGS10"])["excluded"][0]["reason"] == "not_investable"
    assert post(client, script="enter(close > sma(close, 2000))")["reason"] == "warm_up"
    assert post(client, script="enter(close > series('GONE'))")["missing"] == ["GONE"]
    assert post(client, start="2030-01-01", end="2031-01-01")["reason"] == "no_prices"
    out = post(client, script="enter(clos > 1)")
    assert out["reason"] == "script" and out["error"]["line"] == 1
    assert post(client, script="enter(close > series('a/b'))")["reason"] == "script"
    late = post(client, start="2020-01-01")
    assert late["late_start"] and late["start"] > "2020-01-20"


def test_routes_refuse_bad_input(client):
    for changes in (
        {"tickers": []}, {"tickers": ["a/b"]}, {"end": "2019-01-01"}, {"benchmark": "?"},
        {"settings": {"fee": -1}}, {"settings": {"fill": "open"}}, {"extra": 1},
        {"script": "x" * 30000}, {"base": "usd"},
    ):
        assert client.post("/backtest", json={**BODY, **changes}).status_code == 422, changes


def test_check_route(client):
    ok = client.post("/backtest/check", json={"script": "enter(close > sma(close, param('N', 9)))"})
    assert ok.json()["ok"] and ok.json()["params"][0]["name"] == "N"
    bad = client.post("/backtest/check", json={"script": "enter(close >"}).json()
    assert not bad["ok"] and bad["error"]["line"] == 1


def test_sweep_and_stress_routes(client):
    script = "enter(close > sma(close, param('Days', 20, 5, 90)))"
    out = post(client, "/sweep", script=script, grid={"Days": [10, 20, 30, 40]})
    assert len(out["cells"]) == 4 and out["walk_forward"]
    assert post(client, "/sweep", script=script, grid={"Nope": [1]})["reason"] == "script"
    many = {"Days": list(range(5, 50)), "X": list(range(9))}
    assert client.post("/backtest/sweep", json={**BODY, "grid": many}).status_code == 422
    assert post(client, "/stress", script=script, rf="tbill")["groups"]


def test_a_sweep_loads_the_history_of_its_longest_window(client):
    script = "enter(close > sma(close, param('N', 20, 5, 200)))"
    out = post(client, "/sweep", script=script, start="2021-03-01", grid={"N": [10, 20, 200]})
    assert out["start"] == "2021-03-01"
    from services.backtest_run import widest
    assert widest(script, {}, {"N": [10, 200]}).lookback_days >= 300
