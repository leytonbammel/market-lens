"""The strategy language of the backtests (reference: docs/BACKTESTING.md).

A script is untrusted text: strategies are shared as files and links. It is parsed with `ast`, and
only the nodes and functions named here are evaluated; nothing is ever compiled or executed.

Every series function sees the current and earlier bars only, so a script cannot look ahead.
Yes/no series hold 1, 0 or NaN (unknown, as in a warm-up); a rule that is unknown does not act.
"""
import ast
import difflib
import math
import re
import time
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any

import numpy as np
import pandas as pd

MAX_SCRIPT_CHARS = 20_000
MAX_NODES = 4_000
MAX_DEPTH = 60
MAX_STEPS = 5_000
MAX_WINDOW = 2_000
MAX_LOOP = 100
MAX_NAMES = 150  # each may hold a full table of values
MAX_ARGUMENTS = 20
MAX_TARGET = 5  # the highest exposure a test allows
MAX_PARAMS = 20
MAX_SERIES = 10
MAX_PLOTS = 6
MAX_SECONDS = 20.0
MAX_LOOKBACK_DAYS = 7_300
SLOW_SERIES_DAYS = 500
STALE_DAYS = 10  # a series without a value for longer than this (and 3 usual gaps) has ended

REBALANCE = ("signal", "daily", "weekly", "monthly", "quarterly", "yearly")
ALLOCATE = ("slots", "held", "inverse_volatility")


class ScriptError(ValueError):
    """A mistake in a script, worded for its author."""

    def __init__(self, message: str, line: int | None = None, column: int | None = None):
        super().__init__(message)
        self.message, self.line, self.column = message, line, column

    def as_dict(self) -> dict[str, Any]:
        return {"message": self.message, "line": self.line, "column": self.column}


# --- values ----------------------------------------------------------------


class Bars:
    """When each column has a value of its own, and which row holds the latest one."""

    def __init__(self, mask: np.ndarray, days: np.ndarray):
        self.mask, self.days = mask, days  # rows x columns; day number of each row
        rows = np.arange(len(mask))[:, None]
        latest = np.maximum.accumulate(np.where(mask, rows, -1), axis=0)
        for j in range(mask.shape[1]):
            own = np.flatnonzero(mask[:, j])
            if len(own):
                gap = float(np.median(np.diff(days[own]))) if len(own) > 1 else 0.0
                over = days > days[own[-1]] + max(STALE_DAYS, 3 * gap)
                latest[over, j] = -1
        self.latest = latest
        self.dense = bool(mask.all())

    def spread(self, values: np.ndarray) -> np.ndarray:
        """Values at the bars, held until the next one."""
        if self.dense:
            return values
        held = np.take_along_axis(values, np.maximum(self.latest, 0), axis=0)
        return np.where(self.latest < 0, np.nan, held)


@dataclass
class Val:
    data: np.ndarray  # rows x assets, or rows x 1 for a series shared by all assets
    bars: Bars
    yes_no: bool = False
    need: float = 0.0  # days of history before the first value
    shared: bool = False  # one column for all assets; a single asset also has one column


Value = Val | float | bool


def bars_of(prices: pd.DataFrame, shared: bool = False) -> Val:
    """A frame of prices (NaN where there is none) as a value."""
    raw = prices.to_numpy(dtype=float)
    days = prices.index.to_numpy().astype("datetime64[D]").astype(float)
    bars = Bars(~np.isnan(raw), days)
    return Val(bars.spread(raw), bars, shared=shared)


@dataclass
class Context:
    index: pd.DatetimeIndex
    close: Val
    series: Mapping[str, Val]
    params: Mapping[str, float] = field(default_factory=dict)
    tickers: tuple[str, ...] = ()  # the columns of `close`
    volume: Val | None = None
    check_only: bool = False  # any series exists, to check a script without data


@dataclass
class Program:
    """What a script asks for."""

    enter: Val | None = None
    exit: Val | None = None
    enter_short: Val | None = None
    exit_short: Val | None = None
    target: Val | None = None
    allocate: str = "slots"
    allocate_window: int = 60
    max_positions: int | None = None
    order_by: Val | None = None
    rebalance: str | None = None
    drift: float = 0.0  # rebalance only if a weight is off by this much
    stop_loss: float | Val = 0.0  # a series is read on the day of the entry
    trailing_stop: float | Val = 0.0
    take_profit: float | Val = 0.0
    max_hold: int = 0
    plots: list[tuple[str, Val]] = field(default_factory=list)
    params: list[dict[str, Any]] = field(default_factory=list)
    series: list[str] = field(default_factory=list)
    volume: bool = False  # whether traded volumes are read
    lookback_days: int = 0
    warnings: list[str] = field(default_factory=list)


# --- series functions: each takes one column of bars, oldest first ---------


def _roll(x: np.ndarray, n: int):
    return pd.Series(x).rolling(n, min_periods=n)


def _shift(x: np.ndarray, n: int) -> np.ndarray:
    out = np.full(len(x), np.nan)
    if n < len(x):
        out[n:] = x[: len(x) - n]
    return out


def _ema(x: np.ndarray, n: float, alpha: float | None = None) -> np.ndarray:
    s = pd.Series(x)
    how = {"alpha": alpha} if alpha else {"span": n}
    return s.ewm(adjust=False, min_periods=int(n), **how).mean().where(s.notna()).to_numpy()


def _wma(x: np.ndarray, n: int) -> np.ndarray:
    out = np.full(len(x), np.nan)
    if len(x) >= n:
        weights = np.arange(1, n + 1) / (n * (n + 1) / 2)
        out[n - 1 :] = np.lib.stride_tricks.sliding_window_view(x, n) @ weights
    return out


