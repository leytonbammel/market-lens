"""Does a backtest hold up? Parameter sweeps, walk-forward tests and changed assumptions."""
import itertools
import time
from collections.abc import Mapping
from dataclasses import replace
from datetime import date
from typing import Any

import numpy as np
import pandas as pd
from scipy.stats import norm

from services import stats
from services.backtest import (
    HOLD_SCRIPT, MIN_RETURNS, Market, Settings, _line, _trade_summary, build_market, measure,
    prepare, schedule_of, simulate,
)
from services.backtest_lang import Context, ScriptError, parse, run

MAX_COMBINATIONS = 144
MAX_COST = 0.16  # a share of the traded value; beyond it a multiple of the costs says nothing
MAX_SECONDS = 45.0
FOLDS = 5
OVERFIT_BLOCKS = 8


class _Clock:
    def __init__(self):
        self.end = time.monotonic() + MAX_SECONDS

    def check(self):
        if time.monotonic() > self.end:
            raise ScriptError(
                "This takes too long. Try fewer combinations, fewer assets or a shorter range."
            )


def _summary(
    line: pd.Series, trades: list, risk_free: stats.RiskFree, capital: float
) -> dict[str, Any]:
    full = measure(line, risk_free, capital)
    keys = ("total_return", "ann_return", "ann_vol", "sharpe", "max_drawdown")
    return {k: full[k] for k in keys} | {"trades": _trade_summary(trades)["closed"]}


def _daily_sharpe(returns: np.ndarray) -> np.ndarray:
    """Mean over deviation of each row; rows that never move are 0."""
    spread = returns.std(axis=1, ddof=1)
    return np.where(spread > stats._EPS, returns.mean(axis=1) / np.where(spread > 0, spread, 1), 0)


