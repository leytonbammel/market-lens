import numpy as np
import pandas as pd
import pytest

from services import backtest, backtest_rules
from services.backtest import Settings

DAYS = pd.bdate_range("2015-01-01", periods=600)


def run(script, params=None, frame=None, settings=Settings()):
    if frame is None:
        steps = np.random.default_rng(3).normal(0.0004, 0.01, (len(DAYS), 2))
        frame = pd.DataFrame(100 * np.exp(steps.cumsum(axis=0)), DAYS, ["A", "B"])
    market = backtest.build_market(frame, list(frame), [], {})
    span = frame.index[0].date(), frame.index[-1].date()
    prepared, reason = backtest.prepare(market, script, params or {}, *span)
    assert reason is None
    out = backtest.report(prepared, settings, None, None, span)
    rules = backtest_rules.activity(prepared, script, params or {})
    return rules, backtest_rules.explain(prepared, rules, len(out["trades"]), out["kept_out"], settings.allow_short), out, frame


def test_how_often_rules_and_their_conditions_were_true():
    script = """
days = param("Days", 20)
up = close > sma(close, days)
enter(up and roc(close, 5) * 100 > 1)
exit(close < 90)
"""
    rules, warnings, out, frame = run(script, {"Days": 30})
    seen = frame.loc[out["start"]:]
    up = (frame > frame.rolling(30).mean()).loc[out["start"]:]
    fast = (frame.pct_change(5) > 0.01).loc[out["start"]:]
    assert [r["rule"] for r in rules] == ["enter", "exit"]
    assert rules[0]["share"] == pytest.approx((up & fast).to_numpy().mean(), abs=1e-4)
    assert rules[0]["join"] == "and"
    assert rules[0]["parts"][0] == {
        "text": "close > sma(close, 30)", "share": pytest.approx(up.to_numpy().mean(), abs=1e-4),
    }
    assert rules[0]["parts"][1]["share"] == pytest.approx(fast.to_numpy().mean(), abs=1e-4)
    assert rules[1]["share"] == pytest.approx((seen < 90).to_numpy().mean(), abs=1e-4)
    assert warnings == []


def test_an_entry_that_never_happens_is_explained():
    _, warnings, out, _ = run("enter(close > sma(close, 20) and close < 0)")
    assert out["trades"] == []
    assert "never true" in warnings[0] and "close < 0: 0%" in warnings[0]
    _, warnings, _, _ = run("enter(close < 0)")
    assert len(warnings) == 1 and "How often" not in warnings[0]


def test_an_exit_that_always_comes_first_is_explained():
    _, warnings, out, _ = run("enter(close > sma(close, 20))\nexit(close > 0)")
    assert out["trades"] == [] and "exit comes first" in warnings[0]


def test_an_exit_that_always_comes_first_is_explained_for_shorts():
    _, warnings, out, _ = run("enter_short(close > 0)\nexit_short(close > 0)", settings=Settings(allow_short=True))
    assert out["trades"] == [] and "exit comes first" in warnings[0]
    both = "enter(close > 0)\nexit(close > 0)\nenter_short(close < 0)\nexit_short(close > 0)"
    assert "exit comes first" in run(both, settings=Settings(allow_short=True))[1][0]


def test_shorts_that_are_off_do_not_hide_the_reason():
    _, warnings, _, _ = run("enter(close < 0)\nexit(close > 0)\nenter_short(close > 0)\nexit_short(close > 0)")
    assert "never true" in warnings[0]


def test_a_rule_that_was_true_once_is_not_called_never_true():
    days = pd.bdate_range("1995-01-02", periods=7000)
    values = np.full((len(days), 4), 100.0)
    values[-1, 0] = 200.0
    rules, warnings, out, _ = run("enter(close > 150)", frame=pd.DataFrame(values, days, list("ABCD")))
    assert out["trades"] == [] and 0 < rules[0]["share"] < 0.00005
    assert warnings == []


def test_waiting_is_not_counted_while_the_position_limit_is_reached():
    values = np.full((len(DAYS), 2), 100.0)
    values[10:, 0] = 80.0
    script = "enter(close > 0)\nstop_loss(0.05)\nmax_positions(1, 0 - close)"
    frame = pd.DataFrame(values, DAYS, ["A", "B"])
    _, warnings, out, _ = run(script.replace("0 - close", "is_asset(\"A\") * 1"), frame=frame)
    assert {t["ticker"] for t in out["trades"]} == {"A", "B"}
    assert out["kept_out"] <= 2 and warnings == []


