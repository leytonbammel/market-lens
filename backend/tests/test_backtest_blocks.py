import json
from pathlib import Path

import pytest

from services.backtest_blocks import to_blocks
from services.backtest_lang import ScriptError

# What the blocks of the page's templates compile to.
COMPILED = json.loads((Path(__file__).parent / "block_scripts.json").read_text())


@pytest.mark.parametrize("item", COMPILED, ids=lambda item: item["name"])
def test_every_compiled_template_becomes_blocks_again(item):
    out = to_blocks(item["script"])
    assert out["blocks"] and out["reason"] is None and not out["plots"]


def test_a_script_in_other_words_has_the_same_mark():
    words = """
days = param("Days", 50, 10, 200)
mean = sma(x=close, n=days)
trend = close > mean
enter(trend and (rsi(close, 14) < 60 / 2))
allocate("slots")
rebalance("signal")
plot(mean, "Mean")
"""
    plain = "enter(close > sma(close, 50) and rsi(close, 14) < 30)"
    a, b = to_blocks(words), to_blocks(plain)
    assert a["mark"] == b["mark"] and a["plots"] and not b["plots"]
    assert to_blocks(words, {"Days": 60})["mark"] != a["mark"]
    condition = a["blocks"]["enter"]["items"][0]
    assert condition["left"] == {"kind": "price", "ticker": None}
    assert condition["right"] == {"kind": "sma", "n": 50, "ticker": None}


@pytest.mark.parametrize("change", [
    "enter(close > sma(close, 51))\nstop_loss(0.1)", "enter(close >= sma(close, 50))\nstop_loss(0.1)",
    "enter(close > ema(close, 50))\nstop_loss(0.1)", "enter(close > sma(close, 50))\nstop_loss(0.2)",
    "enter(close > sma(close, 50))\ntrailing_stop(0.1)", "enter(not close > sma(close, 50))\nstop_loss(0.1)",
    "enter(sma(close, 50) > close)\nstop_loss(0.1)", "enter(close > sma(series(\"SPY\"), 50))\nstop_loss(0.1)",
    "enter(close > sma(close, 50))\nstop_loss(0.1)\nrebalance(\"weekly\")",
])
def test_another_strategy_has_another_mark(change):
    assert to_blocks(change)["mark"] != to_blocks("enter(close > sma(close, 50))\nstop_loss(0.1)")["mark"]


@pytest.mark.parametrize("a, b", [
    ('s = series("SPY")\nenter(close > 0)', "enter(close > 0)"),
    ('enter(close > 0)\nplot(sma(close, 900), "Mean")', "enter(close > 0)"),
    ("enter(close > min(a=1, b=2))", "enter(close > min(a=100, b=200))"),
    ("enter(close > 10000000001 - 10000000000)", "enter(close > 0)"),
])
def test_small_print_counts_too(a, b):
    a, b = to_blocks(a)["mark"], to_blocks(b)["mark"]
    assert a is None or a != b


@pytest.mark.parametrize("script", [
    "enter(close < 1.7976931348623157e308)", "enter(close < 1e308 * 10)",
    "x = close\n" + ("x = " + "-" * 50 + "x\n") * 25 + "enter(x > 0)",
])
def test_odd_scripts_get_an_answer(script):
    try:
        to_blocks(script)
    except ScriptError:
        pass


def test_multiples_and_recent_conditions_become_blocks():
    out = to_blocks("enter(volume > 1.5 * sma(volume, 20) and any_in(rsi(close, 2) < 10, 5))\nexit(every(close < 9, 3))")
    above, recent = out["blocks"]["enter"]["items"]
    assert above["times"] == 1.5 and above["right"] == {"kind": "volume_sma", "n": 20}
    assert recent["days"] == 5 and recent["within"] is True and "times" not in recent
    (held,) = out["blocks"]["exit"]["items"]
    assert held["days"] == 3 and "within" not in held


@pytest.mark.parametrize("a, b", [
    ("enter(close > 1.1 * ema(close, 9))", "enter(ema(close, 9) * 1.1 < close)"),
    ("enter(rsi(close, 14) < 30)", "enter(30 > rsi(close, 14))"),
])
def test_the_order_of_writing_does_not_matter(a, b):
    assert to_blocks(a)["blocks"] and to_blocks(a) == to_blocks(b)


@pytest.mark.parametrize("other", [
    "enter(close > 1.2 * ema(close, 9))", "enter(close > ema(close, 9))", "enter(close < 1.1 * ema(close, 9))",
    "enter(1.1 * close > ema(close, 9))", "enter(any_in(close > 1.1 * ema(close, 9), 3))",
    "enter(every(close > 1.1 * ema(close, 9), 3))",
])
def test_a_multiple_or_a_recent_condition_changes_the_mark(other):
    assert to_blocks(other)["mark"] != to_blocks("enter(close > 1.1 * ema(close, 9))")["mark"]


def test_sides_with_other_data_are_not_turned_round():
    a, b = (to_blocks(f"enter(every({rule}, 3))")["mark"] for rule in ("1.1 * close > volume", "volume < 1.1 * close"))
    assert a != b


def test_several_rules_are_any_of_them():
    twice = to_blocks("enter(close > 5)\nenter(volume > 9)")
    assert twice["blocks"]["enter"]["join"] == "any"
    assert twice["mark"] == to_blocks("enter(close > 5 or volume > 9)")["mark"]


@pytest.mark.parametrize("script, reason", [
    ("enter(close > highest(close, 20))", "lag(highest(x, n), 1)"),
    ("enter(sma(returns(close), 5) > 0)", "prices only"),
    ("enter(close > 1 if month() > 6 else close > 2)", "no match"),
    ("def f(x):\n    return x\nenter(f(close) > 1)", "line 1"),
    ("enter(close > -1.2 * sma(close, 5))", "above 0"), ("enter(close * 1.2 > 1.1 * sma(close, 5))", "no match"),
    ("enter(close > 1.2 * month())", "no match"), ("enter(every(any_in(close > 5, 3), 2))", "no match"),
    ("target(where(close > 1, 0.5, 0))", "this target()"),
    ("enter_short(close < 1)", "need an enter()"),
    ("x = close\n" + "x = x + x\n" * 30 + "enter(x > 1)", "too long"),
])
def test_what_blocks_cannot_say_is_refused_with_a_reason(script, reason):
    out = to_blocks(script)
    assert out["blocks"] is None and reason in out["reason"]


def test_a_script_with_a_mistake_is_an_error():
    with pytest.raises(ScriptError):
        to_blocks("enter(close >")
