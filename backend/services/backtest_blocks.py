"""Turns a script back into the blocks of the strategy builder, where blocks can say the same.

Both a script and what the blocks compile to are reduced to one normal form: names replaced by
what they stand for, parameters by their values, left-out arguments by their defaults. Blocks are
only a proposal until their own script has the same form, which the page checks before using them.
"""
import ast
import hashlib
import inspect
import math
import operator
from collections.abc import Mapping
from typing import Any

from services.backtest_lang import _WINDOWED, _Interpreter, check, parse

MAX_SIZE = 20_000  # names used many times are written out in full each time
MAX_DEPTH = 60
_COMPARE = {ast.Gt: ">", ast.GtE: ">=", ast.Lt: "<", ast.LtE: "<=", ast.Eq: "==", ast.NotEq: "!="}
_MATH = {
    ast.Add: ("+", operator.add), ast.Sub: ("-", operator.sub),
    ast.Mult: ("*", operator.mul), ast.Div: ("/", operator.truediv),
}
_RULES = ("enter", "exit", "enter_short", "exit_short")
_STOPS = {"stop_loss": "loss", "trailing_stop": "trail", "take_profit": "gain"}
_CLOSE = ("name", "close")
_TURNED = {">": "<", ">=": "<=", "<": ">", "<=": ">="}


class NoBlocks(Exception):
    """Blocks cannot say this. The message tells the user what stands in the way."""