def test_waiting_after_a_holding_limit_is_explained():
    _, warnings, out, _ = run("enter(close > 0)\nmax_hold(5)")
    assert len(out["trades"]) == 2 and out["kept_out"] > 1000
    assert "waited 99% of the time" in warnings[0]
    _, warnings, out, _ = run("enter(crosses_above(close, sma(close, 10)))\nexit(close < 0)\nmax_hold(5)")
    assert len(out["trades"]) > 10 and warnings == []


def test_scripts_that_cannot_be_taken_apart_still_have_a_share():
    rules, _, _, _ = run("def f(x):\n    return x > 1\nenter(f(close) and close > 2)")
    assert rules == [{"rule": "enter", "share": 1.0, "join": None, "parts": []}]
    assert run("target(1)")[0] == []


@pytest.mark.parametrize("rule", [
    "(close + 1) * 2 > 5", "close - (2 - volume_free) > 1", "-(close + 1) < 1 / 3", "not (close > 5 or close < 3)",
])
def test_the_text_of_a_condition_means_the_same(rule):
    from services.backtest_blocks import to_blocks, _Form, _text
    from services.backtest_lang import parse

    rule = rule.replace("volume_free", "sma(close, 3)")
    form = _Form({}).run(parse(f"enter({rule})"))
    again = f"enter({_text(form['enter'][0])})"
    assert to_blocks(again)["mark"] == to_blocks(f"enter({rule})")["mark"]


def test_exits_are_grouped_by_reason_with_what_came_after():
    script = "enter(close > sma(close, 10))\nexit(close < sma(close, 10))\nstop_loss(0.02)"
    _, _, out, frame = run(script)
    closed = [t for t in out["trades"] if t["exit"]]
    assert sum(e["count"] for e in out["exits"]) == len(closed) == out["trade_summary"]["closed"]
    assert {e["reason"] for e in out["exits"]} == {"rule", "stop_loss"}
    assert sum(e["pnl"] for e in out["exits"]) == pytest.approx(sum(t["pnl"] for t in closed), abs=0.05)
    test = frame.loc[out["start"]:]
    for row in out["exits"]:
        own = [t for t in closed if t["exit_reason"] == row["reason"]]
        moves, usual = [], []
        for t in own:
            line = test[t["ticker"]]
            at = line.index.get_loc(t["exit"])
            if at + 20 < len(line):
                moves.append(line.iloc[at + 20] / line.iloc[at] - 1)
                usual.append(np.mean([line.iloc[k + 20] / line.iloc[k] - 1 for k in range(len(line) - 20)]))
        assert row["after_count"] == len(moves)
        assert row["after"] == pytest.approx(np.mean(moves), abs=1e-6)
        assert row["usual"] == pytest.approx(np.mean(usual), abs=1e-6)
        assert row["win_rate"] == pytest.approx(np.mean([t["pnl"] > 0 for t in own]), abs=1e-4)


def test_what_came_after_a_short_is_seen_from_its_side():
    values = np.full((len(DAYS), 1), 100.0) * 1.001 ** np.arange(len(DAYS))[:, None]
    frame = pd.DataFrame(values, DAYS, ["A"])
    cond = "weekday() == 0"
    _, _, out, _ = run(f"enter_short({cond})\nexit_short(weekday() == 2)", frame=frame,
                       settings=Settings(allow_short=True))
    (row,) = out["exits"]
    assert row["after"] == pytest.approx(-(1.001**20 - 1), abs=1e-6) == row["usual"]
    assert run("target(1)")[2]["exits"] == []
    assert run("enter(close > 0)\nexit(close < 0)")[2]["exits"] == []


def test_exits_look_no_further_than_a_wipe_out():
    values = np.full((len(DAYS), 2), 100.0)
    values[300:, 1] = 500.0  # wipes out the short in B
    values[290:300, 0] = 101.0
    script = """
enter(is_asset("A") and rsi(close, 2) > 200)
enter_short(is_asset("B") or weekday() == 0)
exit_short(is_asset("A") and weekday() == 2)
"""
    frame = pd.DataFrame(values, DAYS, ["A", "B"])
    out = run(script, frame=frame, settings=Settings(allow_short=True))[2]
    assert out["bust"]
    (row,) = [e for e in out["exits"] if e["reason"] == "rule"]
    end = DAYS.get_loc(pd.Timestamp("2015-01-01") + pd.offsets.BDay(300))
    late = [t for t in out["trades"] if t["exit"] and DAYS.get_loc(t["exit"]) + 20 > end]
    assert late and row["after_count"] <= row["count"] - len([t for t in late if t["ticker"] == "A"])
