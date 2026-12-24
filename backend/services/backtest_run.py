"""Loads the prices of a backtest and runs it off the event loop."""
import asyncio
import itertools
import time
from datetime import date, timedelta
from typing import Any

import numpy as np
import pandas as pd

from services import backtest, backtest_checks, backtest_rules, correlation, stats
from services.backtest_lang import Program, ScriptError, check

# Simulations keep a processor busy, and the other pages need one too.
_slots = asyncio.Semaphore(2)
MAX_CHECK_SECONDS = 20.0


def problem(error: ScriptError) -> dict[str, Any]:
    return {"reason": "script", "error": error.as_dict()}


def widest(script: str, params: dict[str, float], grid: dict[str, list[float]]) -> Program:
    """The checked script, with the history and series that any combination of `grid` needs."""
    end = time.monotonic() + MAX_CHECK_SECONDS
    program = check(script, params)
    for values in itertools.product(*grid.values()) if grid else ():
        if time.monotonic() > end:
            raise ScriptError("This takes too long. Try fewer combinations or a simpler script.")
        try:
            other = check(script, {**params, **dict(zip(grid, values))})
        except ScriptError:
            continue  # the sweep reports it
        program.lookback_days = max(program.lookback_days, other.lookback_days)
        program.volume |= other.volume
        program.series = list(dict.fromkeys([*program.series, *other.series]))
    return program


def loaded_from(start: date, program: Program) -> date:
    """The first day needed for the indicators to be ready on `start`."""
    return max(start, date(1900, 1, 1)) - timedelta(days=program.lookback_days)


async def execute(
    mode: str,
    tickers: list[str],
    script: str,
    params: dict[str, float],
    settings: backtest.Settings,
    start: date,
    end: date,
    benchmark: str | None,
    grid: dict[str, list[float]],
    base: str | None,
    rf: str | None,
    program: Program,
) -> tuple[dict[str, Any], bool]:
    """The result, and whether every ticker had data (so it is safe to cache)."""
    wanted = list(dict.fromkeys([*tickers, *program.series, *([benchmark] if benchmark else [])]))
    begin = loaded_from(start, program)
    prices, kinds = await correlation._shared_prices(wanted, begin, end, base)
    bills = await correlation._bills(begin, end, rf)
    volumes = await correlation.load_volumes(tickers, begin, end) if program.volume else None
    absent = [t for t in wanted if t not in prices.columns]
    complete = not absent and (bills is None or len(bills) > 0)
    unread = [t for t in program.series if t in absent]
    if unread:
        return {"reason": "no_series", "missing": unread}, False
    known_until = min(end, date.today())

    def work() -> dict[str, Any]:
        if mode == "stress":
            return backtest_checks.stress(
                prices, kinds, tickers, program.series, script, params, settings,
                start, known_until, bills, volumes,
            )
        market = backtest.build_market(prices, tickers, program.series, kinds, volumes)
        if mode == "sweep":
            return backtest_checks.sweep(
                market, script, params, grid, settings, start, known_until, bills
            )
        prepared, reason = backtest.prepare(market, script, params, start, known_until)
        if prepared is None:
            return {"reason": reason, "excluded": market.excluded,
                    "lookback_days": program.lookback_days}
        against = None
        if benchmark:
            empty = pd.Series(np.empty(0), pd.DatetimeIndex([]))
            against = (benchmark, prices[benchmark] if benchmark in prices.columns else empty)
            if not stats.is_investable(benchmark, kinds):
                against = (benchmark, empty)
        out = backtest.report(prepared, settings, bills, against, (start, known_until))
        out["rules"] = backtest_rules.activity(prepared, script, params)
        out["warnings"] += backtest_rules.explain(
            prepared, out["rules"], len(out["trades"]), out.pop("kept_out"), settings.allow_short
        )
        return out

    async with _slots:
        return await asyncio.to_thread(work), complete
