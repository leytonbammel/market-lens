import numpy as np
import pandas as pd
import pytest

from conftest import walk
from services import backtest_lang as lang
from services.backtest_lang import Context, ScriptError, bars_of, check, run

DAYS = pd.bdate_range("2020-01-01", periods=400)
FRAME = pd.DataFrame({"A": walk(DAYS, 1), "B": walk(DAYS, 2, 0.02), "C": walk(DAYS[120:], 3)})
OTHER = pd.DataFrame({"X": walk(DAYS, 9)})


def value(expression, frame=FRAME, other=OTHER, params=None):
    """The table of values an expression gives."""
    context = Context(frame.index, bars_of(frame), {"X": bars_of(other, shared=True)}, params or {})
    program = run(f"enter(close > 0)\nplot({expression}, 'x')", context)
    return program.plots[0][1].data


def error(script, **kwargs):
    with pytest.raises(ScriptError) as caught:
        check(script, **kwargs)
    return caught.value


EXPRESSIONS = [
    "sma(close, 20)", "ema(close, 20)", "wma(close, 20)", "median(close, 9)", "highest(close, 20)",
    "lowest(close, 20)", "sum(close, 5)", "count(close > 100, 9)", "lag(close, 3)",
    "change(close, 5)", "roc(close, 21)", "returns(close)", "stdev(close, 20)",
    "volatility(close, 20)", "drawdown(close)", "drawdown(close, 60)", "zscore(close, 20)",
    "correlation(returns(close), returns(series('X')), 30)",
    "beta(returns(close), returns(series('X')), 30)", "slope(close, 40)", "rsi(close, 14)",
    "macd(close, 12, 26)", "macd_signal(close, 12, 26, 9)", "percentile(close, 50)",
    "bollinger(close, 20, 2)", "crosses_above(close, sma(close, 20))",
    "crosses_below(close, sma(close, 20))", "bars_since(close > sma(close, 20))",
    "every(close > sma(close, 20), 3)", "any_in(close > sma(close, 20), 3)", "rank(close)",
    "top(close, 2)", "bottom(close, 2)", "average(close)", "normalize(close)", "month()",
    "weekday()", "day()", "year()", "abs(change(close, 1))", "min(close, 100)",
    "max(close, 100, series('X'))", "sqrt(close)", "log(close)", "exp(close / 100)",
    "sign(change(close, 1))", "clip(close, 90, 110)", "where(close > 100, close, 0)",
    "known(sma(close, 20))", "close if close > series('X') else -close",
    "close > 100 and not close > 110 or month() == 3", "100 < close < 110", "close % 7 // 2 ** 1",
]


def test_every_function_is_covered_by_the_look_ahead_test():
    interpreter = lang._Interpreter(Context(DAYS, bars_of(FRAME), {}))
    statements = {
        "enter", "exit", "enter_short", "exit_short", "target", "allocate", "max_positions",
        "rebalance", "stop_loss", "trailing_stop", "take_profit", "max_hold", "plot", "param",
        "range", "close", "volume", "is_asset",
    }
    text = " ".join(EXPRESSIONS)
    assert [n for n in interpreter.known_names - statements if f"{n}(" not in text] == []
    assert set(interpreter.functions) <= set(lang._SIGNATURES)


@pytest.mark.parametrize("expression", EXPRESSIONS)
def test_no_function_sees_later_bars(expression):
    cut = 300
    full = value(expression)
    changed, other = FRAME.copy(), OTHER.copy()
    changed.iloc[cut:] = changed.iloc[cut:] * 3 + 50
    other.iloc[cut:] = 1.0
    np.testing.assert_allclose(value(expression, changed, other)[:cut], full[:cut], rtol=1e-9)
    shorter = value(expression, FRAME.iloc[:cut], OTHER.iloc[:cut])
    np.testing.assert_allclose(shorter, full[:cut], rtol=1e-9)


