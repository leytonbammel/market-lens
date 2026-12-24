"""When a strategy helped, how often, and whether its timing beat chance. Pure functions."""
from typing import Any

import numpy as np
import pandas as pd

from services import stats

FALLS = 5
MIN_FALL = 0.05
SHIFTS = 1000
MIN_TIMING_DAYS = 250
YEAR = pd.DateOffset(years=1)
TREND_DAYS = 200
CALM_DAYS = 21
MIN_CONDITION_DAYS = 60
MIN_CONCENTRATION_DAYS = 500  # with fewer, 20 days are too large a part of the test
FEW_DAYS = (5, 10, 20)
FEW_TRADES = (1, 3, 5)
MIN_TRADES = 20
AFTER_BARS = 20
MIN_AFTER = 5


def falls(hold: pd.Series, line: pd.Series) -> list[dict[str, Any]]:
    """The deepest falls of holding everything, and what the strategy did from top to bottom."""
    values = hold.to_numpy()
    tops = np.flatnonzero(values >= np.maximum.accumulate(values))
    ends = np.append(tops[1:], len(values))
    found = []
    for top, end in zip(tops, ends):
        if end - top < 2:
            continue
        low = top + int(np.argmin(values[top:end]))
        depth = values[low] / values[top] - 1
        if depth > -MIN_FALL:
            continue
        found.append((depth, top, low, end))
    result = []
    for depth, top, low, end in sorted(found)[:FALLS]:
        own = line.to_numpy()[top:end]
        result.append(
            {
                "start": hold.index[top].strftime("%Y-%m-%d"),
                "low": hold.index[low].strftime("%Y-%m-%d"),
                "end": hold.index[end].strftime("%Y-%m-%d") if end < len(values) else None,
                "hold": stats._num(depth, 6),
                "strategy": stats._num(own[low - top] / own[0] - 1, 6) if own[0] > 0 else None,
                "strategy_worst": stats._num((own / np.maximum.accumulate(own)).min() - 1, 6)
                if own[0] > 0 else None,
            }
        )
    return result


