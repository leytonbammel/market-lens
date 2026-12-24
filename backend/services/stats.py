"""Pure statistics for MarketLens: pandas in, JSON-safe dicts out, no I/O.

Conventions
- A pair is always aligned on common dates *before* changes are computed.
- "price" series use log returns; "rate" series (yields, spreads, and levels that
  reach zero or below) use first differences because they can sit near or cross zero.
- Non-finite results are returned as None.
"""
import hashlib
import logging
import math
import operator
import re
from collections.abc import Callable, Iterable, Mapping
from datetime import date
from functools import cache
from itertools import combinations
from statistics import NormalDist
from typing import Any

import numpy as np
import pandas as pd
from pandas.tseries.holiday import AbstractHolidayCalendar, GoodFriday, USMemorialDay

logger = logging.getLogger(__name__)

RATE_TICKERS = frozenset(
    {
        "FRED:DGS10", "FRED:T10Y2Y", "FRED:BAMLH0A0HYM2",
        "^TNX", "^IRX", "^FVX", "^TYX",  # Yahoo's Treasury yield indices
    }
)
# FRED series that are prices even while their metadata is not stored.
FRED_PRICE_TICKERS = frozenset({"FRED:DEXUSEU", "FRED:DCOILWTICO"})
_FRED_RATE_UNITS = re.compile(r"percent|growth rate", re.IGNORECASE)
# "Number per 1,000" is no price: only money per unit is, or an exchange rate ("to one").
_CURRENCY = (
    r"(?:(?:U\.?S\.? )?(?:Dollars?|Cents?)|Euros?|Yen|British Pounds?|Pounds? Sterling"
    r"|Swiss Francs?|Chinese Yuan)"
)
_FRED_PRICE_UNITS = re.compile(
    rf".* to one .*|{_CURRENCY} per .*|(?:U\.?S\.? )?Dollars", re.IGNORECASE
)
# Fear gauges: stress is a sharp rise, not a fall.
STRESS_ON_RISE_TICKERS = frozenset({"FRED:BAMLH0A0HYM2", "^VIX"})
MIN_OBSERVATIONS = 10
WALK_FORWARD_SPLITS = 5
FREQUENCIES = {"W": "weekly", "M": "monthly", "Q": "quarterly", "Y": "yearly"}
# The only US exchange holidays that can be the last weekday of a month.
_MONTH_END_HOLIDAYS = [GoodFriday, USMemorialDay]
LIMITED_BY_MIN_DAYS = 7  # smaller gaps are weekends and holidays, not a shorter history
MIN_COINT_OBSERVATIONS = 30
MAX_LEAD_LAG_ROWS = 25
STRESS_QUANTILE = 0.1
MIN_STRESS_OBSERVATIONS = 20
STRESS_NOTE = (
    "Splitting days by the benchmark's own change shifts correlations by itself, in either "
    "direction, even if the relationship never changed: a one-sided slice narrows the range of "
    "moves, which tends to lower them, while more volatile days tend to raise them. A gap "
    "between the two matrices is not by itself evidence that assets behave differently in stress."
)
PRESET_NOTE = (
    "In-sample: these weights are fitted to the past returns of this same period, so the "
    "portfolio shown for it looks better than anyone could have achieved at the time. "
    "Volatilities and correlations change. Historical calculation only, not investment advice."
)
RISK_FREE_TICKER = "FRED:DTB3"  # 3-month US Treasury bill, daily, percent, bank discount basis
RISK_FREE_DAYS = 91  # the maturity the discount is quoted for, in years of 360 days
RISK_FREE_MAX_AGE_DAYS = 10  # weekends, holidays and FRED's delay; an older rate is no rate
MIN_ANNUALISE_DAYS = 30  # compounding a shorter span to a year is meaningless
_EPS = 1e-10  # standard deviations below this are floating-point noise


# What the database knows of imported and FRED series: "price", "rate" or "index".
Kinds = Mapping[str, str]


def fred_kind(units: str, frequency: str) -> str:
    """The kind of a FRED series, from its metadata.

    Percentages are rates. A price is a daily quote for one unit of something: wages and
    monthly average prices are not quotes anyone could trade at. The rest are indexes,
    totals and counts.
    """
    if _FRED_RATE_UNITS.match(units):
        return "rate"
    if frequency.startswith("Daily") and _FRED_PRICE_UNITS.fullmatch(units):
        return "price"
    return "index"


def _full_kind(ticker: str, kinds: Kinds | None) -> str:
    """"price", "rate", or "index" for a level nobody can hold."""
    if kinds and ticker in kinds:
        return kinds[ticker]
    if ticker in RATE_TICKERS:
        return "rate"
    # Most FRED series cannot be held, so an unknown one is not offered as an investment.
    if ticker.startswith("FRED:") and ticker not in FRED_PRICE_TICKERS:
        return "index"
    return "price"


def signed_kinds(signed: Iterable[str], kinds: Kinds) -> dict[str, str]:
    """`kinds`, with "rate" for a level among `signed`, the series that reach zero or below.

    A balance or stress index has no log return there, so its changes are differences.
    Prices keep theirs.
    """
    return {**kinds, **{t: "rate" for t in signed if _full_kind(t, kinds) == "index"}}


def measured_kinds(prices: pd.DataFrame, kinds: Kinds) -> dict[str, str]:
    """signed_kinds from the values in `prices`."""
    return signed_kinds([t for t in prices.columns if (prices[t] <= 0).any()], kinds)


def kind_of(ticker: str, kinds: Kinds | None = None) -> str:
    """"price" or "rate": how changes are measured. An index level changes like a price."""
    return "rate" if _full_kind(ticker, kinds) == "rate" else "price"


def is_investable(ticker: str, kinds: Kinds | None = None) -> bool:
    """False for rates and index levels: no Sharpe ratio, performance, diversification."""
    return _full_kind(ticker, kinds) == "price"


def _num(value: Any, digits: int = 4) -> float | None:
    if value is None or not math.isfinite(value):
        return None
    return round(float(value), digits)


def _level(value: float) -> float:
    """A finite price or rate to 8 significant digits, so tiny prices survive."""
    return float(f"{value:.8g}")


def _dates(index: pd.DatetimeIndex) -> list[str]:
    return index.strftime("%Y-%m-%d").tolist()


# --- alignment and changes -------------------------------------------------


def _clean(series: pd.Series) -> pd.Series:
    """Finite values on a sorted, unique, tz-naive daily index.

    Assumes each timestamp's UTC date is its trading date; naive ones are taken as is.
    """
    s = pd.to_numeric(series, errors="coerce").replace([np.inf, -np.inf], np.nan).dropna()
    index = pd.DatetimeIndex(s.index)
    if index.tz is not None:
        index = index.tz_convert("UTC").tz_localize(None)
    s = pd.Series(s.to_numpy(dtype=float), index=index.normalize()).sort_index()
    return s[~s.index.duplicated(keep="last")]


def _low_frequency(s: pd.Series) -> tuple[float, str] | None:
    """(median gap in days, pandas period) if the series is slower than daily."""
    if len(s) < 2:
        return None
    gap = float(np.median(np.diff(s.index.to_numpy()) / np.timedelta64(1, "D")))
    # A single gap may be a holiday or missing days, unless it is about a month long.
    if gap <= (5 if len(s) > 2 else 25):
        return None
    period = "W" if gap <= 10 else "M" if gap <= 45 else "Q" if gap <= 135 else "Y"
    return gap, period


def _slowest(series: dict[str, pd.Series]) -> tuple[str, str] | None:
    """(name, pandas period) of the lowest-frequency series, or None if all are daily."""
    low = [(*f, name) for name, f in ((n, _low_frequency(s)) for n, s in series.items()) if f]
    if not low:
        return None
    _, period, name = max(low)
    return name, period


def _per_period(s: pd.Series, period: str) -> pd.Series:
    """The last value of each period, labelled with the period's first day."""
    s = s.groupby(s.index.to_period(period)).last()
    s.index = s.index.to_timestamp()
    return s