@pytest.mark.parametrize("expression", EXPRESSIONS)
def test_lookback_is_enough_for_a_steady_value(expression):
    """Starting the data later by the stated lookback must give (nearly) the same values."""
    script = f"enter(close > 0)\nplot({expression}, 'x')"
    need = check(script).lookback_days
    if "drawdown(close)" in expression or "bars_since" in expression:
        return  # these depend on the whole history
    frame, other = FRAME[["A", "B"]], OTHER
    whole = value(expression, frame, other)[-1]
    since = DAYS[-1] - pd.Timedelta(days=need)
    part = value(expression, frame[frame.index >= since], other[other.index >= since])[-1]
    np.testing.assert_allclose(part, whole, rtol=2e-2, atol=0.12)


def test_values_match_pandas():
    a = FRAME["A"]
    for expression, wanted in {
        "sma(close, 20)": a.rolling(20).mean(),
        "stdev(close, 20)": a.rolling(20).std(),
        "highest(close, 9)": a.rolling(9).max(),
        "roc(close, 21)": a.pct_change(21),
        "ema(close, 10)": a.ewm(span=10, adjust=False, min_periods=10).mean(),
        "zscore(close, 20)": (a - a.rolling(20).mean()) / a.rolling(20).std(),
        "wma(close, 3)": (a.shift(2) + 2 * a.shift(1) + 3 * a) / 6,
        "drawdown(close, 30)": a / a.rolling(30).max() - 1,
    }.items():
        np.testing.assert_allclose(value(expression)[:, 0], wanted, rtol=1e-7, atol=1e-10)


def test_rsi_extremes():
    up = pd.DataFrame({"A": np.arange(1.0, 60)}, pd.bdate_range("2020-01-01", periods=59))
    flat = up * 0 + 5
    assert value("rsi(close, 14)", up, up)[-1, 0] == 100
    assert value("rsi(close, 14)", flat, flat)[-1, 0] == 50
    assert value("rsi(close, 14)", 100 - up, up)[-1, 0] == 0


def test_yearly_volatility_and_slope():
    days = pd.date_range("2020-01-01", periods=600)
    steady = pd.DataFrame({"A": np.exp(np.arange(600) / 365.25 * 0.3)}, days)
    np.testing.assert_allclose(value("slope(close, 90)", steady, steady)[-1, 0], 0.3, rtol=1e-6)
    noisy = pd.DataFrame({"A": walk(days, 1, 0.02)})
    got = value("volatility(close, 500)", noisy, noisy)[-1, 0]
    assert got == pytest.approx(0.02 * np.sqrt(365.25), rel=0.1)


def test_an_asset_counts_its_own_bars():
    """A stock's average must not count the weekends of a coin it is tested with."""
    every = pd.date_range("2020-01-01", periods=300)
    stock = walk(pd.bdate_range("2020-01-01", periods=200), 1)
    frame = pd.DataFrame({"S": stock.reindex(every), "BTC": walk(every, 2)})
    got = pd.Series(value("sma(close, 20)", frame, frame[["BTC"]])[:, 0], every)
    wanted = stock.rolling(20).mean().reindex(every).ffill()
    last = stock.index[-1]
    np.testing.assert_allclose(got[:last], wanted[:last])
    # It ended, so its last value is not carried on for ever.
    assert np.isnan(got.iloc[-1]) and not np.isnan(got[last + pd.Timedelta(days=5)])


def test_unknown_is_neither_yes_nor_no():
    assert np.isnan(value("close > sma(close, 20)")[5, 0])
    assert np.isnan(value("not close > sma(close, 20)")[5, 0])
    assert value("close > sma(close, 20) and close < 0")[5, 0] == 0
    assert value("close > sma(close, 20) or close > 0")[5, 0] == 1


def test_ranks():
    frame = pd.DataFrame([[3.0, 1, 2], [1, 1, np.nan]], DAYS[:2], list("ABC"))
    # C has no value of its own on the second day, but still its earlier one.
    np.testing.assert_allclose(value("rank(close)", frame, frame[["A"]]), [[1, 3, 2], [2, 3, 1]])
    np.testing.assert_allclose(value("top(close, 1)", frame, frame[["A"]]), [[1, 0, 0], [0, 0, 1]])
    np.testing.assert_allclose(value("bottom(close, 1)", frame, frame[["A"]])[0], [0, 1, 0])