class _Form:
    """The normal form of a script: {function: arguments} for what it asks for."""

    def __init__(self, params: Mapping[str, float], holes: tuple[str, ...] = ()):
        self.params = params
        self.names: dict[str, tuple] = {hole: ("hole", hole) for hole in holes}
        self.size: dict[int, tuple[int, int]] = {}  # of each part: how many parts, how deep
        self.kept: list[tuple] = []  # keeps the ids in `size` from being used again
        self.calls: dict[str, tuple] = {}
        self.plots = False

    def make(self, *node: Any) -> tuple:
        parts = [self.size.get(id(part), (1, 1)) for part in node if isinstance(part, tuple)]
        size, depth = 1 + sum(s for s, _ in parts), 1 + max((d for _, d in parts), default=0)
        if size > MAX_SIZE or depth > MAX_DEPTH:
            raise NoBlocks("The script is too long for blocks.")
        self.size[id(node)] = size, depth
        self.kept.append(node)
        return node

    def number(self, value: float) -> tuple:
        if not math.isfinite(value):
            raise NoBlocks("A number in the script is too large for blocks.")
        return self.make("num", float(value) + 0.0)  # + 0.0 turns -0.0 into 0.0

    def run(self, tree: ast.Module) -> dict[str, tuple]:
        for line in tree.body:
            if isinstance(line, ast.Assign) and len(line.targets) == 1 and isinstance(line.targets[0], ast.Name):
                self.names[line.targets[0].id] = self.value(line.value)
            elif isinstance(line, ast.Expr) and isinstance(line.value, ast.Constant):
                continue
            elif isinstance(line, ast.Expr) and isinstance(line.value, ast.Call):
                _, name, *args = self.value(line.value)
                if name == "plot":  # only draws, so the result stays the same without it
                    self.plots = True
                    continue
                if name in _RULES and name in self.calls:  # any of the rules is enough
                    parts = [p for (a,) in (self.calls[name], args) for p in (a[1:] if a[0] == "or" else (a,))]
                    args = [self.make("or", *parts)]
                elif name in self.calls:
                    raise NoBlocks(f"{name}() is used more than once.")
                self.calls[name] = tuple(args)
            else:
                raise NoBlocks(f"Blocks have no match for line {line.lineno}.")
        self.defaults()
        return self.calls

    def defaults(self):
        """Leaves out what changes nothing."""
        usual = "monthly" if "target" in self.calls else "signal"
        if self.calls.get("rebalance") == (("str", usual), ("num", 0.0)):
            del self.calls["rebalance"]
        method = self.calls.get("allocate", (None,))[0]
        if method == ("str", "slots"):
            del self.calls["allocate"]
        elif method == ("str", "held"):
            self.calls["allocate"] = (method,)

    def value(self, node: ast.expr) -> tuple:
        if isinstance(node, ast.Constant):
            return self.make("str", node.value) if isinstance(node.value, str) else self.number(node.value)
        if isinstance(node, ast.Name):
            return self.names[node.id] if node.id in self.names else self.make("name", node.id)
        if isinstance(node, ast.BoolOp):
            word, parts = "and" if isinstance(node.op, ast.And) else "or", []
            for part in map(self.value, node.values):
                parts.extend(part[1:] if part[0] == word else [part])
            return self.make(word, *parts)
        if isinstance(node, ast.UnaryOp):
            inner = self.value(node.operand)
            if isinstance(node.op, ast.Not):
                return self.make("not", inner)
            if isinstance(node.op, ast.UAdd):
                return inner
            return self.number(-inner[1]) if inner[0] == "num" else self.make("neg", inner)
        if isinstance(node, ast.BinOp) and type(node.op) in _MATH:
            (sign, apply), left, right = _MATH[type(node.op)], self.value(node.left), self.value(node.right)
            if left[0] == right[0] == "num" and not (sign == "/" and right[1] == 0):
                return self.number(apply(left[1], right[1]))
            if sign == "*" and right[0] in ("num", "hole") and left[0] not in ("num", "hole"):
                left, right = right, left  # numbers first
            return self.make(sign, left, right)
        if isinstance(node, ast.Compare) and len(node.ops) == 1:
            sign, left, right = _COMPARE[type(node.ops[0])], self.value(node.left), self.value(node.comparators[0])
            if sign in _TURNED and _fixed(left) and not _fixed(right) and (
                left[0] == "num" or _sources(left) == _sources(right)  # else the days counted may differ
            ):  # 30 > rsi(x) is rsi(x) < 30
                sign, left, right = _TURNED[sign], right, left
            return self.make(sign, left, right)
        if isinstance(node, ast.Call):
            return self.call(node)
        raise NoBlocks(f'Blocks have no match for "{_short(ast.unparse(node))}".')

    def call(self, node: ast.Call) -> tuple:
        name = node.func.id
        args = [self.value(a) for a in node.args]
        named = {k.arg: self.value(k.value) for k in node.keywords}
        if name == "param":
            title = (args[0] if args else named["name"])[1].strip()[:60]
            default = args[1] if len(args) > 1 else named["default"]
            return self.number(self.params[title]) if title in self.params else default
        if name in _WINDOWED:
            order: list[tuple[str, Any]] = [(n, None) for n in (("x", "y", "n") if _WINDOWED[name][0] == 2 else ("x", "n"))]
        elif hasattr(_Interpreter, f"_fn_{name}"):
            signature = inspect.signature(getattr(_Interpreter, f"_fn_{name}")).parameters.values()
            if any(p.kind is p.VAR_POSITIONAL for p in signature):
                if named:
                    raise NoBlocks(f"Blocks have no match for {name}() with named values.")
                return self.make("call", name, *args)
            order = [(p.name, p.default) for p in signature][1:]
        else:  # month(), abs(x) and the like
            return self.make("call", name, *args, *named.values())
        if name in ("series", "is_asset"):
            args = [
                self.make("str", a[1].strip()) if a[0] == "str" else a for a in (*args, *named.values())
            ]
            return self.make("call", name, *args)
        values = args + [None] * (len(order) - len(args))
        for i, (argument, default) in enumerate(order):
            if argument in named:
                values[i] = named[argument]
            elif values[i] is None and isinstance(default, (int, float)):
                values[i] = self.number(default)
        return self.make("call", name, *(v for v in values if v is not None))


def _fixed(node: tuple) -> bool:
    """Whether this is what a value is compared with: a number, or a number of times something."""
    return node[0] == "num" or (node[0] == "*" and node[1][0] == "num")


def _sources(node: tuple) -> set[tuple]:
    """The data a value is made of: close, volume and other tickers."""
    if node[0] == "name" or node[:2] == ("call", "series"):
        return {node}
    return set().union(*(_sources(part) for part in node if isinstance(part, tuple)))


def _short(text: str) -> str:
    return text if len(text) <= 60 else text[:57] + "..."