def _align(series: dict[str, pd.Series]) -> pd.DataFrame:
    """Raw levels of all series on their common dates, one column each.

    If any is low-frequency, all are first reduced to the last value per
    period, labelled with the period's first day (the FRED convention).
    """
    series = {name: _clean(s) for name, s in series.items()}
    if slowest := _slowest(series):
        series = {name: _per_period(s, slowest[1]) for name, s in series.items()}
    return pd.concat(series, axis=1, join="inner").sort_index()


def align_pair(a: pd.Series, b: pd.Series) -> pd.DataFrame:
    """Raw levels of both series (columns "a", "b") on their common dates."""
    return _align({"a": a, "b": b})


def _log_levels(level: pd.Series, kind: str) -> pd.Series:
    """Log prices with non-positive values masked; rates unchanged."""
    return level if kind == "rate" else np.log(level.where(level > 0))


def _changes(level: pd.Series, kind: str) -> pd.Series:
    """Period changes. A masked level stays as a NaN row so nothing spans it."""
    return _log_levels(level, kind).diff().iloc[1:]


def pair_changes(a: pd.Series, b: pd.Series, kind_a: str, kind_b: str) -> pd.DataFrame:
    levels = align_pair(a, b)
    return pd.DataFrame(
        {"a": _changes(levels["a"], kind_a), "b": _changes(levels["b"], kind_b)}
    )


def _all_pair_changes(
    prices: pd.DataFrame, tickers: list[str], kinds: Kinds | None
) -> Callable[[str, str], np.ndarray]:
    """pair_changes for many pairs, as two-column arrays.

    Cleaning a series and reducing it to a period is done once per ticker, not once per pair.
    """
    clean = {t: _clean(prices[t]) for t in tickers}
    frequency = {t: _low_frequency(s) for t, s in clean.items()}

    @cache
    def transformed(ticker: str, period: str | None) -> tuple[np.ndarray, np.ndarray]:
        s = _per_period(clean[ticker], period) if period else clean[ticker]
        return s.index.to_numpy(), _log_levels(s, kind_of(ticker, kinds)).to_numpy()

    def changes(x: str, y: str) -> np.ndarray:
        slowest = max((f for f in (frequency[x], frequency[y]) if f), default=None)
        period = slowest[1] if slowest else None
        (days_x, levels_x), (days_y, levels_y) = transformed(x, period), transformed(y, period)
        _, at_x, at_y = np.intersect1d(days_x, days_y, assume_unique=True, return_indices=True)
        return np.diff(np.column_stack([levels_x[at_x], levels_y[at_y]]), axis=0)

    return changes


def _corr(x: np.ndarray, y: np.ndarray) -> float | None:
    if len(x) < MIN_OBSERVATIONS or x.std() < _EPS or y.std() < _EPS:
        return None
    return float(np.clip(np.corrcoef(x, y)[0, 1], -1, 1))


def _min_periods(window: int) -> int:
    return max(int(window * 0.7), MIN_OBSERVATIONS)


# --- correlation matrix ----------------------------------------------------


def _cluster_order(tickers: list[str], rho: dict[str, dict[str, float | None]]) -> list[str]:
    if len(tickers) < 3:
        return list(tickers)
    from scipy.cluster.hierarchy import leaves_list, linkage

    # Condensed upper triangle; an unknown correlation counts as uncorrelated.
    distances = [
        max(0.0, 1 - (rho[x][y] or 0.0))
        for i, x in enumerate(tickers)
        for y in tickers[i + 1 :]
    ]
    return [tickers[i] for i in leaves_list(linkage(distances, method="average"))]


def correlation_matrix(
    prices: pd.DataFrame, tickers: list[str], window: int, kinds: Kinds | None = None
) -> dict[str, Any]:
    tickers = list(dict.fromkeys(tickers))
    present = [t for t in tickers if t in prices.columns and prices[t].notna().any()]
    matrix: dict = {t: {} for t in present}
    observations: dict = {t: {} for t in present}
    changes: dict = {t: {} for t in present}
    pair = _all_pair_changes(prices, present, kinds)

    for i, x in enumerate(present):
        for y in present[i:]:
            joint = pair(x, y)
            joint = joint[~np.isnan(joint).any(axis=1)]
            current, previous = joint[-window:], joint[-2 * window : -window]
            rho = _corr(current[:, 0], current[:, 1])
            before = None
            if len(previous) >= _min_periods(window):
                before = _corr(previous[:, 0], previous[:, 1])
            delta = None if rho is None or before is None else rho - before
            for p, q in ((x, y), (y, x)):
                matrix[p][q] = _num(rho)
                observations[p][q] = len(current)
                changes[p][q] = _num(delta)

    # Row keys in request order, whichever half of the matrix filled them.
    def ordered(m: dict) -> dict:
        return {p: {q: m[p][q] for q in present} for p in present}

    return {
        "tickers": present,
        "missing": [t for t in tickers if t not in present],
        "window": window,
        "matrix": ordered(matrix),
        "observations": ordered(observations),
        "changes": ordered(changes),
        "order": _cluster_order(present, matrix),
    }


def stress_correlations(
    prices: pd.DataFrame, tickers: list[str], benchmark: str, kinds: Kinds | None = None
) -> dict[str, Any]:
    """Correlations on the benchmark's worst decile of days against all other days.

    Worst means the largest falls, or the largest rises for STRESS_ON_RISE_TICKERS
    ("stress_direction"); a day without an adverse move is never a stress day.
    Every change covers exactly one benchmark period, so all series are measured over
    the same span. A 7-day benchmark (crypto) therefore drops the Mondays of 5-day
    assets, whose change spans the weekend. "threshold" is a log return (price benchmark) or a level change
    (rate). A pair with too few days of its own is null; both matrices are None when
    the benchmark cannot be split, and "reason" says why. "benchmark_first" and
    "benchmark_last" are the dates its data really covers.
    """
    series, excluded = {}, []
    for t in dict.fromkeys(tickers):
        s = _clean(prices[t]) if t in prices.columns else pd.Series(dtype=float)
        # Monthly dates would falsely match single days.
        if s.empty or _low_frequency(s):
            excluded.append({"ticker": t, "reason": "no_data" if s.empty else "low_frequency"})
        else:
            series[t] = s
    rise = benchmark in STRESS_ON_RISE_TICKERS
    result: dict[str, Any] = {
        "benchmark": benchmark,
        "benchmark_kind": kind_of(benchmark, kinds),
        "benchmark_first": None,
        "benchmark_last": None,
        "stress_direction": "rise" if rise else "fall",
        "threshold": None,
        "n_stress": 0,
        "n_calm": 0,
        "tickers": list(series),
        "excluded": excluded,
        "stress": None,
        "calm": None,
        "observations": None,
        "reason": None,
        "note": STRESS_NOTE,
    }

    bench = _clean(prices[benchmark]) if benchmark in prices.columns else pd.Series(dtype=float)
    if not bench.empty:
        result["benchmark_first"], result["benchmark_last"] = _dates(bench.index[[0, -1]])
    if bench.empty or _low_frequency(bench):
        result["reason"] = "benchmark_no_data" if bench.empty else "benchmark_low_frequency"
        return result
    moves = _changes(bench, kind_of(benchmark, kinds)).dropna()
    if len(moves) and moves.std(ddof=0) < _EPS:
        result["reason"] = "benchmark_constant"
        return result
    threshold = moves.quantile(1 - STRESS_QUANTILE if rise else STRESS_QUANTILE)
    # Strictly adverse: with many unchanged days the threshold itself can be zero.
    # Yields are quoted to 0.01, so differences below _EPS are floating-point noise.
    if rise:
        worst = (moves >= threshold) & (moves > _EPS)
    else:
        worst = (moves <= threshold) & (moves < -_EPS)
    days = {"stress": moves.index[worst], "calm": moves.index[~worst]}
    if len(moves):
        result["threshold"] = _level(threshold)
    result["n_stress"], result["n_calm"] = len(days["stress"]), len(days["calm"])
    if result["n_stress"] < MIN_STRESS_OBSERVATIONS:
        result["reason"] = "too_few_stress_days"
        return result

    # On the benchmark's calendar a missing day leaves NaN on both sides of the gap.
    changes = pd.DataFrame(
        {t: _changes(s.reindex(bench.index), kind_of(t, kinds)) for t, s in series.items()}
    )
    matrices: dict = {k: {t: {} for t in series} for k in days}
    observations: dict = {k: {t: {} for t in series} for k in days}
    for name, index in days.items():
        part = changes.reindex(index)
        columns = {t: part[t].to_numpy() for t in series}
        for x in series:
            for y in series:
                xs, ys = _overlap(columns[x], columns[y], 0)
                rho = _corr(xs, ys) if len(xs) >= MIN_STRESS_OBSERVATIONS else None
                matrices[name][x][y] = _num(rho)
                observations[name][x][y] = len(xs)
    return {**result, **matrices, "observations": observations}