def test_loops_params_and_scalar_choices():
    script = """
n = param("Days", 20, 5, 50)
score = 0
for k in range(1, 4):
    score += roc(close, k * n)
for k in [1, 2]:
    score = score + k
if n > 10:
    score = score - 3
else:
    pass
enter(score > 0)
"""
    program = check(script, {"Days": 30})
    assert program.params == [
        {"name": "Days", "default": 20, "min": 5, "max": 50, "step": None, "whole": True, "value": 30}
    ]
    assert program.lookback_days == 149
    assert "outside its range" in error(script, params={"Days": 60}).message
    assert "whole" in error(script, params={"Days": 20.5}).message


def test_needed_series_are_found():
    program = check('enter(series("FRED:UNRATE") < sma(series("FRED:UNRATE"), 12))')
    assert program.series == ["FRED:UNRATE"] and program.lookback_days > 365


@pytest.mark.parametrize("script", [
    "import os", "__import__('os')", "open('/etc/passwd')", "close.data", "(lambda: 1)()",
    "eval('1')", "x = [i for i in range(9)]", "enter.__globals__", "x = close[0]",
    "while True: pass", "f'{close}'", "x = {}", "print(close)", "x = 'a' * 9",
    "enter(*[close])", "enter(**{'a': 1})", "global x", "del close", "x: int = 1", "x = y = 1",
    "x = (n := 3)", "close = 1", "sma = 2", "enter = 1", "x = __builtins__", "x = b'1'",
    "x = 1j", "x = ...", "x = None", "async def f(): pass", "class A: pass",
    "with close: pass", "try:\n  pass\nexcept: pass", "assert close", "raise close",
    "for i in close: pass", "for i in range(10**9): pass", "for i in range(1e300): pass",
    "x = 9 ** 9 ** 9 ** 9", "x = 1e999", "x = " + "9" * 5000, "x = 1 / 0", "x = close | 1",
    "enter(close is 1)", "enter(close in [1])", "x = @", "x = (", "\x00", "x = -" * 3000 + "1",
    "x = " + "(" * 500 + "1" + ")" * 500, "x = " + "not " * 4000 + "True",
    "x = " + "1+" * 3000 + "1", "if 0: pass\n" + "elif 0: pass\n" * 1200, "sma.x(1)", "enter()(1)", "stop_loss('a')", "x = 1 if close else",
])
def test_hostile_or_unsupported_scripts_are_refused(script):
    assert error(script + "\nenter(close > 1)").message


def test_loops_cannot_multiply_the_work():
    nested = "".join(f"{' ' * i}for a{i} in range(100):\n" for i in range(4)) + "     x = close * 2\n"
    assert "steps" in error(nested + "enter(close > 1)").message


@pytest.mark.parametrize("script, words, line", [
    ("x = smaa(close, 3)", 'Did you mean "sma"', 1),
    ("a = 1\nenter(close)", "yes/no", 2),
    ("enter(close > sma(close, 2.5))", "whole number", 1),
    ("enter(close > sma(close, close))", "fixed number", 1),
    ("enter(close > sma(close))", "sma(x, n)", 1),
    ("enter(top(close))", "top(x, n)", 1),
    ("if close > 3:\n  enter(close > 1)", "if statement", 1),
    ("enter(close[1] > 2)", "lag(x, 1)", 1),
    ("enter(rank(series('X')) > 1)", "differs by asset", 1),
    ("stop_loss(10)\nenter(close > 1)", "0.1 is 10%", 1),
    ("x = close > 1", "needs enter", None),
    ("target(1)\nenter(close > 1)", "not both", None),
    ("exit(close > 1)\ntarget(1)", "not both", None),
    ("rebalance('hourly')\ntarget(1)", '"daily"', 1),
    ("target(1)\ntarget(1)", "only once", 2),
    ("close > 1\ntarget(1)", "no effect", 1),
    ("sma(close, 3)\ntarget(1)", "not used", 1),
    ("x = enter(close > 1)", "gives no value", 1),
    ("enter(close > 1\n", "cannot be read", 1),
    ("", "empty", None),
    ("x" * 30000, "longer", None),
])
def test_mistakes_are_explained_where_they_are(script, words, line):
    caught = error(script)
    assert words in caught.message and caught.line == line