def rolling_year(line: pd.Series, hold: pd.Series) -> dict[str, Any] | None:
    """Returns over every one-year stretch, for someone who began on a random day."""
    starts = line.index[line.index + YEAR <= line.index[-1]]
    if len(starts) < stats.MIN_OBSERVATIONS or (line <= 0).any():
        return None
    ends = line.index.searchsorted(starts + YEAR, side="right") - 1

    def moves(s: pd.Series) -> np.ndarray:
        return s.to_numpy()[ends] / s.to_numpy()[: len(starts)] - 1

    own, other = moves(line), moves(hold)
    step = max(1, len(starts) // 500)
    # Counted from the end, so that the latest year is always shown.
    shown = np.arange(len(starts) - 1, -1, -step)[::-1]

    def summary(m: np.ndarray) -> dict[str, float | None]:
        low, middle, high = np.percentile(m, [0, 50, 100])
        return {
            "worst": stats._num(low, 6), "median": stats._num(middle, 6),
            "best": stats._num(high, 6), "loss_share": stats._num(float((m < 0).mean())),
        }

    return {
        "dates": stats._dates(line.index[ends[shown]]),
        "strategy": [stats._num(v, 6) for v in own[shown]],
        "hold": [stats._num(v, 6) for v in other[shown]],
        "summary": {"strategy": summary(own), "hold": summary(other)},
        "ahead_share": stats._num(float((own > other).mean())),
    }


def conditions(line: pd.Series, hold: pd.Series) -> list[dict[str, Any]] | None:
    """Results split by the state of the market, which is holding everything.

    Each day is sorted by what was known at the close before it: whether holding stood above its
    average of 200 days, and whether its last 21 days were calmer than usual until then.
    """
    if (line <= 0).any() or (hold <= 0).any():
        return None
    level = hold.to_numpy()
    moves = pd.Series(np.log(level[1:] / level[:-1]), hold.index[1:])
    own = np.log(line.to_numpy()[1:] / line.to_numpy()[:-1])
    trend = (hold / hold.rolling(TREND_DAYS).mean() - 1).to_numpy()[:-1]
    swing = moves.rolling(CALM_DAYS).std()
    calm = (swing - swing.expanding(TREND_DAYS).median()).reindex(hold.index).to_numpy()[:-1]
    days = np.diff(hold.index.to_numpy()) / np.timedelta64(1, "D")
    result = []
    for name, chosen in (
        ("rising", trend > 0), ("falling", trend <= 0),
        ("calm", calm <= 0), ("turbulent", calm > 0),
    ):
        count = int(chosen.sum())
        years = days[chosen].sum() / 365.25
        enough = count >= MIN_CONDITION_DAYS

        def yearly(values: np.ndarray) -> float | None:
            return stats._num(np.expm1(values[chosen].sum() / years), 6) if enough else None

        known = ~np.isnan(trend if name in ("rising", "falling") else calm)
        result.append(
            {
                "id": name, "days": count,
                "share": stats._num(count / known.sum()) if known.any() else None,
                "strategy": yearly(own), "hold": yearly(moves.to_numpy()),
            }
        )
    return result if any(r["strategy"] is not None for r in result) else None


def concentration(
    line: pd.Series, hold: pd.Series, trades: list[dict[str, Any]]
) -> dict[str, Any] | None:
    """How much of the result came from a few days and a few trades.

    `days`: yearly returns as if the best, or the worst, days had not moved. Each line leaves out
    its own days. `trades`: the profit of all trades, open ones too, and of the best few.
    """
    if (line <= 0).any() or (hold <= 0).any() or len(line) <= MIN_CONCENTRATION_DAYS:
        return None
    years = (line.index[-1] - line.index[0]).days / 365.25
    moves = [np.sort(np.diff(np.log(s.to_numpy()))) for s in (line, hold)]

    def yearly(change: np.ndarray, best: int = 0, worst: int = 0) -> float | None:
        return stats._num(np.expm1(change[worst : len(change) - best].sum() / years), 6)

    names = ("strategy", "hold")
    rows = [
        {
            "count": count,
            "without_best": {name: yearly(m, best=count) for name, m in zip(names, moves)},
            "without_worst": {name: yearly(m, worst=count) for name, m in zip(names, moves)},
        }
        for count in (0, *FEW_DAYS)
    ]
    profits = sorted((t["pnl"] for t in trades), reverse=True)
    few = None
    if len(profits) >= MIN_TRADES:
        few = {
            "count": len(profits), "profit": stats._num(sum(profits), 2),
            "best": [{"count": n, "profit": stats._num(sum(profits[:n]), 2)} for n in FEW_TRADES],
        }
    return {"days": rows, "trades": few}


def timing(
    weights: np.ndarray, prices: np.ndarray, seed: int = 11, years: float | None = None
) -> dict[str, Any] | None:
    """Whether the days on which the assets were held were better than others.

    The weights are slid along the calendar by a random distance, wrapping round. Each slide
    holds as much, as long and as spread out as the strategy, but at unrelated times.
    Costs are the same for all, so they are left out.
    """
    held = np.abs(weights).max(axis=0) > 1e-6
    weights, prices = weights[:, held], prices[:, held]
    days = len(weights) - 1
    if days < MIN_TIMING_DAYS or not held.any() or np.isnan(prices).any():
        return None
    if np.abs(weights[1:] - weights[1:].mean(axis=0)).sum(axis=1).mean() < 0.02:
        return None  # always the same mix: there is no timing to judge
    moves = prices[1:] / prices[:-1] - 1
    before = weights[:-1]
    rng = np.random.default_rng(seed)
    room = np.arange(21, days - 20)
    count = min(SHIFTS, len(room), max(200, 40_000_000 // (days * weights.shape[1])))
    shifts = rng.choice(room, count, replace=False)

    def growth(w: np.ndarray) -> float:
        return float(np.log1p(np.maximum((w * moves).sum(axis=1), -0.9999)).sum())

    actual = growth(before)
    others = np.array([growth(np.roll(before, s, axis=0)) for s in shifts])
    years = years or days / 252
    return {
        "tries": int(count),
        "better_share": stats._num(float((others >= actual).mean())),
        "actual": stats._num(np.expm1(actual / years), 6),
        "median": stats._num(np.expm1(np.median(others) / years), 6),
        "low": stats._num(np.expm1(np.percentile(others, 5) / years), 6),
        "high": stats._num(np.expm1(np.percentile(others, 95) / years), 6),
    }


def exits(trades: list[dict[str, Any]], prices: pd.DataFrame) -> list[dict[str, Any]]:
    """Closed trades by how they ended, the most common first.

    `after` is the average price move over the asset's next 20 bars, seen from the side of the trade:
    above 0 the position would have gained had it stayed open. `usual` is the average of every 20-bar
    move of the same assets in the test, to compare it with. `prices` has a value only on an asset's
    own bars, and only for the days of the test. Exits too close to its end have no `after`.
    """
    later: dict[str, pd.Series] = {}
    for ticker in {t["ticker"] for t in trades if t["exit"]}:
        own = prices[ticker].dropna()
        later[ticker] = (own.shift(-AFTER_BARS) / own - 1).dropna()
    groups: dict[str, list[dict[str, Any]]] = {}
    for trade in trades:
        if trade["exit"]:
            groups.setdefault(trade["exit_reason"], []).append(trade)
    result = []
    for reason, group in groups.items():
        after, usual = [], []
        for trade in group:
            moves, side = later[trade["ticker"]], 1 if trade["side"] == "long" else -1
            move = moves.get(pd.Timestamp(trade["exit"]))
            if move is not None:
                after.append(side * move)
                usual.append(side * moves.mean())
        enough = len(after) >= MIN_AFTER
        result.append(
            {
                "reason": reason,
                "count": len(group),
                "win_rate": stats._num(sum(t["pnl"] > 0 for t in group) / len(group)),
                "avg_return": stats._num(np.mean([t["return"] for t in group]), 6),
                "avg_days": stats._num(np.mean([t["days"] for t in group]), 1),
                "pnl": stats._num(sum(t["pnl"] for t in group), 2),
                "after_count": len(after),
                "after": stats._num(np.mean(after), 6) if enough else None,
                "usual": stats._num(np.mean(usual), 6) if enough else None,
            }
        )
    return sorted(result, key=lambda r: (-r["count"], r["reason"]))