# --- pairs -----------------------------------------------------------------


def pair_chart(a: pd.Series, b: pd.Series, kind_a: str, kind_b: str) -> dict[str, Any]:
    levels = align_pair(a, b)
    usable = pd.Series(True, index=levels.index)
    for col, kind in (("a", kind_a), ("b", kind_b)):
        if kind == "price":
            usable &= levels[col] > 0

    def series(col: str, kind: str) -> list[float | None]:
        values = levels[col]
        if kind == "price":
            # Both prices share one base date so the lines start together.
            base = values[usable].iloc[0] if usable.any() else np.nan
            return [_num(v) for v in values / base * 100]
        # Rates may be decimals (0.0425), whose changes fixed places would erase.
        return [None if pd.isna(v) else _level(v) for v in values]

    return {
        "dates": _dates(levels.index),
        "a": series("a", kind_a),
        "b": series("b", kind_b),
        "a_kind": kind_a,
        "b_kind": kind_b,
    }


def _overlap(x: np.ndarray, y: np.ndarray, lag: int) -> tuple[np.ndarray, np.ndarray]:
    """x[t] and y[t+lag] wherever both are defined."""
    size = max(len(x) - abs(lag), 0)
    xs, ys = x[max(-lag, 0) :][:size], y[max(lag, 0) :][:size]
    ok = ~(np.isnan(xs) | np.isnan(ys))
    return xs[ok], ys[ok]


def _robust_z(joint: pd.DataFrame, lag: int) -> float:
    """|z| for zero lagged covariance, allowing for changing volatility.

    1/sqrt(n) assumes constant variance and is too tight when both series share
    volatile spells; here each product is weighed by its own size.
    """
    x, y = _overlap(joint["a"].to_numpy(), joint["b"].to_numpy(), lag)
    products = (x - x.mean()) * (y - y.mean())
    scale = math.sqrt((products**2).sum())
    return abs(float(products.sum())) / scale if scale > 0 else 0.0


def _bonferroni_z(tests: int) -> float:
    """Two-sided 5% critical value when the best of several tests is reported."""
    return NormalDist().inv_cdf(1 - 0.05 / (2 * tests))


def _is_significant(joint: pd.DataFrame, lag: int, corr: float, n: int, z: float) -> bool:
    """Both the white-noise bound and the volatility-robust statistic must pass."""
    return abs(corr) * math.sqrt(n) > z and _robust_z(joint, lag) > z


def _lagged_correlations(
    joint: pd.DataFrame, lags: Iterable[int]
) -> tuple[int, dict[int, float | None]]:
    """(n, {lag: corr(a[t], b[t+lag])}), each shrunk by its overlap.

    Takes pair_changes output with masked rows kept, so that every shift is a
    true number of periods. Empty if there are too few observations.
    """
    x, y = joint["a"].to_numpy(), joint["b"].to_numpy()
    n = len(_overlap(x, y, 0)[0])
    if n < MIN_OBSERVATIONS:
        return n, {}
    out: dict[int, float | None] = {}
    for lag in lags:
        xs, ys = _overlap(x, y, lag)
        corr = _corr(xs, ys)
        if corr is not None:
            # Biased estimator: shrink by overlap so noisy edge lags cannot dominate.
            corr *= min(len(xs) / n, 1)
        out[lag] = corr
    return n, out


def cross_correlation(
    a: pd.Series, b: pd.Series, kind_a: str, kind_b: str, max_lag: int
) -> dict[str, Any]:
    """corr(a[t], b[t+lag]) per lag, so a positive lag means A leads B.

    "bound" is the 95% line for one lag; "threshold" is corrected for all of them.
    """
    joint = pair_changes(a, b, kind_a, kind_b)
    n, corrs = _lagged_correlations(joint, range(-max_lag, max_lag + 1))
    if not corrs:
        return {"lags": [], "n": n, "bound": None, "threshold": None, "best": None}
    lags = [{"lag": lag, "corr": _num(corr)} for lag, corr in corrs.items()]
    defined = [entry for entry in lags if entry["corr"] is not None]
    best = max(defined, key=lambda entry: (abs(entry["corr"]), -abs(entry["lag"])), default=None)
    z = _bonferroni_z(2 * max_lag + 1)
    if best is not None:
        lag = best["lag"]
        best = {**best, "significant": _is_significant(joint, lag, corrs[lag], n, z)}
    return {
        "lags": lags,
        "n": n,
        "bound": _num(1.96 / math.sqrt(n)),
        "threshold": _num(z / math.sqrt(n)),
        "best": best,
    }


def lead_lag(
    prices: pd.DataFrame, tickers: list[str], max_lag: int, kinds: Kinds | None = None
) -> dict[str, Any]:
    """Strongest lagged correlation of every unordered pair, both directions.

    Lags count common observations (months if either series is monthly). "tested"
    is the number of pairs with enough data and "significant_total" how many of them
    are significant, both before truncation. Significant rows come first, then by strength.
    """
    present = [t for t in dict.fromkeys(tickers) if t in prices.columns]
    lags = [lag for size in range(1, max_lag + 1) for lag in (size, -size)]
    found = []
    pair = _all_pair_changes(prices, present, kinds)
    for x, y in combinations(present, 2):
        joint = pd.DataFrame(pair(x, y), columns=["a", "b"])
        n, corrs = _lagged_correlations(joint, lags)
        defined = {lag: corr for lag, corr in corrs.items() if corr is not None}
        if defined:
            lag = max(defined, key=lambda k: abs(defined[k]))  # ties go to the shorter lag
            leader, follower = (x, y) if lag > 0 else (y, x)
            found.append((joint, leader, follower, lag, defined[lag], n))
    if not found:
        return {"pairs": [], "tested": 0, "significant_total": 0}

    z = _bonferroni_z(len(found) * 2 * max_lag)  # every pair, direction and lag tried
    rows = [
        {
            "leader": leader,
            "follower": follower,
            "lag": abs(lag),
            "corr": _num(corr),
            "n": n,
            "significant": _is_significant(joint, lag, corr, n, z),
        }
        for joint, leader, follower, lag, corr, n in sorted(
            found, key=lambda row: -abs(row[4]) * math.sqrt(row[5])
        )
    ]
    rows.sort(key=lambda row: not row["significant"])  # stable, so strength order is kept
    return {
        "pairs": rows[:MAX_LEAD_LAG_ROWS],
        "tested": len(rows),
        "significant_total": sum(row["significant"] for row in rows),
    }


def pair_scatter(
    a: pd.Series, b: pd.Series, kind_a: str, kind_b: str, name_a: str, name_b: str
) -> dict[str, Any]:
    """Changes of A (y) against changes of B (x) with a least-squares line."""
    joint = pair_changes(a, b, kind_a, kind_b).dropna()
    x, y = joint["b"].to_numpy(), joint["a"].to_numpy()
    beta = alpha = r2 = None
    rho = _corr(x, y)
    if rho is not None:
        slope = rho * y.std() / x.std()
        beta, alpha, r2 = _level(slope), _level(y.mean() - slope * x.mean()), _num(rho**2)

    def label(name: str, kind: str) -> str:
        return f"{name} {'change' if kind == 'rate' else 'log return'}"

    return {
        "points": [
            {"date": day, "x": _num(p, 8), "y": _num(q, 8)}
            for day, p, q in zip(_dates(joint.index), x, y)
        ],
        "beta": beta,
        "alpha": alpha,
        "r2": r2,
        "n": len(joint),
        "x_label": label(name_b, kind_b),
        "y_label": label(name_a, kind_a),
    }