def test_several_rules_of_a_kind_are_alternatives():
    context = Context(DAYS, bars_of(FRAME), {})
    program = run("enter(close > 1e9)\nenter(close > 0)", context)
    assert (program.enter.data[-1] == 1).all()


def test_is_asset_and_volume():
    context = Context(DAYS, bars_of(FRAME), {}, {}, ("A", "B", "C"), bars_of(FRAME * 10))
    program = run("target(where(is_asset('B'), 0.6, 0.2))\nplot(volume / close, 'V')", context)
    np.testing.assert_allclose(program.target.data[-1], [0.2, 0.6, 0.2])
    assert program.plots[0][1].data[-1, 0] == pytest.approx(10) and program.volume
    with pytest.raises(ScriptError, match="not one of the assets"):
        run("target(where(is_asset('Z'), 1, 0))", context)
    with pytest.raises(ScriptError, match="no traded volumes"):
        run("enter(volume > 1)", Context(DAYS, bars_of(FRAME), {}))
    assert check("enter(volume > sma(volume, 20) and is_asset('Z'))").volume


def test_a_script_can_define_functions():
    own = """
fast = 3
def gap(x, n=5):
    """ + "\"\"\"Distance from the average, in deviations.\"\"\"" + """
    middle = sma(x, n)
    if n > 100:
        return x
    return (x - middle) / stdev(x, n)
def both(x):
    fast = 9
    return gap(x) + gap(x, n=fast)
target(both(close) / 100 + fast)
"""
    plain = """
target(((close - sma(close, 5)) / stdev(close, 5) + (close - sma(close, 9)) / stdev(close, 9)) / 100 + 3)
"""
    context = lambda: Context(FRAME.index, bars_of(FRAME), {})  # noqa: E731
    a, b = run(own, context()), run(plain, context())
    np.testing.assert_allclose(a.target.data, b.target.data)
    assert a.lookback_days == b.lookback_days


@pytest.mark.parametrize("script, message", [
    ("def f(x):\n    return f(x)\ntarget(f(close))", "cannot call itself"),
    ("def f(x):\n    return g(x)\ndef g(x):\n    return f(x)\ntarget(f(close))", "cannot call itself"),
    ("def f(x):\n    y = x\ntarget(f(close))", "without a return"),
    ("def f(x):\n    return\ntarget(f(close))", "return value"),
    ("def f(x):\n    return x\ntarget(f())", "Write f(x)"),
    ("def f(x):\n    return x\ntarget(f(1, x=2))", "Write f(x)"),
    ("def f(x):\n    return x\ntarget(f('a'))", "Text can only"),
    ("def f(x, x):\n    return x\ntarget(f(1, 2))", "same name"),
    ("def f(*x):\n    return 1\ntarget(f(1))", "Write a function as"),
    ("def f(x: int):\n    return 1\ntarget(f(1))", "Write a function as"),
    ("@sma\ndef f(x):\n    return 1\ntarget(f(1))", "Write a function as"),
    ("def sma(x):\n    return 1\ntarget(1)", "already in use"),
    ("def f(close):\n    return 1\ntarget(1)", "already in use"),
    ("def f(x):\n    return 1\nf = 2\ntarget(1)", "one of your functions"),
    ("def f(x):\n    return 1\ntarget(f)", "is a function"),
    ("def f(x):\n    enter(x > 1)\n    return 1\ntarget(f(close))", "belongs in the main script"),
    ("def f(x):\n    def g(y):\n        return y\n    return g(x)\ntarget(f(1))", "top level"),
    ("def f(x):\n    y = 1\n    return y\nz = f(1)\ntarget(y)", "not known"),
    ("return 1", "return"),
    ("def f(x):\n    return x + 1\nf(1)\ntarget(1)", "not used"),
])
def test_mistakes_in_functions_are_explained(script, message):
    with pytest.raises(ScriptError) as caught:
        check(script)
    assert message in str(caught.value)


