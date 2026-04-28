import numpy as np
import pandas as pd
from datetime import date
from typing import Any
from sqlalchemy import text
from db.timescale import AsyncSessionLocal


async def _load_prices(tickers: list[str], start: date, end: date) -> pd.DataFrame:
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("""
                SELECT ticker, ts, close
                FROM price_data
                WHERE ticker = ANY(:tickers)
                  AND ts >= :start AND ts <= :end
                ORDER BY ts ASC
            """),
            {"tickers": tickers, "start": start, "end": end},
        )
        rows = result.fetchall()

    if not rows:
        return pd.DataFrame()

    df = pd.DataFrame(rows, columns=["ticker", "ts", "close"])
    df["ts"] = pd.to_datetime(df["ts"])
    pivot = df.pivot_table(index="ts", columns="ticker", values="close", aggfunc="last")
    pivot.columns.name = None
    return pivot


async def rolling_correlation_matrix(
    tickers: list[str], start: date, end: date, window: int
) -> dict[str, dict[str, float]]:
    prices = await _load_prices(tickers, start, end)
    if prices.empty:
        return {}

    available = [t for t in tickers if t in prices.columns]
    if len(available) < 2:
        return {}

    prices = prices[available]
    # Forward-fill up to 5 days so crypto weekend data aligns with equity gaps
    prices = prices.ffill(limit=5)
    log_returns = np.log(prices / prices.shift(1)).replace([np.inf, -np.inf], np.nan).dropna(how="all")

    min_periods = max(int(window * 0.7), 10)

    if len(log_returns) < min_periods:
        rolling_corr = log_returns.corr(min_periods=min_periods)
        result: dict[str, dict[str, float]] = {}
        for t in available:
            if t in rolling_corr.index:
                result[t] = {
                    other: round(float(rolling_corr.loc[t, other]), 4)
                    for other in available
                    if other in rolling_corr.columns
                    and not np.isnan(rolling_corr.loc[t, other])
                }
        return result

    rolling = log_returns.rolling(window=window, min_periods=min_periods).corr()
    last_date = rolling.index.get_level_values(0).max()
    matrix = rolling.xs(last_date, level=0)

    result = {}
    for t in available:
        if t in matrix.index:
            result[t] = {
                other: round(float(matrix.loc[t, other]), 4)
                for other in available
                if other in matrix.columns and not np.isnan(matrix.loc[t, other])
            }

    return result


async def cross_correlation_function(
    ticker_a: str,
    ticker_b: str,
    start: date,
    end: date,
    max_lag: int = 30,
) -> dict[str, Any]:
    from statsmodels.tsa.stattools import ccf as sm_ccf

    prices = await _load_prices([ticker_a, ticker_b], start, end)
    if prices.empty or ticker_a not in prices.columns or ticker_b not in prices.columns:
        return {"lags": [], "n": 0}

    returns = np.log(prices / prices.shift(1)).dropna()
    if len(returns) < 10:
        return {"lags": [], "n": 0}

    a = returns[ticker_a].values
    b = returns[ticker_b].values
    n = len(a)

    ccf_pos = sm_ccf(a, b, nlags=max_lag, adjusted=False)
    ccf_neg = sm_ccf(b, a, nlags=max_lag, adjusted=False)

    # statsmodels ccf returns an array of length nlags (not nlags+1 in all versions)
    actual_neg = len(ccf_neg)
    actual_pos = len(ccf_pos)

    lags: list[dict[str, Any]] = []
    for lag in range(min(max_lag, actual_neg - 1), 0, -1):
        lags.append({"lag": -lag, "corr": round(float(ccf_neg[lag]), 4)})
    for lag in range(actual_pos):
        lags.append({"lag": lag, "corr": round(float(ccf_pos[lag]), 4)})

    return {"lags": lags, "n": n}


async def cointegration_test(
    ticker_a: str,
    ticker_b: str,
    start: date,
    end: date,
) -> dict[str, Any]:
    from statsmodels.tsa.stattools import coint

    prices = await _load_prices([ticker_a, ticker_b], start, end)
    if prices.empty or ticker_a not in prices.columns or ticker_b not in prices.columns:
        return {
            "is_cointegrated": False,
            "p_value": 1.0,
            "interpretation": "Insufficient data to run test.",
        }

    aligned = prices[[ticker_a, ticker_b]].dropna()
    if len(aligned) < 30:
        return {
            "is_cointegrated": False,
            "p_value": 1.0,
            "interpretation": "Not enough overlapping data points (need ≥30) to run test.",
        }

    try:
        _score, p_value, _crit = coint(aligned[ticker_a], aligned[ticker_b])
        is_cointegrated = bool(p_value < 0.05)

        if is_cointegrated:
            interpretation = (
                f"These two assets appear to be cointegrated (p = {p_value:.3f}). "
                "Their prices tend to move together over time, and short-term divergences "
                "tend to revert back toward a stable long-run relationship."
            )
        elif p_value < 0.10:
            interpretation = (
                f"Weak evidence of cointegration (p = {p_value:.3f}). "
                "There may be a loose long-run relationship, but it is not statistically "
                "strong enough to rely on at the 5% level."
            )
        else:
            interpretation = (
                f"No evidence of cointegration (p = {p_value:.3f}). "
                "These assets do not share a stable long-run price relationship. "
                "Divergences between them do not reliably mean-revert."
            )

        return {
            "is_cointegrated": is_cointegrated,
            "p_value": round(float(p_value), 4),
            "interpretation": interpretation,
        }
    except Exception as e:
        return {
            "is_cointegrated": False,
            "p_value": 1.0,
            "interpretation": f"Test could not be completed: {e}",
        }