def overfit_share(returns: np.ndarray) -> float | None:
    """How often the best combination of one half of the history is below the median in the other.

    The history is cut into blocks, and every way to make two halves of them is tried (Bailey et
    al., "The Probability of Backtest Overfitting"). 0.5 is what choosing at random gives.
    """
    distinct = np.unique(np.round(returns, 10), axis=0)
    if len(distinct) < 4 or returns.shape[1] < OVERFIT_BLOCKS * MIN_RETURNS:
        return None
    blocks = np.array_split(np.arange(distinct.shape[1]), OVERFIT_BLOCKS)
    below = []
    for half in itertools.combinations(range(OVERFIT_BLOCKS), OVERFIT_BLOCKS // 2):
        inside = np.concatenate([blocks[b] for b in half])
        outside = np.concatenate([blocks[b] for b in range(OVERFIT_BLOCKS) if b not in half])
        best = int(np.argmax(_daily_sharpe(distinct[:, inside])))
        later = _daily_sharpe(distinct[:, outside])
        lower = (later < later[best]).sum() + ((later == later[best]).sum() - 1) / 2
        share = lower / (len(later) - 1)
        below.append(0.5 if abs(share - 0.5) < 1e-9 else float(share < 0.5))
    return float(np.mean(below))


def _luck(sharpes: list[float]) -> float | None:
    """The best Sharpe ratio to expect from this many tries if none had any merit."""
    tries = len(sharpes)
    if tries < 4:
        return None
    gamma = 0.5772156649
    top = (1 - gamma) * norm.ppf(1 - 1 / tries) + gamma * norm.ppf(1 - 1 / (tries * np.e))
    return float(np.std(sharpes, ddof=1) * top)


def _walk_forward(
    returns: np.ndarray, combos: list[dict[str, float]], index: pd.DatetimeIndex,
    hold: pd.Series, risk_free: stats.RiskFree,
) -> dict[str, Any] | None:
    """Picks the best combination on the past, uses it on the next stretch, and repeats.

    `returns` has a row per combination and a column per day after the first. A switch between
    combinations is taken to be free.
    """
    size = returns.shape[1]
    begin = size * 2 // 5
    if len(combos) < 2 or (size - begin) // FOLDS < MIN_RETURNS or begin < 3 * MIN_RETURNS:
        return None
    edges = np.linspace(begin, size, FOLDS + 1).astype(int)
    parts, folds = [], []
    for a, b in zip(edges, edges[1:]):
        best = int(np.argmax(_daily_sharpe(returns[:, :a])))
        parts.append(returns[best, a:b])
        tested = pd.Series(np.concatenate([[1], np.cumprod(1 + returns[best, a:b])]), index[a : b + 1])
        folds.append(
            {
                "start": index[a].strftime("%Y-%m-%d"),
                "end": index[b].strftime("%Y-%m-%d"),
                "params": combos[best],
                "total_return": stats._num(tested.iloc[-1] - 1, 6),
                "sharpe": measure(tested, risk_free)["sharpe"],
                "hold_return": stats._num(hold.iloc[b] / hold.iloc[a] - 1, 6),
            }
        )
    chained = np.concatenate([[1], np.cumprod(1 + np.concatenate(parts))])
    line = pd.Series(chained, index[begin:])
    held = hold.iloc[begin:] / hold.iloc[begin]
    return {
        "folds": folds,
        "dates": stats._dates(line.index),
        "values": [stats._num(v * 100) for v in line],
        "hold_values": [stats._num(v * 100) for v in held],
        "metrics": measure(line, risk_free),
        "hold_metrics": measure(held, risk_free),
    }


def sweep(
    market: Market, script: str, params: Mapping[str, float], grid: Mapping[str, list[float]],
    settings: Settings, start: date, end: date, bills: pd.Series | None,
) -> dict[str, Any]:
    """The strategy with every combination of the values in `grid`, over the same days."""
    clock, tree, risk_free = _Clock(), parse(script), stats.RiskFree(bills)
    combos = [dict(zip(grid, values)) for values in itertools.product(*grid.values())]
    # Only the bounds are kept: the rules of 144 combinations would fill the memory.
    bounds, errors, mistake = [], [], None
    for combo in combos:
        clock.check()
        try:
            prepared, reason = prepare(market, tree, {**params, **combo}, start, end)
        except ScriptError as exc:  # such as a fast average of 0 days
            prepared, reason, mistake = None, exc.message, mistake or exc
        bounds.append((prepared.first, prepared.last) if prepared else None)
        errors.append(reason)
    usable = [b for b in bounds if b]
    if not usable:
        if mistake:
            raise mistake
        return {"reason": errors[0] or "warm_up"}
    # The same days for all, or the longest warm-up would be compared with a different market.
    first, last = max(b[0] for b in usable), usable[0][1]
    cells, rows, index = [], [], None
    for combo, bound, error in zip(combos, bounds, errors):
        clock.check()
        if bound is None:
            cells.append({"params": combo, "error": error})
            continue
        prepared, _ = prepare(market, tree, {**params, **combo}, start, end)
        result = simulate(market, prepared.program, settings, first, last, bills)
        index = result.index
        cells.append({"params": combo, "error": None, **_summary(_line(result), result.trades, risk_free, settings.capital)})
        equity = result.growth
        rows.append(equity[1:] / np.where(equity[:-1] > 0, equity[:-1], 1) - 1)
        rows[-1][equity[:-1] <= 0] = 0.0
    returns = np.array(rows)
    program = run(HOLD_SCRIPT, Context(market.index, market.close, {}))
    held = simulate(market, program, replace(settings, delay=0, max_leverage=1.0), first, last, bills)
    hold = _line(held)
    ran = [c["params"] for c in cells if c["error"] is None]
    luck = _luck([c["sharpe"] for c in cells if c.get("sharpe") is not None])
    return {
        "reason": None,
        "start": index[0].strftime("%Y-%m-%d"),
        "end": index[-1].strftime("%Y-%m-%d"),
        "grid": {name: list(values) for name, values in grid.items()},
        "cells": cells,
        "hold": _summary(hold, held.trades, risk_free, settings.capital),
        "overfit_share": stats._num(overfit_share(returns)),
        "luck_sharpe": stats._num(luck),
        "walk_forward": _walk_forward(returns, ran, index, hold, risk_free),
    }


def stress(
    prices: pd.DataFrame, kinds: stats.Kinds | None, tickers: list[str], others: list[str],
    script: str, params: Mapping[str, float], settings: Settings,
    start: date, end: date, bills: pd.Series | None, volumes: pd.DataFrame | None = None,
) -> dict[str, Any]:
    """The same strategy under less convenient assumptions."""
    clock, tree, risk_free = _Clock(), parse(script), stats.RiskFree(bills)
    market = build_market(prices, tickers, others, kinds, volumes)
    prepared, reason = prepare(market, tree, params, start, end)
    if prepared is None:
        return {"reason": reason}

    def outcome(where: Market, how: Settings, first: int, last: int, program=None):
        clock.check()
        result = simulate(where, program or prepared.program, how, first, last, bills)
        return _summary(_line(result), result.trades, risk_free, settings.capital)

    base = outcome(market, settings, prepared.first, prepared.last)
    groups: list[dict[str, Any]] = []

    def add(name: str, rows: list[tuple[str, dict[str, Any]]]):
        if rows:
            groups.append({"id": name, "rows": [{"label": label, **row} for label, row in rows]})

    first, last = prepared.first, prepared.last
    # Without costs there is nothing to multiply, so a usual amount is tried instead.
    own = {t: c for t, c in settings.asset_costs.items() if t in market.tickers}
    known = settings.fee + settings.slippage + settings.fixed_fee + sum(own.values()) > 0
    usual = settings if known else replace(settings, fee=0.0005, slippage=0.0005, asset_costs={})
    costs = [("No costs", 0.0)] if known else [("0.1% per trade", 1.0)]
    costs += [("2× the costs", 2.0), ("5× the costs", 5.0)] if known else [("0.5% per trade", 5.0)]
    add("costs", [
        (label, outcome(market, replace(
            usual, fee=usual.fee * k, slippage=usual.slippage * k,
            fixed_fee=usual.fixed_fee * k,
            asset_costs={t: c * k for t, c in usual.asset_costs.items()},
        ), first, last))
        for label, k in costs
        if k * max([usual.fee + usual.slippage, *own.values()]) <= MAX_COST or k <= 1
    ])
    add("delay", [
        (f"{n} day{'s' if n > 1 else ''} later", outcome(market, replace(settings, delay=n), first, last))
        for n in (1, 2, 5)
    ])
    every = {"weekly": (1, 2, 3), "monthly": (5, 10, 15), "quarterly": (10, 21, 42),
             "yearly": (21, 63, 126)}.get(schedule_of(prepared.program), ())
    add("schedule", [
        (f"{n} trading day{'s' if n > 1 else ''} into the period",
         outcome(market, replace(settings, offset=n), first, last))
        for n in every
    ])
    middle = [int(r) for r in np.linspace(first, last, 4)]
    if (market.index[last] - market.index[first]).days >= 3 * stats.MIN_ANNUALISE_DAYS:
        add("period", [
            (f"{market.index[a]:%b %Y} to {market.index[b]:%b %Y}", outcome(market, settings, a, b))
            for a, b in zip(middle, middle[1:])
        ])
    if 2 <= len(market.tickers) <= 12:
        rows = []
        for ticker in market.tickers:
            clock.check()
            fewer = build_market(prices, [t for t in market.tickers if t != ticker], others, kinds, volumes)
            try:
                without, _ = prepare(fewer, tree, params, start, end)
            except ScriptError:
                continue
            if without:
                rows.append((f"Without {ticker}", outcome(
                    fewer, settings, without.first, without.last, without.program)))
        add("assets", rows)
    return {"reason": None, "base": base, "groups": groups}
