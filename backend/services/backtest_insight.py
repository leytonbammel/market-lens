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