def _text(node: tuple) -> str:
    """The normal form as script text that means the same."""
    kind, *parts = node
    if kind == "num":
        short = f"{parts[0]:g}"
        return short if float(short) == parts[0] else repr(parts[0])
    if kind == "str":
        return f'"{parts[0]}"'
    if kind == "name":
        return parts[0]
    if kind == "call":
        return f"{parts[0]}({', '.join(map(_text, parts[1:]))})"

    def inner(part: tuple) -> str:
        return _text(part) if part[0] in ("num", "str", "name", "call") else f"({_text(part)})"

    if kind in ("not", "neg"):
        return ("not " if kind == "not" else "-") + inner(parts[0])
    if kind in _COMPARE.values():  # sums may stand beside a comparison without brackets
        return f" {kind} ".join(
            _text(p) if p[0] in ("+", "-", "*", "/", "neg") else inner(p) for p in parts
        )
    return f" {kind} ".join(map(inner, parts))


def _fail(node: tuple):
    raise NoBlocks(f'Blocks have no match for "{_short(_text(node))}".')


def _match(pattern: Any, node: Any, found: dict[str, Any]) -> bool:
    """Whether the node is the pattern, with what stands in its holes put in `found`."""
    if not isinstance(pattern, tuple):
        return pattern == node
    if pattern[0] == "hole":
        return found.setdefault(pattern[1], node) == node
    return (
        isinstance(node, tuple) and len(node) == len(pattern)
        and all(_match(p, n, found) for p, n in zip(pattern, node))
    )


def _pattern(script: str, *holes: str) -> tuple:
    return _Form({}, holes).run(ast.parse(script))["target"][0]


_EVEN = "normalize(where(known(close), 1, 0))"
_EQUAL = _pattern(f"target({_EVEN})")
_INVERSE = _pattern(
    "vol = volatility(close, n)\ntarget(normalize(where(vol > 0, 1 / vol, 0)))", "n"
)
_FIXED_VOL = _pattern(
    "vol = volatility(close, n)\n"
    f"target({_EVEN} * clip(where(vol > 0, aim / vol, 0), 0, 1))", "n", "aim"
)
_PICKED = _pattern("target(normalize(where(picked, 1, 0)))", "picked")
_FILTERED = _pattern("target(where(rule, 1, 0) / keep)", "rule", "keep")
_PAIR = _pattern(
    """
z = zscore(log(series(a)) - log(series(b)), window)
b_long = bars_since(z < below)
b_short = bars_since(z > above)
b_exit = bars_since(abs(z) < near)
long_age = where(known(b_long), b_long, 1000000)
short_age = where(known(b_short), b_short, 1000000)
exit_age = where(known(b_exit), b_exit, 1000000)
long_a = known(b_long) and (long_age < exit_age) and (long_age < short_age)
short_a = known(b_short) and (short_age < exit_age) and (short_age < long_age)
side_a = where(long_a, 1, where(short_a, -1, 0))
target(where(is_asset(a), side_a * leg, 0) + where(is_asset(b), -side_a * leg, 0))
""", "a", "b", "window", "below", "above", "near", "leg",
)


def _num(node: tuple) -> float:
    if node[0] != "num":
        _fail(node)
    value = node[1]
    return int(value) if value == int(value) else value