def _ratio(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    with np.errstate(all="ignore"):
        out = a / b
    return np.where(np.isfinite(out), out, np.nan)


def _roc(x: np.ndarray, n: int) -> np.ndarray:
    before = _shift(x, n)
    return np.where(before > 0, _ratio(x, before) - 1, np.nan)


def _logs(x: np.ndarray) -> np.ndarray:
    with np.errstate(all="ignore"):
        return np.where(x > 0, np.log(np.where(x > 0, x, 1.0)), np.nan)


def _stdev(x: np.ndarray, n: int) -> np.ndarray:
    # A constant window leaves rounding noise, which would make a z-score of it huge.
    std = _roll(x, n).std().to_numpy()
    flat = _roll(x, n).max().to_numpy() == _roll(x, n).min().to_numpy()
    return np.where(flat, 0.0, std)


def _volatility(x: np.ndarray, n: int, days: np.ndarray) -> np.ndarray:
    logs = _logs(x)
    span = days - _shift(days, n)
    return _stdev(logs - _shift(logs, 1), n) * np.sqrt(_ratio(np.full(len(x), 365.25 * n), span))


def _slope(x: np.ndarray, n: int, days: np.ndarray) -> np.ndarray:
    t = pd.Series((days - days[0]) / 365.25)
    logs = pd.Series(_logs(x))
    cov = logs.rolling(n, min_periods=n).cov(t).to_numpy()
    return _ratio(cov, t.rolling(n, min_periods=n).var().to_numpy())


def _drawdown(x: np.ndarray, n: int | None) -> np.ndarray:
    peak = pd.Series(x).cummax().to_numpy() if n is None else _roll(x, n).max().to_numpy()
    return _ratio(x, peak) - 1


def _rsi(x: np.ndarray, n: int) -> np.ndarray:
    move = x - _shift(x, 1)
    up = _ema(np.where(np.isnan(move), np.nan, np.maximum(move, 0)), n, 1 / n)
    down = _ema(np.where(np.isnan(move), np.nan, np.maximum(-move, 0)), n, 1 / n)
    total = up + down
    return np.where(total > 0, 100 * _ratio(up, total), np.where(np.isnan(total), np.nan, 50.0))


def _correlation(x: np.ndarray, y: np.ndarray, n: int) -> np.ndarray:
    corr = pd.Series(x).rolling(n, min_periods=n).corr(pd.Series(y)).to_numpy()
    flat = (_stdev(x, n) == 0) | (_stdev(y, n) == 0)
    return np.where(flat | ~np.isfinite(corr), np.nan, np.clip(corr, -1, 1))


def _beta(x: np.ndarray, y: np.ndarray, n: int) -> np.ndarray:
    cov = pd.Series(x).rolling(n, min_periods=n).cov(pd.Series(y)).to_numpy()
    return _ratio(cov, _stdev(y, n) ** 2)


def _bars_since(x: np.ndarray) -> np.ndarray:
    rows = np.arange(len(x))
    last = np.maximum.accumulate(np.where(x == 1, rows, -1))
    return np.where(last < 0, np.nan, rows - last)


def _crosses(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    gap = a - b
    before = _shift(gap, 1)
    return np.where(np.isnan(gap) | np.isnan(before), np.nan, (gap > 0) & (before <= 0))


def _zscore(x: np.ndarray, n: int) -> np.ndarray:
    return _ratio(x - _roll(x, n).mean().to_numpy(), _stdev(x, n))


# name: (series arguments, function(columns..., n), extra bars before the first value)
_WINDOWED: dict[str, tuple[int, Callable[..., np.ndarray], Callable[[int], int]]] = {
    "sma": (1, lambda x, n: _roll(x, n).mean().to_numpy(), lambda n: n),
    "ema": (1, lambda x, n: _ema(x, n), lambda n: 4 * n),
    "wma": (1, _wma, lambda n: n),
    "median": (1, lambda x, n: _roll(x, n).median().to_numpy(), lambda n: n),
    "highest": (1, lambda x, n: _roll(x, n).max().to_numpy(), lambda n: n),
    "lowest": (1, lambda x, n: _roll(x, n).min().to_numpy(), lambda n: n),
    "sum": (1, lambda x, n: _roll(x, n).sum().to_numpy(), lambda n: n),
    "lag": (1, _shift, lambda n: n),
    "change": (1, lambda x, n: x - _shift(x, n), lambda n: n),
    "roc": (1, _roc, lambda n: n),
    "stdev": (1, _stdev, lambda n: n),
    "zscore": (1, _zscore, lambda n: n),
    "percentile": (1, lambda x, n: _roll(x, n).rank(pct=True).to_numpy(), lambda n: n),
    "rsi": (1, _rsi, lambda n: 5 * n),
    "correlation": (2, _correlation, lambda n: n),
    "beta": (2, _beta, lambda n: n),
}
_MIN_WINDOW = {"stdev": 2, "zscore": 2, "correlation": 3, "beta": 3, "volatility": 2, "slope": 3}
_BINARY: dict[type, Callable] = {
    ast.Add: np.add, ast.Sub: np.subtract, ast.Mult: np.multiply, ast.Div: np.divide,
    ast.Pow: np.power, ast.Mod: np.mod, ast.FloorDiv: np.floor_divide,
}
_COMPARE: dict[type, Callable] = {
    ast.Gt: np.greater, ast.GtE: np.greater_equal, ast.Lt: np.less, ast.LtE: np.less_equal,
    ast.Eq: np.equal, ast.NotEq: np.not_equal,
}
_MATHS: dict[str, Callable] = {
    "abs": np.abs, "sqrt": np.sqrt, "log": np.log, "exp": np.exp, "sign": np.sign,
}
_CALENDAR = {"month": "month", "weekday": "dayofweek", "day": "day", "year": "year"}


def _is_shared_daily(ticker: str) -> bool:
    """Whether a year of the series is about 250 values; other FRED series may be monthly."""
    return not ticker.startswith("FRED:") or ticker in {
        "FRED:DGS10", "FRED:DGS2", "FRED:T10Y2Y", "FRED:BAMLH0A0HYM2", "FRED:DTB3", "FRED:DFF",
        "FRED:DEXUSEU", "FRED:DCOILWTICO", "FRED:VIXCLS", "FRED:T10Y3M",
    }


# --- the interpreter -------------------------------------------------------


class _Return(Exception):
    """Carries the value of a script's own function out of its body."""

    def __init__(self, value: Any):
        self.value = value


class _Interpreter:
    def __init__(self, context: Context):
        self.context = context
        self.names: dict[str, Any] = {}
        self.main = self.names  # `names` is another dict while a script's own function runs
        self.own: dict[str, ast.FunctionDef] = {}
        self.defaults: dict[str, list[Any]] = {}
        self.calls: list[str] = []
        self.held = 0  # tables kept outside `names`: defaults, loop items, waiting functions
        self.program = Program()
        self.steps = 0
        self.depth = 0
        self.deadline = time.monotonic() + MAX_SECONDS
        self.bar_days: dict[int, float] = {id(context.close.bars): 1.5}
        self.node: ast.AST | None = None
        self.used: set[str] = set()  # statements that may appear once
        self.checked: dict[str, Bars] = {}
        self.kept: list[Bars] = []  # bar_days is keyed by id, so its keys must stay alive
        self.functions: dict[str, Callable[..., Any]] = {
            name[4:]: getattr(self, name) for name in dir(self) if name.startswith("_fn_")
        }
        self.known_names = {*self.functions, *_WINDOWED, *_MATHS, *_CALENDAR, "close", "volume", "range"}

    # errors

    def fail(self, message: str, node: ast.AST | None = None):
        node = node or self.node
        column = getattr(node, "col_offset", None)
        raise ScriptError(
            message, getattr(node, "lineno", None), None if column is None else column + 1
        )

    def unknown(self, name: str):
        lower = name.lower()
        if lower in _HINTS:
            self.fail(f'"{name}" is not known. {_HINTS[lower]}')
        if lower != name and lower in self.known_names:
            self.fail(f'"{name}" is not known. Names are in lower case: {lower}.')
        if lower in REBALANCE:
            self.fail(f'Put this word in quotes: "{lower}".')
        if re.fullmatch(r"[A-Z][A-Z0-9]{0,9}", name) and name not in self.names:
            self.fail(
                f'"{name}" is not known. If it is a ticker, write series("{name}"). '
                "close is the price of each selected asset."
            )
        near = difflib.get_close_matches(name, [*self.known_names, *self.names], n=1)
        self.fail(f'"{name}" is not known.' + (f' Did you mean "{near[0]}"?' if near else ""))

    # statements

    def run(self, tree: ast.Module) -> Program:
        self.block(tree.body)
        program, self.node = self.program, None
        rules = [program.enter, program.exit, program.enter_short, program.exit_short]
        if program.target is not None:
            if any(rule is not None for rule in rules):
                self.fail("Use either target() or enter() and exit(), not both.")
            if program.max_positions or "allocate" in self.used:
                self.fail("allocate() and max_positions() go with enter(), not with target().")
        elif program.enter is None and program.enter_short is None:
            self.fail("The script needs enter(...) or target(...), or it never holds anything.")
        elif program.exit is not None and program.enter is None:
            self.fail("exit() needs enter().")
        elif program.exit_short is not None and program.enter_short is None:
            self.fail("exit_short() needs enter_short().")
        stops = [program.stop_loss, program.trailing_stop, program.take_profit]
        values = [*rules, program.target, program.order_by, *stops]
        needs = [v.need for v in values if isinstance(v, Val)]
        needs += [value.need for _, value in program.plots]
        if program.allocate == "inverse_volatility":
            needs.append(1.5 * program.allocate_window)
        # The first day may be a closed one, and a published figure can be more than a year old.
        slow = any(not _is_shared_daily(ticker) for ticker in program.series)
        lookback = int(max(needs, default=0)) + (SLOW_SERIES_DAYS if slow else 14)
        program.lookback_days = min(lookback, MAX_LOOKBACK_DAYS)
        return program

    def block(self, body: Iterable[ast.stmt]):
        self.depth += 1
        if self.depth > MAX_DEPTH:
            self.fail("This is nested too deeply.")
        for statement in body:
            self.node = statement
            self.step()
            if isinstance(statement, ast.Expr):
                if isinstance(statement.value, ast.Constant) and isinstance(
                    statement.value.value, str
                ):
                    continue  # a docstring
                if not isinstance(statement.value, ast.Call):
                    self.fail("This line has no effect. Give it a name, or use enter() or plot().")
                if self.eval(statement.value) is not None:
                    self.node = statement
                    self.fail("The result of this line is not used. Give it a name.")
            elif isinstance(statement, ast.Assign):
                if len(statement.targets) != 1:
                    self.fail("Set one name at a time.")
                self.assign(statement.targets[0], self.eval(statement.value))
            elif isinstance(statement, ast.AugAssign):
                left = self.eval(ast.copy_location(_load(statement.target), statement))
                right = self.eval(statement.value)
                self.assign(statement.target, self.binary(statement.op, left, right))
            elif isinstance(statement, ast.If):
                self.block(statement.body if self.decide(statement.test) else statement.orelse)
            elif isinstance(statement, ast.For):
                self.loop(statement)
            elif isinstance(statement, ast.FunctionDef):
                self.define(statement)
            elif isinstance(statement, ast.Return) and self.calls:
                if statement.value is None:
                    self.fail("Write what the function gives: return value.")
                raise _Return(self.eval(statement.value))
            elif not isinstance(statement, ast.Pass):
                self.fail(f"{_describe(statement)} cannot be used in a strategy.")
        self.depth -= 1

    def step(self):
        self.steps += 1
        if self.steps > MAX_STEPS:
            self.fail(f"The script takes more than {MAX_STEPS} steps. Use fewer or shorter loops.")
        if time.monotonic() > self.deadline:
            self.fail(f"The script takes longer than {MAX_SECONDS:.0f} seconds. Simplify it.")

    def assign(self, target: ast.AST, value: Any):
        if not isinstance(target, ast.Name):
            self.fail("Only a plain name can be set.", target)
        if target.id in self.own:
            self.fail(f'"{target.id}" is one of your functions. Choose another name.', target)
        if target.id in self.known_names:
            self.fail(f'"{target.id}" is built in. Choose another name.', target)
        if value is None:
            self.fail("This function gives no value, so it cannot be named.")
        if target.id not in self.names:
            self.room(1)
        self.names[target.id] = value

    def define(self, statement: ast.FunctionDef):
        name, given = statement.name, statement.args
        if self.depth > 1 or self.calls:
            self.fail("Define functions at the top level of the script.")
        if name in self.known_names or name in self.names:
            self.fail(f'"{name}" is already in use. Choose another name.')
        if (
            given.vararg or given.kwarg or given.kwonlyargs or given.posonlyargs
            or statement.decorator_list or statement.returns
            or any(a.annotation for a in given.args)
        ):
            self.fail("Write a function as: def name(a, b=20):")
        order = [a.arg for a in given.args]
        if len(set(order)) != len(order):
            self.fail("Two inputs of this function have the same name.")
        for argument in order:
            if argument in self.known_names or argument == name:
                self.fail(f'"{argument}" is already in use. Choose another name.')
        if len(order) > MAX_ARGUMENTS:
            self.fail(f"A function can have at most {MAX_ARGUMENTS} inputs.")
        self.room(len(given.defaults))
        self.held += len(given.defaults)
        self.defaults[name] = [self.eval(value) for value in given.defaults]
        self.own[name] = statement
        self.known_names.add(name)

    def call_own(self, name: str, node: ast.Call) -> Any:
        """Works out a function of the script. It sees its inputs and the main script's names."""
        if name in self.calls:
            self.fail(f"{name}() cannot call itself.")
        args = [self.eval(a) for a in node.args]
        named = {k.arg: self.eval(k.value) for k in node.keywords}
        self.node = node
        order = [a.arg for a in self.own[name].args.args]
        defaults = self.defaults[name]
        spare = dict(zip(order[len(order) - len(defaults):], defaults))
        taken = {*order[: len(args)], *named}
        for argument, value in spare.items():
            if argument not in taken:
                named[argument] = value
        inputs = dict(zip(order, self.positional(name, args, named, order)))
        before, depth, held = self.names, self.depth, self.held
        self.held += len(before) - len(self.main)
        self.room(len(inputs))
        self.names = {**self.main, **inputs}
        self.calls.append(name)
        try:
            self.block(self.own[name].body)
        except _Return as result:
            return result.value
        finally:
            self.names, self.depth, self.held = before, depth, held
            self.calls.pop()
        self.node = node
        self.fail(f"{name}() ended without a return line.")

    def room(self, more: int):
        if len(self.names) + self.held + more > MAX_NAMES:
            self.fail(f"A script can set at most {MAX_NAMES} names.")

    def decide(self, test: ast.expr) -> bool:
        value = self.eval(test)
        if isinstance(value, Val):
            self.fail(
                "An if statement cannot depend on data that changes by day. "
                "Put the condition in the rule, as in enter(condition), or write: x if condition else y.",
                test,
            )
        return bool(value) and value == value

    def loop(self, statement: ast.For):
        if statement.orelse:
            self.fail("A loop cannot have else.")
        source = statement.iter
        if isinstance(source, (ast.List, ast.Tuple)):
            self.room(len(source.elts))
            items = [self.eval(item) for item in source.elts]
        elif isinstance(source, ast.Call) and _name(source.func) == "range" and not source.keywords:
            ends = [self.number(self.eval(a), "range()", whole=True) for a in source.args]
            if not 1 <= len(ends) <= 3 or (len(ends) == 3 and ends[2] == 0):
                self.fail("range() takes an end, or a start and an end.", source)
            ends = [int(e) for e in ends]
            step = ends[2] if len(ends) == 3 else 1
            span = ends[1] - ends[0] if len(ends) > 1 else ends[0]
            if span / step > MAX_LOOP:  # len(range()) fails on huge numbers
                self.fail(f"A loop can run at most {MAX_LOOP} times.", source)
            items = [float(i) for i in range(*ends)]
        else:
            self.fail("A loop goes over range(...) or a list such as [20, 50, 100].", source)
        if len(items) > MAX_LOOP:
            self.fail(f"A loop can run at most {MAX_LOOP} times.", source)
        kept = sum(isinstance(item, Val) for item in items)
        self.held += kept
        for item in items:
            self.node = statement
            self.assign(statement.target, item)
            self.block(statement.body)
        self.held -= kept

    # expressions

    def eval(self, node: ast.expr) -> Any:
        self.step()
        self.depth += 1
        if self.depth > MAX_DEPTH:
            self.fail("This is nested too deeply. Split it into several lines.", node)
        outer, self.node = self.node, node
        try:
            return self._eval(node)
        finally:
            self.depth -= 1
            # The innermost position is kept while an error is on its way out.
            self.node = outer

    def _eval(self, node: ast.expr) -> Any:
        if isinstance(node, ast.Constant):
            if isinstance(node.value, bool):
                return node.value
            if isinstance(node.value, (int, float)):
                try:
                    number = float(node.value)
                except OverflowError:
                    number = math.inf
                if not math.isfinite(number):
                    self.fail("This number is too large.")
                return number
            if isinstance(node.value, str):
                self.fail("Text can only be used where a function asks for a name.")
            self.fail("This value cannot be used here.")
        if isinstance(node, ast.Name):
            if node.id == "close":
                return self.context.close
            if node.id == "volume":
                self.program.volume = True
                if self.context.volume is None and not self.context.check_only:
                    self.fail("There are no traded volumes for these assets.")
                return self.context.volume or self.context.close
            if node.id in self.names:
                return self.names[node.id]
            if node.id in self.known_names:
                self.fail(f"{node.id} is a function: write {_SIGNATURES.get(node.id, node.id + ('()' if node.id in _CALENDAR else '(...)'))}.")
            self.unknown(node.id)
        if isinstance(node, ast.BinOp):
            left, right = self.eval(node.left), self.eval(node.right)
            return self.binary(node.op, left, right)
        if isinstance(node, ast.UnaryOp):
            value = self.eval(node.operand)
            if isinstance(node.op, ast.Not):
                return self.apply(lambda x: 1 - x, self.condition(value, "not"), yes_no=True)
            if isinstance(node.op, (ast.USub, ast.UAdd)):
                sign = -1.0 if isinstance(node.op, ast.USub) else 1.0
                return self.apply(lambda x: sign * x, self.numeric(value))
            self.fail("Turn a condition round with the word not.")
        if isinstance(node, ast.BoolOp):
            word = "and" if isinstance(node.op, ast.And) else "or"
            values = [self.condition(self.eval(v), word) for v in node.values]
            result = values[0]
            for value in values[1:]:
                result = self.apply(_AND if word == "and" else _OR, result, value, yes_no=True)
            return result
        if isinstance(node, ast.Compare):
            values = [self.numeric(self.eval(v)) for v in [node.left, *node.comparators]]
            result = None
            for op, left, right in zip(node.ops, values, values[1:]):
                if type(op) not in _COMPARE:
                    self.fail("Compare with >, >=, <, <=, == or !=.")
                part = self.apply(_known(_COMPARE[type(op)]), left, right, yes_no=True)
                result = part if result is None else self.apply(_AND, result, part, yes_no=True)
            return result
        if isinstance(node, ast.IfExp):
            test = self.eval(node.test)
            if not isinstance(test, Val):
                return self.eval(node.body if bool(test) and test == test else node.orelse)
            return self._fn_where(test, self.eval(node.body), self.eval(node.orelse))
        if isinstance(node, ast.Call):
            return self.call(node)
        if isinstance(node, ast.Subscript):
            self.fail("Square brackets cannot be used. For an earlier value write lag(x, 1).")
        self.fail(f"{_describe(node)} cannot be used in a strategy.")

    def call(self, node: ast.Call) -> Any:
        name = _name(node.func)
        if name is None:
            if isinstance(node.func, ast.Attribute):
                self.fail("A dot cannot be used here. Write sma(x, 20), not x.rolling(20).mean().", node.func)
            self.fail("Only the built-in functions can be called.", node.func)
        if name in self.names or name in ("close", "volume"):
            self.fail(f'"{name}" is a value, not a function.')
        if name not in self.known_names:
            if name.lower() == "signal":
                self.fail("signal is not a function. The MACD signal line is macd_signal(close).")
            if name.lower() in REBALANCE:
                self.fail(
                    f"{name} is not a function: every function counts daily bars, about 5 a week and 21 a "
                    "month. A rule can be limited to one day of the week, as in weekday() == 4 (Friday)."
                )
            self.unknown(name)
        if any(isinstance(a, ast.Starred) for a in node.args) or any(
            k.arg is None for k in node.keywords
        ):
            self.fail("* and ** cannot be used.")
        if len(node.args) + len(node.keywords) > MAX_ARGUMENTS:
            self.fail(f"A function takes at most {MAX_ARGUMENTS} values.")
        if name in self.own:
            return self.call_own(name, node)
        if self.calls and name in _MAIN_ONLY:
            self.fail(f"{name}() belongs in the main script, not inside a function.")
        args = [self.argument(a) for a in node.args]
        named = {k.arg: self.argument(k.value) for k in node.keywords}
        self.node = node
        if name in _WINDOWED:
            order = ["x", "y", "n"] if _WINDOWED[name][0] == 2 else ["x", "n"]
            return self.windowed(name, self.positional(name, args, named, order))
        if name in _MATHS:
            (x,) = self.positional(name, args, named, ["x"])
            return self.apply(_MATHS[name], self.numeric(x))
        if name in _CALENDAR:
            self.positional(name, args, named, [])
            return self.calendar(name)
        if name == "range":
            self.fail("range() can only be used in a for loop.")
        function = self.functions[name]
        if name in ("enter", "enter_short") and {"size", "weight", "qty", "quantity", "percent"} & set(named):
            self.fail(f"{name}() takes only a condition. How much each asset gets is set with allocate(), or with target() in place of rules.")
        if name in _CONDITIONS and node.keywords:
            self.fail("One = gives a name to a value. To compare, write ==, > or <.")
        try:
            return function(*args, **named)
        except TypeError as exc:
            # Only a wrong call signature: the functions check the types of their arguments.
            if exc.__traceback__ is not None and exc.__traceback__.tb_next is None:
                self.fail(f"Wrong arguments. Write {_SIGNATURES[name]}.")
            raise

    def argument(self, node: ast.expr) -> Any:
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            return node.value
        return self.eval(node)

    def positional(self, name: str, args: list, named: dict, order: list[str]) -> list:
        values = dict(zip(order, args))
        if len(args) > len(order) or set(named) & set(values) or set(named) - set(order):
            self.fail(f"Wrong arguments. Write {name}({', '.join(order)}).")
        values.update(named)
        if len(values) != len(order):
            self.fail(f"Wrong arguments. Write {name}({', '.join(order)}).")
        return [values[key] for key in order]

    # helpers

    def numeric(self, value: Any) -> Value:
        if isinstance(value, str) or value is None:
            self.fail("A number or a series is needed here.")
        return value

    def condition(self, value: Any, where: str) -> Value:
        yes_no = value.yes_no if isinstance(value, Val) else isinstance(value, bool)
        if not yes_no:
            self.fail(f'"{where}" needs a yes/no condition, such as close > sma(close, 200).')
        return value

    def number(self, value: Any, where: str, whole: bool = False) -> float:
        if isinstance(value, Val):
            self.fail(f"{where} needs a fixed number, not one that changes by day.")
        if isinstance(value, (str, bool)) or value is None or not math.isfinite(value):
            self.fail(f"{where} needs a number.")
        if whole and value != round(value):
            self.fail(f"{where} needs a whole number.")
        return value

    def window(self, value: Any, name: str) -> int:
        least = _MIN_WINDOW.get(name, 1)
        n = self.number(value, f"The number of bars in {name}()", whole=True)
        if not least <= n <= MAX_WINDOW:
            self.fail(f"The number of bars in {name}() must be from {least} to {MAX_WINDOW}.")
        return int(n)

    def as_val(self, value: Value) -> Val:
        if isinstance(value, Val):
            return value
        close = self.context.close
        return Val(np.full(close.data.shape, float(value)), close.bars, isinstance(value, bool))

    def per_asset(self, value: Any, where: str) -> Val:
        value = self.as_val(self.numeric(value))
        if not value.shared:
            return value
        close = self.context.close
        data = np.repeat(value.data, close.data.shape[1], axis=1)
        return Val(data, close.bars, value.yes_no, value.need)

    def common_bars(self, values: list[Val]) -> Bars:
        """The bars of the per-asset values, or any bar of the shared ones."""
        for value in values:
            if not value.shared:
                return value.bars
        first = values[0].bars
        if all(v.bars is first for v in values):
            return first
        bars = Bars(np.any([v.bars.mask for v in values], axis=0), first.days)
        self.bar_days[id(bars)] = min(self.spacing(v.bars) for v in values)
        self.kept.append(bars)
        return bars

    def spacing(self, bars: Bars) -> float:
        return self.bar_days.get(id(bars), 1.5)

    def apply(self, function: Callable, *values: Value, yes_no: bool = False) -> Value:
        """An operation on the values of the same day."""
        series = [v for v in values if isinstance(v, Val)]
        raw = [v.data if isinstance(v, Val) else np.float64(v) for v in values]
        with np.errstate(all="ignore"):
            out = np.asarray(function(*raw), dtype=float)
        if not series:
            result = float(out)
            if yes_no:
                return result == 1
            if not math.isfinite(result):
                self.fail("The result of this calculation is not a number.")
            return result
        out = np.where(np.isfinite(out), out, np.nan)
        shared = all(v.shared for v in series)
        return Val(out, self.common_bars(series), yes_no, max(v.need for v in series), shared)

    def binary(self, op: ast.operator, left: Any, right: Any) -> Value:
        if type(op) not in _BINARY:
            word = {ast.BitAnd: "and", ast.BitOr: "or"}.get(type(op))
            self.fail(f"Join conditions with the word {word}." if word else "This operator cannot be used.")
        return self.apply(_BINARY[type(op)], self.numeric(left), self.numeric(right))

    def by_bar(
        self, function: Callable, values: list[Value], extra: int, yes_no: bool = False
    ) -> Val:
        """A function of each asset's own bars, called as function(columns..., days)."""
        columns = [self.as_val(self.numeric(v)) for v in values]
        real = [c for c, v in zip(columns, values) if isinstance(v, Val)] or columns
        bars = self.common_bars(real)
        width = bars.mask.shape[1]
        out = np.full(bars.mask.shape, np.nan)
        for j in range(width):
            rows = np.flatnonzero(bars.mask[:, j])
            if len(rows):
                parts = [c.data[rows, 0 if c.shared else j] for c in columns]
                out[rows, j] = function(*parts, bars.days[rows])
        out = np.where(np.isfinite(out), out, np.nan)
        need = max(c.need for c in real) + extra * self.spacing(bars)
        return Val(bars.spread(out), bars, yes_no, need, all(c.shared for c in real))

    def windowed(self, name: str, args: list) -> Val:
        count, function, extra = _WINDOWED[name]
        if isinstance(args[count], Val):
            order = "x, y, n" if count == 2 else "x, n"
            self.fail(f"Write {name}({order}), with the number of bars last. It must be a fixed number, not one that changes by day.")
        n = self.window(args[count], name)
        return self.by_bar(lambda *c: function(*c[:count], n), args[:count], extra(n))

    def calendar(self, name: str) -> Val:
        values = getattr(self.context.index, _CALENDAR[name]).to_numpy(dtype=float)
        close = self.context.close
        return Val(np.repeat(values[:, None], close.data.shape[1], axis=1), close.bars)

    def across(self, x: Any, name: str) -> Val:
        if not isinstance(x, Val) or x.shared:
            self.fail(f"{name}() compares the assets, so it needs a value that differs by asset.")
        return x

    # functions with their own signatures

    def _fn_series(self, ticker):
        if not isinstance(ticker, str):
            self.fail('Write the ticker in quotes: series("SPY").')
        ticker = ticker.strip()
        if ticker not in self.program.series:
            if len(self.program.series) >= MAX_SERIES:
                self.fail(f"A script can use at most {MAX_SERIES} other series.")
            self.program.series.append(ticker)
        if self.context.check_only:
            close = self.context.close
            bars = self.checked.setdefault(ticker, Bars(close.bars.mask[:, :1], close.bars.days))
            self.bar_days[id(bars)] = 1.5 if _is_shared_daily(ticker) else 31
            return Val(close.data[:, :1], bars, shared=True)
        if ticker not in self.context.series:
            self.fail(f"There is no data for {ticker} in this range.")
        return self.context.series[ticker]

    def _fn_is_asset(self, ticker):
        if not isinstance(ticker, str):
            self.fail('Write the ticker in quotes: is_asset("SPY").')
        close, ticker = self.context.close, ticker.strip()
        data = np.zeros(close.data.shape)
        if self.context.check_only:
            data[:, 0] = 1.0
        elif ticker in self.context.tickers:
            data[:, self.context.tickers.index(ticker)] = 1.0
        else:
            self.fail(f"{ticker} is not one of the assets in this test.")
        return Val(data, close.bars, True)

    def _fn_param(self, name, default, minimum=None, maximum=None, step=None):
        if not isinstance(name, str) or not name.strip():
            self.fail('Give the parameter a name: param("Days", 50, 10, 200).')
        name = name.strip()[:60]
        default = self.number(default, "The default of param()")
        low = None if minimum is None else self.number(minimum, "The minimum of param()")
        high = None if maximum is None else self.number(maximum, "The maximum of param()")
        step = None if step is None else self.number(step, "The step of param()")
        if any(p["name"] == name for p in self.program.params):
            self.fail(f'There are two parameters called "{name}".')
        if len(self.program.params) >= MAX_PARAMS:
            self.fail(f"A script can have at most {MAX_PARAMS} parameters.")
        if (low is not None and default < low) or (high is not None and default > high):
            self.fail(f'The default of "{name}" is outside its own range.')
        if step is not None and step <= 0:
            self.fail("The step of param() must be above 0.")
        whole = all(v is None or v == round(v) for v in (default, low, high, step))
        value = float(self.context.params.get(name, default))
        if not math.isfinite(value) or (whole and value != round(value)):
            self.fail(f'"{name}" needs a {"whole " if whole else ""}number.')
        if (low is not None and value < low) or (high is not None and value > high):
            self.fail(f'"{name}" is {value:g}, which is outside its range.')
        self.program.params.append(
            {"name": name, "default": default, "min": low, "max": high, "step": step,
             "whole": whole, "value": value}
        )
        return value

    def _fn_returns(self, x):
        return self.windowed("roc", [x, 1.0])

    def _fn_volatility(self, x, n):
        n = self.window(n, "volatility")
        return self.by_bar(lambda c, days: _volatility(c, n, days), [x], n + 1)

    def _fn_slope(self, x, n):
        n = self.window(n, "slope")
        return self.by_bar(lambda c, days: _slope(c, n, days), [x], n)

    def _fn_drawdown(self, x, n=None):
        n = None if n is None else self.window(n, "drawdown")
        return self.by_bar(lambda c, _: _drawdown(c, n), [x], n or 0)

    def _fn_count(self, condition, n):
        return self.windowed("sum", [self.condition(condition, "count"), n])

    def _fn_every(self, condition, n):
        n = self.window(n, "every")
        total = self.windowed("sum", [self.condition(condition, "every"), float(n)])
        return self.apply(_known(np.greater_equal), total, n - 0.5, yes_no=True)

    def _fn_any_in(self, condition, n):
        n = self.window(n, "any_in")
        total = self.windowed("sum", [self.condition(condition, "any_in"), float(n)])
        return self.apply(_known(np.greater), total, 0.5, yes_no=True)

    def _fn_bars_since(self, condition):
        value = self.condition(condition, "bars_since")
        return self.by_bar(lambda c, _: _bars_since(c), [value], 0)

    def _fn_crosses_above(self, a, b):
        return self.by_bar(lambda x, y, _: _crosses(x, y), [a, b], 1, yes_no=True)

    def _fn_crosses_below(self, a, b):
        return self.by_bar(lambda x, y, _: _crosses(y, x), [a, b], 1, yes_no=True)

    def _fn_macd(self, x, fast=12.0, slow=26.0):
        fast, slow = self.window(fast, "macd"), self.window(slow, "macd")
        return self.by_bar(lambda c, _: _ema(c, fast) - _ema(c, slow), [x], 4 * max(fast, slow))

    def _fn_macd_signal(self, x, fast=12.0, slow=26.0, n=9.0):
        return self.windowed("ema", [self._fn_macd(x, fast, slow), n])

    def _fn_bollinger(self, x, n, k):
        n = self.window(n, "stdev")
        k = self.number(k, "The width of bollinger()")
        return self.by_bar(
            lambda c, _: _roll(c, n).mean().to_numpy() + k * _stdev(c, n), [x], n
        )

    def _fn_rank(self, x):
        x = self.across(x, "rank")
        # Equal values are ranked in the order of the assets.
        order = np.argsort(np.where(np.isnan(x.data), np.inf, -x.data), axis=1, kind="stable")
        ranks = np.empty(x.data.shape)
        np.put_along_axis(ranks, order, np.arange(1.0, x.data.shape[1] + 1)[None, :], axis=1)
        return Val(np.where(np.isnan(x.data), np.nan, ranks), x.bars, False, x.need)

    def _fn_top(self, x, n):
        x = self.across(x, "top")
        n = self.window(n, "top")
        return self.apply(_known(np.less_equal), self._fn_rank(x), float(n), yes_no=True)

    def _fn_bottom(self, x, n):
        x = self.across(x, "bottom")
        n = self.window(n, "bottom")
        ranks = self._fn_rank(self.apply(np.negative, x))
        return self.apply(_known(np.less_equal), ranks, float(n), yes_no=True)

    def _fn_average(self, x):
        x = self.across(x, "average")
        seen = ~np.isnan(x.data)
        mean = _ratio(np.nansum(x.data, axis=1), seen.sum(axis=1).astype(float))
        data = np.repeat(mean[:, None], x.data.shape[1], axis=1)
        return Val(data, x.bars, False, x.need)

    def _fn_normalize(self, x):
        x = self.across(x, "normalize")
        total = np.nansum(np.abs(x.data), axis=1)[:, None]
        data = np.where(total > 0, np.nan_to_num(x.data) / np.where(total > 0, total, 1), 0)
        data[np.isnan(x.data).all(axis=1)] = np.nan
        return Val(data, x.bars, False, x.need)

    def _fn_min(self, a, b, *more):
        return self.reduce(np.minimum, [a, b, *more])

    def _fn_max(self, a, b, *more):
        return self.reduce(np.maximum, [a, b, *more])

    def reduce(self, function: Callable, values: list) -> Value:
        result = self.numeric(values[0])
        for value in values[1:]:
            result = self.apply(function, result, self.numeric(value))
        return result

    def _fn_clip(self, x, low, high):
        return self._fn_min(self._fn_max(x, low), high)

    def _fn_where(self, condition, a, b):
        test = self.condition(condition, "where")
        a, b = self.numeric(a), self.numeric(b)
        both = all(v.yes_no if isinstance(v, Val) else isinstance(v, bool) for v in (a, b))
        choose = lambda c, x, y: np.where(np.isnan(c), np.nan, np.where(c == 1, x, y))  # noqa: E731
        return self.apply(choose, test, a, b, yes_no=both)

    def _fn_known(self, x):
        return self.apply(lambda v: ~np.isnan(v), self.numeric(x), yes_no=True)

    # what the strategy does

    def rule(self, name: str, condition: Any):
        value = self.per_asset(self.condition(condition, name), name)
        earlier = getattr(self.program, name)
        if earlier is not None:  # several rules of a kind: any of them is enough
            value = self.apply(_OR, earlier, value, yes_no=True)
        setattr(self.program, name, value)

    def _fn_enter(self, condition):
        self.rule("enter", condition)

    def _fn_exit(self, condition):
        self.rule("exit", condition)

    def _fn_enter_short(self, condition):
        self.rule("enter_short", condition)

    def _fn_exit_short(self, condition):
        self.rule("exit_short", condition)

    def once(self, name: str):
        if name in self.used:
            self.fail(f"{name}() can be used only once.")
        self.used.add(name)

    def _fn_target(self, weight):
        self.once("target")
        if isinstance(weight, float) and abs(weight) > MAX_TARGET:
            self.fail(f"target() takes a share: 0.5 is 50%, and {MAX_TARGET} is the most.")
        self.program.target = self.per_asset(weight, "target")

    def _fn_allocate(self, method, n=60.0):
        self.once("allocate")
        if method not in ALLOCATE:
            self.fail(f"Choose {_choices(ALLOCATE)}.")
        self.program.allocate = method
        self.program.allocate_window = self.window(n, "volatility")

    def _fn_max_positions(self, n, by=None):
        self.once("max_positions")
        self.program.max_positions = self.window(n, "max_positions")
        if by is not None:
            self.program.order_by = self.across(by, "max_positions")

    def _fn_rebalance(self, when, drift=0.0):
        self.fraction("rebalance", drift, 1)
        if when not in REBALANCE:
            self.fail(f"Choose {_choices(REBALANCE)}.")
        self.program.rebalance = when

    def distance(self, name: str, x: Any, below: float):
        """A stop: a fixed share, or a series such as a multiple of the volatility."""
        if not isinstance(x, Val):
            return self.fraction(name, x, below)
        self.once(name)
        if x.yes_no:
            self.fail(f"{name}() takes a share, such as 0.1 for 10%.")
        setattr(self.program, name, self.per_asset(x, name))

    def fraction(self, name: str, x: Any, below: float):
        self.once(name)
        value = self.number(x, f"{name}()")
        if not 0 <= value < below:
            self.fail(f"{name}() takes a share: 0.1 is 10%, and 0 turns it off.")
        setattr(self.program, "drift" if name == "rebalance" else name, value)

    def _fn_stop_loss(self, x):
        self.distance("stop_loss", x, 1)

    def _fn_trailing_stop(self, x):
        self.distance("trailing_stop", x, 1)

    def _fn_take_profit(self, x):
        self.distance("take_profit", x, 100)

    def _fn_max_hold(self, bars):
        self.once("max_hold")
        value = self.number(bars, "max_hold()", whole=True)
        if not 0 <= value <= 100_000:
            self.fail("max_hold() takes a number of bars; 0 turns it off.")
        self.program.max_hold = int(value)

    def _fn_plot(self, x, name):
        if not isinstance(name, str) or not name.strip():
            self.fail('Give the line a name: plot(sma(close, 50), "Average").')
        if len(self.program.plots) >= MAX_PLOTS:
            self.fail(f"A script can plot at most {MAX_PLOTS} lines.")
        self.program.plots.append((name.strip()[:60], self.as_val(self.numeric(x))))


def _load(target: ast.AST) -> ast.expr:
    return ast.Name(id=target.id, ctx=ast.Load()) if isinstance(target, ast.Name) else target


def _name(node: ast.AST) -> str | None:
    return node.id if isinstance(node, ast.Name) else None


def _choices(names: Iterable[str]) -> str:
    quoted = [f'"{name}"' for name in names]
    return f"{', '.join(quoted[:-1])} or {quoted[-1]}"


def _describe(node: ast.AST) -> str:
    words = {
        ast.Import: "import", ast.ImportFrom: "import", ast.FunctionDef: "def",
        ast.ClassDef: "class", ast.While: "while", ast.Attribute: "A dot after a name",
        ast.Lambda: "lambda", ast.With: "with", ast.Try: "try", ast.Return: "return",
        ast.List: "A list outside a loop", ast.Tuple: "A comma between values",
        ast.JoinedStr: "Formatted text", ast.Delete: "del", ast.Break: "break",
        ast.Continue: "continue", ast.NamedExpr: ":=", ast.AnnAssign: "A type annotation",
    }
    return words.get(type(node), "This")


def _known(compare: Callable) -> Callable:
    def run(a, b):
        return np.where(np.isnan(a) | np.isnan(b), np.nan, compare(a, b))

    return run


def _AND(a, b):  # noqa: N802
    return np.where((a == 0) | (b == 0), 0.0, np.where(np.isnan(a) | np.isnan(b), np.nan, 1.0))


def _OR(a, b):  # noqa: N802
    return np.where((a == 1) | (b == 1), 1.0, np.where(np.isnan(a) | np.isnan(b), np.nan, 0.0))


_SIGNATURES = {
    "series": 'series("TICKER")',
    "is_asset": 'is_asset("TICKER")',
    "param": 'param("Name", default, minimum, maximum)',
    "returns": "returns(x)", "volatility": "volatility(x, n)", "slope": "slope(x, n)",
    "drawdown": "drawdown(x) or drawdown(x, n)", "count": "count(condition, n)",
    "every": "every(condition, n)", "any_in": "any_in(condition, n)",
    "bars_since": "bars_since(condition)", "crosses_above": "crosses_above(a, b)",
    "crosses_below": "crosses_below(a, b)", "macd": "macd(x, 12, 26)",
    "macd_signal": "macd_signal(x, 12, 26, 9)", "bollinger": "bollinger(x, n, width)",
    "rank": "rank(x)", "top": "top(x, n)", "bottom": "bottom(x, n)", "average": "average(x)",
    "normalize": "normalize(x)", "min": "min(a, b)", "max": "max(a, b)",
    "clip": "clip(x, low, high)", "where": "where(condition, a, b)", "known": "known(x)",
    "enter": "enter(condition)", "exit": "exit(condition)",
    "enter_short": "enter_short(condition)", "exit_short": "exit_short(condition)",
    "target": "target(weight)", "allocate": 'allocate("slots")',
    "max_positions": "max_positions(n) or max_positions(n, by)", "rebalance": 'rebalance("monthly") or rebalance("monthly", 0.05)',
    "stop_loss": "stop_loss(0.1)", "trailing_stop": "trailing_stop(0.1)",
    "take_profit": "take_profit(0.2)", "max_hold": "max_hold(20)", "plot": 'plot(x, "Name")',
}


_CONDITIONS = {"enter", "exit", "enter_short", "exit_short"}
_NO_RANGE = "Of the daily prices only closing prices are stored, so use close."
# What people used to other tools write, in lower case.
_HINTS = {
    "open": _NO_RANGE, "high": _NO_RANGE, "low": _NO_RANGE, "hl2": _NO_RANGE, "vwap": _NO_RANGE,
    "price": "The price of each asset is close.", "adj_close": "The price of each asset is close.",
    "buy": "To open a position write enter(condition).",
    "sell": "To close a position write exit(condition).",
    "short": "To open a short position write enter_short(condition).",
    "cover": "To close a short position write exit_short(condition).",
    "atr": "It needs daily highs and lows, which are not stored. stdev(returns(close), 14) measures daily moves.",
    "momentum": "Write roc(close, n), the change over n bars.",
    "mom": "Write roc(close, n), the change over n bars.",
    "crossover": "Write crosses_above(a, b).", "crossunder": "Write crosses_below(a, b).",
    "cross": "Write crosses_above(a, b) or crosses_below(a, b).",
    "mean": "Write sma(x, n).", "avg": "Write sma(x, n).", "ma": "Write sma(x, n).",
    "std": "Write stdev(x, n).", "shift": "Write lag(x, n).", "ref": "Write lag(x, n).",
    "delay": "Write lag(x, n).", "true": "Write True.", "false": "Write False.",
    "macd_hist": "Write macd(close) - macd_signal(close).",
    "macd_histogram": "Write macd(close) - macd_signal(close).",
    **dict.fromkeys(
        ("lower_band", "bb_lower", "bollinger_lower", "lowerband"),
        "Write bollinger(close, 20, -2) for the lower band.",
    ),
    **dict.fromkeys(
        ("upper_band", "bb_upper", "bollinger_upper", "upperband"),
        "Write bollinger(close, 20, 2) for the upper band.",
    ),
    "bbands": "Write bollinger(close, 20, 2) for the upper band and bollinger(close, 20, -2) for the lower one.",
    **dict.fromkeys(("prev", "previous", "yesterday"), "Write lag(x, 1)."),
    "adx": "It needs daily highs and lows, which are not stored. slope(close, n) measures a trend.",
    **dict.fromkeys(
        ("stoch", "stochastic", "stoch_k", "williams_r", "willr"),
        "It needs daily highs and lows, which are not stored. On closing prices: "
        "(close - lowest(close, 14)) / (highest(close, 14) - lowest(close, 14)), from 0 to 1.",
    ),
    **dict.fromkeys(
        ("bars_held", "days_held", "holding_days", "bars_since_entry"),
        "To close a position after n bars write max_hold(n).",
    ),
    **dict.fromkeys(
        ("entry_price", "avg_price", "cost_basis", "position_avg_price"),
        "Exits measured from the entry are stop_loss(x) and take_profit(x). trailing_stop(x) follows the best price since.",
    ),
    "cooldown": "To wait n bars after something happened, add: and not any_in(condition, n).",
    **dict.fromkeys(
        ("position", "in_position", "holding"),
        "Rules need not check it: enter(condition) does nothing while the asset is held.",
    ),
}
# Mistakes that stop Python from reading a line, found in the line itself.
_LINE_HINTS = (
    (r"&&", "Join conditions with the word and."),
    (r"\|\|", "Join conditions with the word or."),
    (r"<>", "Write != for not equal."),
    (r"=>|=<", "Write >= or <=."),
    (r"\d\s*%\s*([),]|$)", "Write a percentage as a share: 10% is 0.1."),
    (r"!(?!=)", "Turn a condition round with the word not."),
)

# What a script asks for is set in one place; its own functions only work out values.
_MAIN_ONLY = {
    "param", "enter", "exit", "enter_short", "exit_short", "target", "allocate", "max_positions",
    "rebalance", "stop_loss", "trailing_stop", "take_profit", "max_hold", "plot",
}


# --- entry points ----------------------------------------------------------


def parse(script: str) -> ast.Module:
    if len(script) > MAX_SCRIPT_CHARS:
        raise ScriptError(f"The script is longer than {MAX_SCRIPT_CHARS} characters.")
    if not script.strip():
        raise ScriptError("The script is empty.")
    try:
        tree = ast.parse(script)
    except SyntaxError as exc:
        reason = (exc.msg or "invalid syntax").split(". Perhaps")[0]
        lines = script.splitlines()
        line = lines[exc.lineno - 1] if exc.lineno and exc.lineno <= len(lines) else ""
        line = re.sub(r"\"[^\"]*\"|'[^']*'|#.*", "", line)
        for pattern, hint in _LINE_HINTS:
            if re.search(pattern, line):
                raise ScriptError(hint, exc.lineno, exc.offset) from None
        raise ScriptError(f"This line cannot be read: {reason}.", exc.lineno, exc.offset) from None
    except (ValueError, MemoryError, RecursionError):
        raise ScriptError("The script cannot be read.") from None
    if sum(1 for _ in ast.walk(tree)) > MAX_NODES:
        raise ScriptError("The script is too long.")
    return tree


def run(script: str | ast.Module, context: Context) -> Program:
    """What the script asks for on this data, or a ScriptError."""
    interpreter = _Interpreter(context)
    for ticker, value in context.series.items():
        gaps = np.diff(value.bars.days[value.bars.mask[:, 0]])
        interpreter.bar_days[id(value.bars)] = float(np.median(gaps)) * 1.5 if len(gaps) else 1.5
    program = interpreter.run(parse(script) if isinstance(script, str) else script)
    missing = [n for n in context.params if n not in {p["name"] for p in program.params}]
    if missing and not context.check_only:
        raise ScriptError(f'The script has no parameter "{missing[0][:60]}".')
    return program


def check(script: str, params: Mapping[str, float] | None = None) -> Program:
    """Runs the script on a few made-up bars, which finds every mistake but missing data."""
    index = pd.bdate_range("2020-01-01", periods=8)
    walk = 100 + np.arange(24.0).reshape(8, 3) % 7
    return run(script, Context(index, bars_of(pd.DataFrame(walk, index)), {}, params or {}, check_only=True))