def rolling_pair(
    a: pd.Series, b: pd.Series, kind_a: str, kind_b: str, window: int
) -> dict[str, Any]:
    """Rolling correlation and beta of A on B; the last point matches the matrix."""
    joint = pair_changes(a, b, kind_a, kind_b).dropna()
    empty: dict[str, Any] = {"dates": [], "corr": [], "beta": []}
    if len(joint) < MIN_OBSERVATIONS:
        return empty
    # Shorter than min_periods: a single point using everything available.
    needed = min(_min_periods(window), len(joint))
    window = max(window, needed)

    roll_a = joint["a"].rolling(window, min_periods=needed)
    roll_b = joint["b"].rolling(window, min_periods=needed)
    std_a, std_b = roll_a.std(), roll_b.std()
    cov = roll_a.cov(joint["b"])
    valid = (std_a > _EPS) & (std_b > _EPS)
    corr = (cov / (std_a * std_b)).clip(-1, 1)[valid]
    beta = (cov / std_b**2)[valid]
    return {
        "dates": _dates(corr.index),
        "corr": [_num(v) for v in corr],
        "beta": [_level(v) for v in beta],
    }


def _half_life(spread: np.ndarray) -> float | None:
    """Observations for a deviation to halve, from an AR(1) fit."""
    phi = np.polyfit(spread[:-1], spread[1:], 1)[0]
    return -math.log(2) / math.log(phi) if 0 < phi < 1 else None


def cointegration(a: pd.Series, b: pd.Series, kind_a: str, kind_b: str) -> dict[str, Any]:
    from statsmodels.tsa.stattools import coint

    result: dict[str, Any] = {
        "is_cointegrated": False,
        "p_value": None,
        "interpretation": "",
        "hedge_ratio": None,
        "intercept": None,
        "half_life": None,
        "spread": {"dates": [], "z": []},
    }
    levels = align_pair(a, b)
    levels = pd.DataFrame(
        {"a": _log_levels(levels["a"], kind_a), "b": _log_levels(levels["b"], kind_b)}
    ).dropna()
    if len(levels) < MIN_COINT_OBSERVATIONS:
        result["interpretation"] = (
            f"Not enough overlapping data to run the test: {len(levels)} common "
            f"observations, at least {MIN_COINT_OBSERVATIONS} needed."
        )
        return result

    y, x = levels["a"].to_numpy(), levels["b"].to_numpy()
    if y.std() < _EPS or x.std() < _EPS:
        result["interpretation"] = "The test needs both series to vary; at least one is constant."
        return result

    hedge, intercept = np.polyfit(x, y, 1)
    spread = y - (intercept + hedge * x)
    if spread.std() < 1e-8:
        result["interpretation"] = (
            "The two series are exact transformations of each other, so the test is not meaningful."
        )
        return result

    result["hedge_ratio"] = _num(hedge, 6)
    result["intercept"] = _num(intercept, 6)
    result["half_life"] = _num(_half_life(spread), 2)
    z = (spread - spread.mean()) / spread.std(ddof=1)
    result["spread"] = {"dates": _dates(levels.index), "z": [_num(v) for v in z]}

    try:
        p_value = float(coint(y, x)[1])
    except (ValueError, np.linalg.LinAlgError):
        logger.exception("Cointegration test failed")
        p_value = math.nan
    if not math.isfinite(p_value):
        result["interpretation"] = "The test could not be completed for this data."
        return result

    result["p_value"] = _num(p_value)
    result["is_cointegrated"] = p_value < 0.05
    if p_value < 0.05:
        result["interpretation"] = (
            f"These two series appear to be cointegrated (p = {p_value:.3f}). "
            "They have tended to move together over this period, with divergences "
            "fading back toward a stable long-run relationship."
        )
    elif p_value < 0.10:
        result["interpretation"] = (
            f"Weak evidence of cointegration (p = {p_value:.3f}). There may be a loose "
            "long-run relationship, but it is not significant at the 5% level."
        )
    else:
        result["interpretation"] = (
            f"No evidence of cointegration (p = {p_value:.3f}). The data does not show a "
            "stable long-run relationship, so divergences need not revert."
        )
    return result


# --- risk-free rate ---------------------------------------------------------


class RiskFree:
    """The yield of a bill rolled over every calendar day, from the quotes of RISK_FREE_TICKER.

    Without quotes (None) the rate is 0. An empty or too short series is not the same: then the
    rate is not known, and neither is a Sharpe ratio.
    """

    def __init__(self, bills: pd.Series | None):
        self._daily: pd.Series | None = None  # log growth from each day to the next
        if bills is None:
            return
        quotes = _clean(bills)
        if len(quotes):
            age = pd.Timedelta(days=RISK_FREE_MAX_AGE_DAYS)
            days = pd.date_range(quotes.index[0] - age, quotes.index[-1] + age)
            first = quotes.iloc[0]
            quotes = quotes.reindex(days).ffill(limit=RISK_FREE_MAX_AGE_DAYS)
            # The first quote stands in for the days just before it, such as a weekend.
            quotes.iloc[:RISK_FREE_MAX_AGE_DAYS] = first
        # A bill bought at (1 - discount) pays 1 after 91 days.
        self._daily = -np.log1p(-quotes / 100 * RISK_FREE_DAYS / 360) / RISK_FREE_DAYS

    def over(self, first: pd.Timestamp, last: pd.Timestamp) -> dict[str, Any] | None:
        """The annualised rate between two dates; its "rate" is None if any day has no quote."""
        if self._daily is None:
            return None
        days = pd.date_range(first, last, inclusive="left")
        # skipna=False: a day without a quote must not count as average.
        mean = self._daily.reindex(days).mean(skipna=False) if len(days) else np.nan
        rate = _num(math.expm1(mean * 365.25), 6)
        return {"ticker": RISK_FREE_TICKER, "currency": "USD", "rate": rate}


def _sharpe(ann_return: float, ann_vol: float, risk_free: dict[str, Any] | None) -> float | None:
    """The annualised return over the risk-free rate, per unit of volatility."""
    rate = risk_free["rate"] if risk_free else 0.0
    return None if rate is None else (ann_return - rate) / ann_vol


# --- single assets ---------------------------------------------------------


def _asset_row(
    ticker: str, s: pd.Series, kinds: Kinds | None, risk_free: RiskFree
) -> dict[str, Any]:
    kind, investable = kind_of(ticker, kinds), is_investable(ticker, kinds)
    over = risk_free.over(s.index[0], s.index[-1]) if investable else None
    first, last, n = s.iloc[0], s.iloc[-1], len(s)
    span_days = (s.index[-1] - s.index[0]).days
    years = span_days / 365.25

    ann_vol = None
    changes = _changes(s, kind).dropna()
    if years > 0 and len(changes) >= 2:
        ann_vol = float(changes.std() * math.sqrt((n - 1) / years))

    total_return = ann_return = sharpe = max_drawdown = None
    if kind == "price":
        # Non-positive prices are excluded: a percentage drawdown is undefined there.
        positive = s[s > 0]
        if len(positive):
            max_drawdown = (positive / positive.cummax() - 1).min()
        if first > 0 and last > 0:
            total_return = last / first - 1
            if span_days >= MIN_ANNUALISE_DAYS:
                try:
                    ann_return = math.expm1(math.log(last / first) / years)
                except OverflowError:  # an extreme move over a short span
                    pass
        if investable and None not in (ann_return, ann_vol) and ann_vol > _EPS:
            sharpe = _sharpe(ann_return, ann_vol, over)

    return {
        "ticker": ticker,
        "kind": kind,
        "investable": investable,
        "observations": n,
        "start": s.index[0].strftime("%Y-%m-%d"),
        "end": s.index[-1].strftime("%Y-%m-%d"),
        "last": _level(last),
        "total_return": _num(total_return, 6),
        "ann_return": _num(ann_return, 6),
        "ann_vol": _level(ann_vol) if kind == "rate" and ann_vol is not None else _num(ann_vol, 6),
        "sharpe": _num(sharpe),
        "risk_free": over,
        "max_drawdown": _num(max_drawdown, 6),
        "change": _level(last - first),
    }