def test_functions_cannot_multiply_the_work():
    lines = ["def f0(x):\n    return x + 1"]
    lines += [f"def f{i}(x):\n    return f{i-1}(x) + f{i-1}(x)" for i in range(1, 25)]
    with pytest.raises(ScriptError):
        check("\n".join([*lines, "target(f24(1))"]))


@pytest.mark.parametrize("script", [
    "\n".join(f"def f{i}({', '.join(f'a{j}=-close' for j in range(15))}):\n    return 1"
              for i in range(20)) + "\ntarget(1)",
    f"target(max({', '.join(['-close'] * 60)}))",
    "for a in [" + ", ".join(["-close"] * 90) + "]:\n    for b in ["
    + ", ".join(["-close"] * 90) + "]:\n        c = a\ntarget(1)",
])
def test_the_number_of_kept_tables_is_limited(script):
    with pytest.raises(ScriptError, match="at most"):
        check(script)


@pytest.mark.parametrize("script, hint", [
    ("enter(open > close)", "closing prices"), ("enter(price > 1)", "is close"),
    ("enter(CLOSE > 1)", "lower case"), ("buy(close > 1)", "enter(condition)"),
    ("enter(close > 1)\nsell(close < 1)", "exit(condition)"),
    ("enter(SPY > 1)", 'series("SPY")'), ("enter(series(SPY) > 1)", 'series("SPY")'),
    ("enter((close > 1) & (close < 9))", "word and"), ("enter((close > 1) | (close < 9))", "word or"),
    ("enter(~(close > 1))", "word not"), ("enter(close > 1 && close < 9)", "word and"),
    ("enter(close > 1 || close < 9)", "word or"), ("enter(!(close > 1))", "word not"),
    ("enter(close <> 5)", "!="), ("enter(close => 5)", ">="),
    ("enter(close > 1)\nstop_loss(10%)", "0.1"), ("enter(close = 5)", "To compare"),
    ("enter(close.rolling(20).mean() > 1)", "dot"), ("enter(close > sma(20, close))", "sma(x, n)"),
    ("target(1)\nrebalance(monthly)", '"monthly"'), ("target(50)", "0.5 is 50%"),
    ("enter(atr(14) > 1)", "stdev"), ("enter(crossover(close, 5))", "crosses_above"),
    ("enter(macd_hist(close) > 0)", "macd(close) - macd_signal(close)"),
    ("enter(adx(14) > 25)", "not stored"), ("enter(close > 1)\nexit(bars_held > 5)", "max_hold(n)"),
    ("enter(month > 10)", "write month()."), ("enter(close > sma)", "write sma"),
    ("enter(close > weekly(sma(close, 10)))", "daily bars"), ("enter(close > 1, size=0.5)", "allocate()"),
    ("enter(signal(close, 9) > 1)", "macd_signal(close)"),
    ("enter(close > 1 and cooldown(5))", "not any_in(condition, n)"),
    ("if close > 5:\n    enter(True)", "enter(condition)"),
])
def test_common_mistakes_get_a_hint(script, hint):
    with pytest.raises(ScriptError) as caught:
        check(script)
    assert hint in str(caught.value)


def test_formulas_in_hints_run():
    for formula in ("macd(close) - macd_signal(close)", "bollinger(close, 20, -2)",
                    "(close - lowest(close, 14)) / (highest(close, 14) - lowest(close, 14))"):
        assert any(formula in hint for hint in lang._HINTS.values()), formula
        check(f"enter({formula} > 0)")


def test_hints_never_name_something_unknown():
    for hint in lang._HINTS.values():
        for name in __import__("re").findall(r"([a-z_]+)\(", hint):
            assert name in lang._SIGNATURES or name in lang._WINDOWED, name
    assert not set(lang._HINTS) & set(lang._SIGNATURES)