class _Blocks:
    def __init__(self):
        self.count = 0

    def id(self) -> str:
        self.count += 1
        return f"s{self.count}"

    def source(self, node: tuple) -> str | None:
        """The ticker of a price, or None for the price of each asset."""
        if node == _CLOSE:
            return None
        if node[:2] == ("call", "series"):
            return node[2][1]
        raise NoBlocks(f'Blocks apply indicators to prices only, not to "{_short(_text(node))}".')

    def operand(self, node: tuple) -> dict[str, Any]:
        if node[0] == "num":
            return {"kind": "number", "value": _num(node)}
        if node == ("name", "volume"):
            return {"kind": "volume"}
        if node == _CLOSE or node[:2] == ("call", "series"):
            return {"kind": "price", "ticker": self.source(node)}
        if node[0] != "call":
            _fail(node)
        name, args = node[1], node[2:]
        if name in ("month", "weekday"):
            return {"kind": name}
        if name == "lag" and args[1] == ("num", 1.0) and args[0][:2] in (("call", "highest"), ("call", "lowest")):
            _, kind, x, n = args[0]
            return {"kind": kind, "n": _num(n), "ticker": self.source(x)}
        if name in ("highest", "lowest"):
            raise NoBlocks(f"The {name} block leaves out today: write lag({name}(x, n), 1).")
        if name == "sma" and args[0] == ("name", "volume"):
            return {"kind": "volume_sma", "n": _num(args[1])}
        if name == "rank" and args[0][:3] == ("call", "roc", _CLOSE):
            return {"kind": "rank_roc", "n": _num(args[0][3])}
        if name in ("macd", "macd_signal"):
            if args[1:3] != (("num", 12.0), ("num", 26.0)):
                raise NoBlocks("The MACD block always uses 12 and 26 bars.")
            out = {"kind": name, "ticker": self.source(args[0])}
            return {**out, "n": _num(args[3])} if name == "macd_signal" else out
        if name == "bollinger":
            width = _num(args[2])
            kind = "bollinger_upper" if width > 0 else "bollinger_lower"
            return {"kind": kind, "n": _num(args[1]), "value": abs(width), "ticker": self.source(args[0])}
        if name in ("sma", "ema", "lag", "roc", "rsi", "volatility", "zscore", "drawdown", "percentile", "slope") and len(args) == 2:
            return {"kind": name, "n": _num(args[1]), "ticker": self.source(args[0])}
        _fail(node)

    def condition(self, node: tuple, days: int | None = None) -> dict[str, Any]:
        if node[0] in (">", ">=", "<", "<="):
            op, left, right = node
        elif node[0] == "call" and node[1] in ("crosses_above", "crosses_below"):
            _, op, left, right = node
        elif node[:2] in (("call", "every"), ("call", "any_in")) and days is None:
            out = self.condition(node[2], _num(node[3]))
            return {**out, "within": True} if node[1] == "any_in" and "days" in out else out
        else:
            _fail(node)
        times = None
        if right[0] == "*" and right[1][0] == "num" and right[2] not in (("call", "month"), ("call", "weekday")):
            times, right = _num(right[1]), right[2]
            if times <= 0:
                raise NoBlocks("Blocks can only multiply by a number above 0.")
        out = {"id": self.id(), "type": "condition", "left": self.operand(left), "op": op, "right": self.operand(right)}
        if times is not None:
            out["times"] = times
        return {**out, "days": days} if days else out

    def group(self, node: tuple) -> dict[str, Any]:
        out = {"id": self.id(), "type": "group", "join": "all"}
        if node[0] == "not":
            inner = self.group(node[1])
            if "negate" not in inner:
                return {**inner, "negate": True}
            return {**out, "negate": True, "items": [inner]}
        if node[0] not in ("and", "or"):
            return {**out, "items": [self.condition(node)]}
        items = [self.group(n) if n[0] in ("and", "or", "not") else self.condition(n) for n in node[1:]]
        return {**out, "join": "all" if node[0] == "and" else "any", "items": items}

    def stops(self, calls: dict[str, tuple]) -> dict[str, Any]:
        out: dict[str, Any] = {"loss": 0, "trail": 0, "gain": 0, "days": 0}
        for name, key in _STOPS.items():
            if name not in calls:
                continue
            (x,), found = calls[name], {}
            daily = ("call", "stdev", ("call", "returns", _CLOSE), ("hole", "n"))
            if _match(("*", ("hole", "times"), daily), x, found):
                out |= {key: _num(found["times"]), f"{key}Unit": "vol", f"{key}Window": _num(found["n"])}
            else:
                out |= {key: _num(x), f"{key}Unit": "pct"}
        if "max_hold" in calls:
            out["days"] = _num(calls["max_hold"][0])
        return out

    def weights(self, node: tuple) -> dict[str, float] | None:
        out: dict[str, float] = {}
        while node[:2] == ("call", "where") and node[2][:2] == ("call", "is_asset"):
            ticker = node[2][2][1]
            if ticker in out:
                return None
            out[ticker] = float(f"{_num(node[3]) * 100:.10g}")
            node = node[4]
        return out if out and node == ("num", 0.0) else None

    def target(self, node: tuple, out: dict[str, Any]):
        found: dict[str, Any] = {}

        def holds(pattern: tuple) -> bool:
            found.clear()
            return _match(pattern, node, found)

        if holds(_EQUAL):
            out |= {"style": "mix"}
        elif holds(_INVERSE):
            out |= {"style": "mix", "mix": {**out["mix"], "method": "inverse_volatility", "n": _num(found["n"])}}
        elif holds(_FIXED_VOL):
            out |= {"style": "mix", "mix": {"method": "fixed_volatility", "n": _num(found["n"]), "volatility": _num(found["aim"])}}
        elif holds(_PAIR) and found["below"][0] == "num" and _num(found["below"]) == -_num(found["above"]):
            out |= {"style": "pair", "pair": {
                "assetA": found["a"][1], "assetB": found["b"][1], "window": _num(found["window"]),
                "entryZ": _num(found["above"]), "exitZ": _num(found["near"]),
                "legPct": float(f"{_num(found['leg']) * 100:.10g}"),
            }}
        elif holds(_PICKED) and found["picked"][:2] in (("call", "top"), ("call", "bottom")):
            out |= {"style": "rotation", "rotation": self.rotation(found["picked"], None)}
        elif holds(_FILTERED) and found["rule"][0] == "and" and found["rule"][1][:2] in (("call", "top"), ("call", "bottom")):
            _, picked, *rest = found["rule"]
            if picked[3] != found["keep"]:
                _fail(node)
            rule = rest[0] if len(rest) == 1 else ("and", *rest)
            out |= {"style": "rotation", "rotation": self.rotation(picked, rule)}
        elif weights := self.weights(node):
            out |= {"style": "mix", "mix": {**out["mix"], "method": "own_weights", "weights": weights}}
        else:
            raise NoBlocks("Blocks have no match for this target().")

    def rotation(self, picked: tuple, rule: tuple | None) -> dict[str, Any]:
        _, name, score, keep = picked
        return {
            "score": self.operand(score), "keep": _num(keep),
            "order": "highest" if name == "top" else "lowest",
            "onlyIf": self.group(rule) if rule else None,
        }

    def strategy(self, calls: dict[str, tuple]) -> dict[str, Any]:
        empty = {"id": self.id(), "type": "group", "join": "all", "items": []}
        when, drift = calls.get("rebalance", (None, ("num", 0.0)))
        out: dict[str, Any] = {
            "version": 1, "style": "rules", "enter": empty, "exit": None, "short": None,
            "size": {"method": "slots", "n": 60}, "limit": None,
            "rotation": {"score": {"kind": "roc", "n": 126, "ticker": None}, "keep": 2, "order": "highest", "onlyIf": None},
            "mix": {"method": "equal", "n": 60, "volatility": 0.12},
            "rebalance": when[1] if when else "monthly" if "target" in calls else "signal",
            "rebalanceDrift": _num(drift), "stops": self.stops(calls),
        }
        if "target" in calls:
            self.target(calls["target"][0], out)
            return out
        if "enter" not in calls:
            raise NoBlocks("Blocks need an enter() rule.")
        out["enter"] = self.group(calls["enter"][0])
        if "exit" in calls:
            out["exit"] = self.group(calls["exit"][0])
        if "enter_short" in calls:
            leave = calls.get("exit_short")
            out["short"] = {"enter": self.group(calls["enter_short"][0]), "exit": self.group(leave[0]) if leave else None}
        if "allocate" in calls:
            method, *n = calls["allocate"]
            out["size"] = {"method": method[1], "n": _num(n[0]) if n else 60}
        if "max_positions" in calls:
            count, *by = calls["max_positions"]
            out["limit"] = {"count": _num(count), "by": self.operand(by[0]) if by else None}
        return out


def to_blocks(script: str, params: Mapping[str, float] | None = None) -> dict[str, Any]:
    """The blocks for a script, or why there are none, and a mark that is equal for two scripts
    that ask for the same. Raises ScriptError when the script itself has a mistake."""
    program = check(script, params)
    mark = None
    try:
        form = _Form(params or {})
        calls = form.run(parse(script))
        # A plot or an unused series changes no rule, but how much data is loaded and needed.
        needs = program.lookback_days, sorted(program.series)
        mark = hashlib.sha256(repr((sorted(calls.items()), needs)).encode()).hexdigest()
        return {"blocks": _Blocks().strategy(calls), "reason": None, "mark": mark, "plots": form.plots}
    except NoBlocks as no:
        return {"blocks": None, "reason": str(no), "mark": mark, "plots": False}