def asset_stats(
    prices: pd.DataFrame,
    tickers: list[str],
    kinds: Kinds | None = None,
    bills: pd.Series | None = None,
) -> list[dict[str, Any]]:
    """Summary per ticker on its own calendar. Returns are fractions (0.1 = 10%).

    "risk_free" is the rate in "sharpe" over the ticker's own dates; see `RiskFree` for `bills`.
    """
    rows, risk_free = [], RiskFree(bills)
    for ticker in dict.fromkeys(tickers):
        if ticker in prices.columns:
            s = _clean(prices[ticker])
            if len(s):
                rows.append(_asset_row(ticker, s, kinds, risk_free))
    return rows


def asset_series(
    prices: pd.DataFrame, tickers: list[str], kinds: Kinds | None = None
) -> dict[str, dict[str, Any]]:
    """Per ticker on its own calendar: prices rebased to 100 with drawdown, rates raw.

    Non-positive prices are null: neither a rebased value nor a drawdown is meaningful.
    """
    out: dict[str, dict[str, Any]] = {}
    for ticker in dict.fromkeys(tickers):
        s = _clean(prices[ticker]) if ticker in prices.columns else pd.Series(dtype=float)
        if s.empty:
            continue
        kind = kind_of(ticker, kinds)
        drawdown = None
        if kind == "rate":
            index = [_level(v) for v in s]
        else:
            s = s.where(s > 0)
            first = s.first_valid_index()
            base = np.nan if first is None else s[first]
            index = [_num(v) for v in s / base * 100]
            drawdown = [_num(v) for v in s / s.cummax() - 1]
        out[ticker] = {
            "kind": kind,
            "investable": is_investable(ticker, kinds),
            "dates": _dates(s.index),
            "index": index,
            "drawdown": drawdown,
        }
    return out


# --- portfolio -------------------------------------------------------------


def diversification(
    prices: pd.DataFrame, tickers: list[str], window: int, kinds: Kinds | None = None
) -> dict[str, Any]:
    """Average correlation and effective number of independent bets.

    Covers investable assets with a measurable correlation, over the same window
    as the matrix. Effective bets = exp(entropy of the eigenvalue shares); when it
    is None, "reason" is too_few_assets, missing_overlap or too_few_observations.
    """
    priced = [t for t in tickers if is_investable(t, kinds)]
    out = correlation_matrix(prices, priced, window, kinds)
    matrix, observations = out["matrix"], out["observations"]
    names = [t for t in matrix if matrix[t][t] is not None]
    result: dict[str, Any] = {
        "avg_corr": None,
        "effective_bets": None,
        "n_assets": len(names),
        "reason": None,
    }
    pairs = [matrix[x][y] for x, y in combinations(names, 2)]
    known = [rho for rho in pairs if rho is not None]
    if known:
        result["avg_corr"] = _num(float(np.mean(known)))
    # An unknown pair cannot be assumed uncorrelated: that would overstate the count.
    # With few observations per asset the eigenvalues are mostly sampling noise.
    fewest = min((observations[x][y] for x, y in combinations(names, 2)), default=0)
    if not pairs:
        result["reason"] = "too_few_assets"
    elif len(known) < len(pairs):
        result["reason"] = "missing_overlap"
    elif fewest < 2 * len(names):
        result["reason"] = "too_few_observations"
    else:
        values = np.linalg.eigvalsh([[matrix[x][y] for y in names] for x in names])
        # Pairwise samples can leave slightly negative eigenvalues.
        shares = values[values > _EPS]
        shares = shares / shares.sum()
        result["effective_bets"] = _num(math.exp(-(shares * np.log(shares)).sum()), 2)
    return result


def _covered(day: pd.Timestamp, period: str | None) -> pd.Timestamp:
    """The last day a value stands for: a month's label is its first day."""
    return day.to_period(period).end_time.normalize() if period else day


def _end_limited_by(held: dict[str, pd.Series], common_end: pd.Timestamp) -> str | None:
    """The series whose end, over a week before the latest, cuts the common history."""
    slowest = _slowest(held)
    latest = max(s.index[-1] for s in held.values())
    ends = {}
    for name, s in held.items():
        low = _low_frequency(s)
        ends[name] = min(latest, _covered(s.index[-1], low[1] if low else None))
    first = min(ends, key=ends.get)
    gaps = (latest - _covered(common_end, slowest[1] if slowest else None), latest - ends[first])
    return first if min(gaps).days > LIMITED_BY_MIN_DAYS else None


def _stale_in_last_period(
    held: dict[str, pd.Series], common_end: pd.Timestamp, end: date | None
) -> list[dict[str, str]]:
    """Series whose value for the last period is over a week older than that period's end.

    The period may not be over yet, so its end is at most `end`, or else the latest held date.
    """
    slowest = _slowest(held)
    if not slowest:
        return []
    period = slowest[1]
    known = pd.Timestamp(end) if end else max(s.index[-1] for s in held.values())
    period_end = min(_covered(common_end, period), known)
    stale = []
    for name, s in held.items():
        low = _low_frequency(s)
        own = low[1] if low else None
        if own == period:
            continue
        # Not always within that period: a week across a month end may be dated before it.
        last = s.index[s.index.to_period(period) <= common_end.to_period(period)][-1]
        if (period_end - _covered(last, own)).days > LIMITED_BY_MIN_DAYS:
            stale.append({"ticker": name, "last": last.strftime("%Y-%m-%d")})
    return stale


def _start_limited_by(held: dict[str, pd.Series], common_start: pd.Timestamp) -> str | None:
    """The series whose start, over a week after the earliest, cuts the common history."""
    starts = {name: s.index[0] for name, s in held.items()}
    first, last = min(starts.values()), max(starts.values())
    if common_start > first and (last - first).days > LIMITED_BY_MIN_DAYS:
        return max(starts, key=starts.get)
    return None


def _usable(
    prices: pd.DataFrame, ticker: str, kinds: Kinds | None
) -> tuple[pd.Series, str | None]:
    """The cleaned prices, and why a portfolio cannot hold them, or None if it can."""
    s = _clean(prices[ticker]) if ticker in prices.columns else pd.Series(dtype=float)
    if not is_investable(ticker, kinds):
        return s, "not_investable"
    if s.empty:
        return s, "no_data"
    # A return through zero is undefined, and skipping it would hide the loss.
    return s, "non_positive_price" if (s <= 0).any() else None


def _annualised(growth: float, days: int) -> float | None:
    """Yearly return of a total growth factor, or None over too short a span."""
    if days < MIN_ANNUALISE_DAYS:
        return None
    try:
        return math.expm1(math.log(growth) / (days / 365.25))
    except OverflowError:  # an extreme move over a short span
        return None


def _performance(
    mix: pd.Series, base: pd.Timestamp, risk_free: dict[str, Any] | None
) -> dict[str, Any]:
    """Growth, drawdown and unrounded statistics of returns per period, starting from `base`."""
    growth = pd.concat([pd.Series([1.0], index=[base]), (1 + mix).cumprod()])
    drawdown = growth / growth.cummax() - 1
    span_days = (growth.index[-1] - base).days
    ann_return, ann_vol = _annualised(growth.iloc[-1], span_days), None
    if len(mix) >= 2:
        ann_vol = float(mix.std() * math.sqrt(len(mix) / (span_days / 365.25)))
    measurable = ann_return is not None and ann_vol is not None and mix.std() > _EPS
    return {
        "growth": growth,
        "drawdown": drawdown,
        "ann_return": ann_return,
        "ann_vol": ann_vol,
        "sharpe": _sharpe(ann_return, ann_vol, risk_free) if measurable else None,
        "max_drawdown": drawdown.min(),
    }


