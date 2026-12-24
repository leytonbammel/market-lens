"""How often each rule of a strategy was true, and why it hardly traded."""
from collections.abc import Mapping
from dataclasses import replace
from typing import Any

import numpy as np

from services import stats
from services.backtest import Prepared
from services.backtest_blocks import NoBlocks, _Form, _text
from services.backtest_lang import Context, ScriptError, Val, parse, run

RULES = ("enter", "exit", "enter_short", "exit_short")
MAX_PARTS = 8
WAITING_SHARE = 0.2  # of the days an asset traded, before it is worth a warning
_LONG = 60


def activity(prepared: Prepared, script: str, params: Mapping[str, float]) -> list[dict[str, Any]]:
    """For every rule the share of an asset's trading days on which it was true, and the same for
    each condition it joins with `and` or `or`. Conditions are left out where a script is too
    unusual to take apart."""
    market, program = prepared.market, prepared.program
    rows = np.arange(prepared.first, prepared.last + 1)
    traded = market.close.bars.mask[rows]
    context = Context(market.index, market.close, market.series, {}, tuple(market.tickers), market.volume)

    def share(value: Val) -> float | None:
        return stats._num(float((value.data[rows][traded] == 1).mean())) if traded.any() else None

    try:
        calls = _Form(params).run(parse(script))
    except NoBlocks:
        calls = {}
    result = []
    for name in RULES:
        rule = getattr(program, name)
        if rule is None:
            continue
        join, parts = None, []
        whole = calls.get(name, ((None,),))[0]
        if whole[0] in ("and", "or") and len(whole) - 1 <= MAX_PARTS:
            join = whole[0]
            try:
                for part in whole[1:]:
                    value = run(f"enter({_text(part)})", context).enter
                    parts.append({"text": _text(part), "share": share(value)})
            except ScriptError:
                join, parts = None, []
        result.append({"rule": name, "share": share(rule), "join": join, "parts": parts})
    return result


def _percent(share: float | None) -> str:
    if share is None:
        return "an unknown part"
    return "0%" if share == 0 else "under 1%" if share < 0.01 else f"{share:.0%}"


def explain(prepared: Prepared, rules: list[dict[str, Any]], trades: int, kept_out: int) -> list[str]:
    """Warnings for a strategy that did nothing, or much less than its rules suggest."""
    market, program = prepared.market, prepared.program
    rows = np.arange(prepared.first, prepared.last + 1)
    traded = market.close.bars.mask[rows]
    entries = [r for r in rules if r["rule"] in ("enter", "enter_short")]
    if entries and not trades and not any(r["share"] for r in entries):
        text = "The entry rule was never true in this period, so nothing was held."
        for rule in entries:
            if rule["join"] == "and":
                each = "; ".join(
                    f"{p['text'] if len(p['text']) <= _LONG else p['text'][: _LONG - 3] + '...'}: "
                    f"{_percent(p['share'])}" for p in rule["parts"]
                )
                text += f" Its conditions were never true together. How often each was true: {each}."
                break
        return [text]
    if not trades and program.enter is not None and program.exit is not None:
        enter, leave = (v.data[rows][traded] == 1 for v in (program.enter, program.exit))
        if enter.any() and leave[enter].all():
            return [
                "Whenever the entry rule was true the exit rule was true as well, and exit comes "
                "first, so nothing was held."
            ]
    days = int(traded.sum())
    if days and kept_out / days >= WAITING_SHARE:
        return [
            "After a stop, a profit target or a holding limit, an asset waits until the entry rule "
            f"has been false once. Here it stayed true, so assets waited {kept_out / days:.0%} of the "
            "time. An entry rule that switches off now and then, such as crosses_above(), avoids this."
        ]
    return []