def _measured_days(
    index: pd.DatetimeIndex, held: dict[str, pd.Series], period: str | None
) -> pd.DatetimeIndex:
    """The day each value was measured; low-frequency labels are the first day of a period.

    A week belongs to the month in which it was measured, which can be the one after its
    first day.
    """
    if not period:
        return index
    days = pd.concat([pd.Series(h.index, h.index.to_period(period)) for h in held.values()])
    return pd.DatetimeIndex(days.groupby(level=0).max().reindex(index.to_period(period)))


def _calendar_returns(
    levels: pd.Series, frequency: str | None, end: date | None
) -> dict[str, list[dict[str, Any]]]:
    """Returns per calendar month and year of levels indexed by the day they were measured.

    A return runs from the last value of the previous period ("start") to the last value of
    its own ("end"); the first one runs from the first value. A period after one without
    values is left out, since its return would cover both. "partial" marks a return that does
    not cover its whole period, as `end` (the last day data could exist for) may precede it.
    Months are left out for data slower than monthly.
    """
    until = pd.Timestamp(end) if end else levels.index[-1]
    # Assets that trade at weekends have a value for the last day of every month.
    all_week = frequency is None and bool((levels.index.dayofweek >= 5).any())

    def ends_early(last: pd.Timestamp, period_end: pd.Timestamp) -> bool:
        if all_week or last >= period_end:
            return last < period_end
        # A holiday is no gap, but a range that ends before the period does is not complete.
        # The calendar caches its dates without a lock, so each call has its own.
        calendar = AbstractHolidayCalendar(rules=_MONTH_END_HOLIDAYS)
        closed = calendar.holidays(last, period_end) if until >= period_end else []
        after = [(d + pd.Timedelta(days=1)).date() for d in (last, period_end)]
        return np.busday_count(*after, holidays=[d.date() for d in closed]) > 0

    result: dict[str, list[dict[str, Any]]] = {"monthly": [], "yearly": []}
    for name, freq, label in (("monthly", "M", "%Y-%m"), ("yearly", "Y", "%Y")):
        if name == "monthly" and frequency in ("Q", "Y"):
            continue
        periods = levels.index.to_period(freq)
        lasts = pd.Series(levels.index, periods).groupby(level=0).max()
        for i, (period, last) in enumerate(lasts.items()):
            first_day, last_day = period.start_time, period.end_time.normalize()
            if i == 0:
                base, late_start = levels.index[0], True
                if base == last:
                    continue
            elif lasts.index[i - 1] == period - 1:
                base = lasts.iloc[i - 1]
                gap = (first_day - _covered(base, frequency)).days
                late_start = gap > LIMITED_BY_MIN_DAYS
            else:
                continue
            covered = min(_covered(last, frequency), max(until, last))
            if i == len(lasts) - 1:
                early_end = bool(ends_early(covered, last_day))
            else:
                early_end = (last_day - covered).days > LIMITED_BY_MIN_DAYS
            result[name].append(
                {
                    "period": period.strftime(label),
                    "start": base.strftime("%Y-%m-%d"),
                    "end": last.strftime("%Y-%m-%d"),
                    "return": _num(levels[last] / levels[base] - 1, 6),
                    "partial": late_start or early_end,
                }
            )
    return result


def _same_spans(
    rows: list[dict[str, Any]], reference: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """The rows that start and end within a week of the reference row for the same period."""

    def apart(a: str, b: str) -> int:
        return abs((date.fromisoformat(a) - date.fromisoformat(b)).days)

    known = {row["period"]: row for row in reference}
    return [
        row
        for row in rows
        if (other := known.get(row["period"]))
        and max(apart(row[k], other[k]) for k in ("start", "end")) <= LIMITED_BY_MIN_DAYS
    ]


def _compare_with_benchmark(
    growth: pd.Series,
    held: dict[str, pd.Series],
    ticker: str,
    prices: pd.DataFrame,
    kinds: Kinds | None,
    end: date | None,
    calendar: dict[str, list[dict[str, Any]]],
) -> dict[str, Any]:
    """The portfolio's growth against a benchmark, on their common dates.

    With a benchmark slower than the portfolio, the portfolio's own line is sampled at the
    last value of each period; it is not rebalanced differently. "dates" are always dates of
    the portfolio's line, and "index" starts at that line's value on the first of them.
    Tracking difference is the gap between the annualised returns, and tracking error the
    annualised volatility of the return gap per period. "drawdown" counts from the first common
    date. "calendar_returns" keeps the periods whose dates are within a week of the portfolio's
    own (`calendar`); "portfolio_return" is the portfolio's return between the dates of the
    benchmark's row, so the two can be compared. With no result, "reason" says why.
    """
    s, reason = _usable(prices, ticker, kinds)
    result: dict[str, Any] = {
        "ticker": ticker,
        "reason": reason,
        "dates": [],
        "index": [],
        "drawdown": [],
        "calendar_returns": {"monthly": [], "yearly": []},
        "beta": None,
        "ann_return": None,
        "portfolio_ann_return": None,
        "tracking_difference": None,
        "tracking_error": None,
        "observations": 0,
        "frequency": None,
        "stale_in_last_period": [],
    }
    if reason:
        return result

    own, both = _slowest(held), _slowest({**held, ticker: s})
    measured = _measured_days(growth.index, held, own[1] if own else None)
    line = pd.DataFrame({"portfolio": growth, "day": growth.index, "measured": measured})
    if both:
        result["frequency"], period = FREQUENCIES[both[1]], both[1]
        line.index = measured
        line, bench = _per_period(line, period), _per_period(s, period)
    else:
        result["frequency"], bench = "daily", s
    common = line.join(bench.rename("benchmark"), how="inner")
    if len(common) < 2:
        result["reason"] = "no_common_dates"
        return result

    levels, days = common[["portfolio", "benchmark"]], pd.DatetimeIndex(common["day"])
    returns = (levels / levels.shift() - 1).iloc[1:]
    mix, bench = returns["portfolio"], returns["benchmark"]
    span_days = (days[-1] - days[0]).days
    total = levels.iloc[-1] / levels.iloc[0]
    mine, theirs = (_annualised(total[c], span_days) for c in levels)
    if len(returns) >= MIN_OBSERVATIONS:
        if bench.std() > _EPS:
            result["beta"] = _num(mix.cov(bench) / bench.var())
        per_year = len(returns) / (span_days / 365.25)
        result["tracking_error"] = _num((mix - bench).std() * math.sqrt(per_year), 6)
    if None not in (mine, theirs):
        result["tracking_difference"] = _num(mine - theirs, 6)
    drawdown = levels["benchmark"] / levels["benchmark"].cummax() - 1
    # Both on the common dates, so their rows match one to one.
    mine_by_period, theirs_by_period = (
        _calendar_returns(
            pd.Series(levels[c].to_numpy(), pd.DatetimeIndex(common["measured"])),
            both[1] if both else None,
            end,
        )
        for c in levels
    )
    compared = {
        name: [
            {**row, "portfolio_return": own_row["return"]}
            for row, own_row in zip(rows, mine_by_period[name], strict=True)
        ]
        for name, rows in theirs_by_period.items()
    }
    joined = levels["benchmark"] / levels["benchmark"].iloc[0] * levels["portfolio"].iloc[0]
    return {
        **result,
        "dates": _dates(days),
        "index": [_num(v * 100) for v in joined],
        "drawdown": [_num(v) for v in drawdown],
        "calendar_returns": {
            name: _same_spans(rows, calendar[name]) for name, rows in compared.items()
        },
        "ann_return": _num(theirs, 6),
        "portfolio_ann_return": _num(mine, 6),
        "observations": len(returns),
        "stale_in_last_period": _stale_in_last_period(
            {**held, ticker: s}, common.index[-1], end
        ),
    }


def _min_variance(returns: np.ndarray) -> np.ndarray:
    """Weights >= 0 with sum 1 and the least variance; one column of returns per asset.

    For a fixed mix u, the best multiple of it in min |X w|^2 + (sum(w) - 1)^2 has the value
    v / (v + 1), where v is the variance of u. That grows with v, so this non-negative least
    squares problem has the same best mix, which is then scaled to a sum of 1. It is solved
    for w * volatility, so assets of very different scale do not disturb each other.
    """
    from scipy.optimize import nnls

    vol = returns.std(axis=0, ddof=1)
    scaled = (returns - returns.mean(axis=0)) / vol / math.sqrt(len(returns) - 1)
    inverse = vol.min() / vol
    y, _ = nnls(np.vstack([scaled, inverse]), np.append(np.zeros(len(returns)), 1.0))
    return y * inverse / (y * inverse).sum()


def _fit_weights(returns: pd.DataFrame, method: str) -> np.ndarray:
    if method == "min_variance":
        return _min_variance(returns.to_numpy())
    inverse = 1 / returns.std().to_numpy()
    return inverse / inverse.sum()


def _needed_to_fit(assets: int, method: str) -> int:
    # With few observations per asset a covariance matrix is mostly sampling noise.
    return max(MIN_OBSERVATIONS, 2 * assets if method == "min_variance" else 0)


def _against_equal_weight(
    fit: pd.DataFrame,
    test: pd.DataFrame,
    base: pd.Timestamp,
    method: str,
    risk_free: dict[str, Any] | None,
) -> dict[str, Any]:
    """Weights fitted to `fit`, and their result on `test` beside equal weight in its assets."""
    weights = _fit_weights(fit, method)
    equal = np.full(len(weights), 1 / len(weights))
    result: dict[str, Any] = {
        "weights": {t: _num(w, 6) for t, w in zip(fit.columns, weights)},
        "risk_free": risk_free,
    }
    for name, shares in (("preset", weights), ("equal_weight", equal)):
        out = _performance((test * shares).sum(axis=1), base, risk_free)
        result[name] = {
            "total_return": _num(out["growth"].iloc[-1] - 1, 6),
            "ann_return": _num(out["ann_return"], 6),
            "ann_vol": _num(out["ann_vol"], 6),
            "sharpe": _num(out["sharpe"]),
            "max_drawdown": _num(out["max_drawdown"], 6),
        }
    return result


def _holdout(
    series: dict[str, pd.Series], method: str, risk_free: RiskFree
) -> dict[str, Any]:
    """Weights fitted to the first 70% of the common returns, and their result on the rest.

    Nothing after the split affects the weights: an asset that did not move before it is left
    out, even if it moved later. "equal_weight" holds the same assets over the same dates.
    With no result, "reason" is no_assets, no_common_dates, too_few_fit or too_few_test
    ("needed" is then the least number of returns for that part). `preset_weights` adds
    "walk_forward".
    """
    series, excluded = dict(series), []
    result: dict[str, Any] = {
        "reason": None,
        "needed": None,
        "frequency": None,
        "fit": None,
        "test": None,
        "weights": {},
        "excluded": excluded,
        "risk_free": None,
        "preset": None,
        "equal_weight": None,
        "walk_forward": None,
    }
    while series:
        levels = _align(series)
        returns = (levels / levels.shift() - 1).iloc[1:]
        split = len(returns) * 7 // 10
        fit, test = returns.iloc[:split], returns.iloc[split:]
        flat = [t for t in series if len(fit) >= MIN_OBSERVATIONS and fit[t].std() < _EPS]
        if not flat:
            break
        for t in flat:
            del series[t]
            excluded.append({"ticker": t, "reason": "no_variation"})
    if not series:
        return {**result, "reason": "no_assets"}
    if split < 1:
        return {**result, "reason": "no_common_dates"}

    slowest = _slowest(series)
    result["frequency"] = FREQUENCIES[slowest[1]] if slowest else "daily"
    days = _dates(levels.index)
    result["fit"] = {"start": days[0], "end": days[split], "observations": len(fit)}
    result["test"] = {"start": days[split + 1], "end": days[-1], "observations": len(test)}
    needed = _needed_to_fit(len(series), method)
    if len(fit) < needed:
        return {**result, "reason": "too_few_fit", "needed": needed}
    if len(test) < MIN_OBSERVATIONS:
        return {**result, "reason": "too_few_test", "needed": MIN_OBSERVATIONS}

    measured = _measured_days(levels.index, series, slowest[1] if slowest else None)
    rate = risk_free.over(measured[split], measured[-1])
    return {**result, **_against_equal_weight(fit, test, levels.index[split], method, rate)}


def _walk_forward(
    series: dict[str, pd.Series], method: str, risk_free: RiskFree
) -> dict[str, Any]:
    """The holdout test repeated: each split fits to all returns before its test part.

    The test parts follow each other without a gap or overlap, up to WALK_FORWARD_SPLITS of
    them, from the middle of the common returns to their end. An asset that had not moved
    before a split is left out of both mixes in that split only, and a split without any other
    asset is left out. "higher_return" and "lower_volatility" count the splits in which the
    preset beat equal weight as shown, so equal rounded values are not a win. They are out of
    "return_tests" and "volatility_tests": the splits with both values and at least two assets,
    as a single asset has the same weight in both mixes. "frequency" can be lower than that of
    the 70/30 test, which leaves out assets that these splits include later. With no splits,
    "reason" is too_few_returns ("needed" is then the least number of returns) or no_assets.
    """
    levels = _align(series)
    returns = (levels / levels.shift() - 1).iloc[1:]
    needed = _needed_to_fit(len(series), method)
    first = max(len(returns) // 2, needed)
    rest = len(returns) - first
    parts = min(WALK_FORWARD_SPLITS, rest // MIN_OBSERVATIONS)
    slowest = _slowest(series)
    result: dict[str, Any] = {
        "reason": None,
        "needed": None,
        "frequency": FREQUENCIES[slowest[1]] if slowest else "daily",
        "observations": len(returns),
        "splits": [],
        "higher_return": 0,
        "return_tests": 0,
        "lower_volatility": 0,
        "volatility_tests": 0,
    }
    if parts < 2:
        # Half of the returns, rounded up, must hold two test parts.
        least = max(4 * MIN_OBSERVATIONS - 1, needed + 2 * MIN_OBSERVATIONS)
        return {**result, "reason": "too_few_returns", "needed": least}

    days = _dates(levels.index)
    measured = _measured_days(levels.index, series, slowest[1] if slowest else None)
    edges = [first + rest * i // parts for i in range(parts + 1)]
    for split, stop in zip(edges, edges[1:]):
        fit, test = returns.iloc[:split], returns.iloc[split:stop]
        moved = [t for t in series if fit[t].std() >= _EPS]
        if not moved:
            continue
        result["splits"].append(
            {
                "fit": {"start": days[0], "end": days[split], "observations": len(fit)},
                "test": {
                    "start": days[split + 1], "end": days[stop], "observations": len(test)
                },
                "excluded": [
                    {"ticker": t, "reason": "no_variation"} for t in series if t not in moved
                ],
                **_against_equal_weight(
                    fit[moved],
                    test[moved],
                    levels.index[split],
                    method,
                    risk_free.over(measured[split], measured[stop]),
                ),
            }
        )
    if not result["splits"]:
        return {**result, "reason": "no_assets"}

    def count(key: str, beats: Callable[[float, float], bool]) -> tuple[int, int]:
        pairs = [
            (s["preset"][key], s["equal_weight"][key])
            for s in result["splits"]
            if len(s["weights"]) > 1
        ]
        pairs = [pair for pair in pairs if None not in pair]  # None: it overflowed
        return sum(beats(*pair) for pair in pairs), len(pairs)

    result["higher_return"], result["return_tests"] = count("total_return", operator.gt)
    result["lower_volatility"], result["volatility_tests"] = count("ann_vol", operator.lt)
    return result


def _data_version(
    prices: pd.DataFrame, tickers: list[str], kinds: Kinds | None = None
) -> str:
    """Stable short hash of the basket's in-range (dates, values, kind), excluding any benchmark.

    Values of a series that cannot be held never reach a portfolio, so only its kind counts.
    """
    h = hashlib.sha256()
    for t in sorted(set(tickers)):
        h.update(f"{t}\0{_full_kind(t, kinds)}\0".encode())
        if t in prices.columns and is_investable(t, kinds):
            s = prices[t].dropna()
            if not s.empty:
                if not s.index.is_monotonic_increasing:
                    s = s.sort_index()
                dates_bytes = "\n".join(_dates(s.index)).encode()
                vals = np.array(s.to_numpy(dtype=np.float64), dtype="<f8", copy=True)
                vals[vals == 0.0] = 0.0
                h.update(f"{len(s)}:".encode())
                h.update(dates_bytes)
                h.update(b"\0")
                h.update(vals.tobytes())
        h.update(b"\xff")
    return h.hexdigest()[:12]


def preset_weights(
    prices: pd.DataFrame,
    tickers: list[str],
    method: str,
    kinds: Kinds | None = None,
    bills: pd.Series | None = None,
) -> dict[str, Any]:
    """Weights from the past returns of the assets a portfolio can hold, on common dates.

    Uses simple returns and the frequency of the slowest asset, as `portfolio` does. An asset
    that never moved in that time is left out ("no_variation"): it would take all the weight.
    With no result, "reason" is no_assets, no_common_dates or too_few_observations.
    "holdout" tests the method on returns it was not fitted to; it is None without weights.
    Only the Sharpe ratios in it use `bills` (see `RiskFree`), never the weights.
    """
    series, excluded = {}, []
    for t in dict.fromkeys(tickers):
        s, reason = _usable(prices, t, kinds)
        if reason:
            excluded.append({"ticker": t, "reason": reason})
        else:
            series[t] = s
    result: dict[str, Any] = {
        "method": method,
        "weights": {},
        "excluded": excluded,
        "reason": None,
        "start": None,
        "end": None,
        "observations": 0,
        "frequency": None,
        "limited_by": None,
        "note": PRESET_NOTE,
        "holdout": None,
        "data_version": _data_version(prices, tickers, kinds),
    }
    while series:
        levels = _align(series)
        returns = (levels / levels.shift() - 1).iloc[1:]
        flat = [t for t in series if len(returns) >= MIN_OBSERVATIONS and returns[t].std() < _EPS]
        if not flat:
            break
        # Without them the common dates may be longer, so align again.
        for t in flat:
            del series[t]
            excluded.append({"ticker": t, "reason": "no_variation"})
    if not series:
        result["reason"] = "no_assets"
        return result

    slowest = _slowest(series)
    result["frequency"] = FREQUENCIES[slowest[1]] if slowest else "daily"
    if len(levels) < 2:
        result["reason"] = "no_common_dates"
        return result
    result["start"], result["end"] = _dates(levels.index[[0, -1]])
    result["observations"] = len(returns)
    result["limited_by"] = _start_limited_by(series, levels.index[0])
    if len(returns) < _needed_to_fit(len(series), method):
        result["reason"] = "too_few_observations"
        return result

    weights = _fit_weights(returns, method)
    result["weights"] = {t: _num(w, 6) for t, w in zip(series, weights)}
    risk_free = RiskFree(bills)
    result["holdout"] = _holdout(series, method, risk_free)
    if not result["holdout"]["reason"]:
        result["holdout"]["walk_forward"] = _walk_forward(series, method, risk_free)
    return result


def portfolio(
    prices: pd.DataFrame,
    tickers: list[str],
    weights: list[float],
    kinds: Kinds | None = None,
    end: date | None = None,
    benchmark: str | None = None,
    bills: pd.Series | None = None,
) -> dict[str, Any]:
    """Growth of 100 in a mix rebalanced every period, on the assets' common dates.

    Weights are renormalised over the usable assets. Risk contribution is each
    asset's share of portfolio variance; it is negative for an asset that offsets
    the others. "limited_by" is the asset whose start, over a week later, cuts the common history;
    "end_limited_by" is the same for the end. "frequency" is the period between values: daily,
    or that of the slowest held asset, which "frequency_limited_by" names if others are faster.
    "stale_in_last_period" lists faster assets whose data stops well before that period's end
    (`end` is the last day data could exist for) and that "end_limited_by" does not name.
    With no result, "reason" is no_assets or no_common_dates. "benchmark" compares the result
    with `benchmark`, which never changes the portfolio itself; it is None without a result.
    "calendar_returns" are the returns per month and year (see `_calendar_returns`).
    "risk_free" is the rate in "sharpe" over the portfolio's dates; see `RiskFree` for `bills`.
    """
    series, raw, excluded = {}, {}, []
    for t, weight in zip(tickers, weights, strict=True):
        s, reason = _usable(prices, t, kinds)
        if reason:
            excluded.append({"ticker": t, "reason": reason})
        else:
            series[t], raw[t] = s, weight

    total = sum(raw.values())
    result: dict[str, Any] = {
        "dates": [],
        "index": [],
        "drawdown": [],
        "calendar_returns": {"monthly": [], "yearly": []},
        "ann_return": None,
        "ann_vol": None,
        "sharpe": None,
        "risk_free": None,
        "max_drawdown": None,
        "risk_contribution": {t: None for t in raw},
        "excluded": excluded,
        "weights": {t: _num(w / total, 6) if total > 0 else 0.0 for t, w in raw.items()},
        "reason": None,
        "limited_by": None,
        "end_limited_by": None,
        "stale_in_last_period": [],
        "frequency": None,
        "frequency_limited_by": None,
        "benchmark": None,
        "data_version": _data_version(prices, tickers, kinds),
    }
    if total <= 0:
        result["reason"] = "no_assets"
        return result

    # An asset with no weight must not shorten the common history.
    held = {t: w / total for t, w in raw.items() if w > 0}
    used = {t: series[t] for t in held}
    slowest = _slowest(used)
    result["frequency"] = FREQUENCIES[slowest[1]] if slowest else "daily"
    if slowest and any((_low_frequency(s) or (0, "D"))[1] != slowest[1] for s in used.values()):
        result["frequency_limited_by"] = slowest[0]
    levels = _align(used)
    if len(levels) < 2:
        result["reason"] = "no_common_dates"
        return result

    result["limited_by"] = _start_limited_by(used, levels.index[0])
    result["end_limited_by"] = _end_limited_by(used, levels.index[-1])
    result["stale_in_last_period"] = [
        item
        for item in _stale_in_last_period(used, levels.index[-1], end)
        if item["ticker"] != result["end_limited_by"]
    ]

    returns = (levels / levels.shift() - 1).iloc[1:]
    mix = returns.mul(pd.Series(held)).sum(axis=1)
    period = slowest[1] if slowest else None
    measured = _measured_days(levels.index, used, period)
    rate = RiskFree(bills).over(measured[0], measured[-1])
    out = _performance(mix, levels.index[0], rate)
    growth = out["growth"]
    if len(mix) >= 2 and mix.std() > _EPS:
        shares = {t: w * returns[t].cov(mix) / mix.var() for t, w in held.items()}
        result["risk_contribution"] = {t: _num(shares.get(t, 0.0), 6) for t in raw}
    calendar = _calendar_returns(pd.Series(growth.to_numpy(), measured), period, end)
    if benchmark:
        result["benchmark"] = _compare_with_benchmark(
            growth, used, benchmark, prices, kinds, end, calendar
        )
    return {
        **result,
        "dates": _dates(levels.index),
        "index": [_num(v * 100) for v in growth],
        "drawdown": [_num(v) for v in out["drawdown"]],
        "calendar_returns": calendar,
        "ann_return": _num(out["ann_return"], 6),
        "ann_vol": _num(out["ann_vol"], 6),
        "sharpe": _num(out["sharpe"]),
        "risk_free": rate,
        "max_drawdown": _num(out["max_drawdown"], 6),
    }
