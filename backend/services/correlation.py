"""Loads prices and runs the pure functions in services.stats off the event loop."""
import asyncio
from datetime import date
from typing import Any

import pandas as pd
from fastapi.responses import JSONResponse
from sqlalchemy import text

from db.timescale import AsyncSessionLocal
from services import stats
from services.cache import get_ticker_versions
from services.csv_import import is_csv_ticker
from services.single_flight import share


async def _load_prices(
    tickers: list[str], start: date, end: date
) -> tuple[pd.DataFrame, dict[str, str]]:
    """Prices in the range, and the stored kinds, even of series without any there.

    A FRED series has none until its metadata is fetched: services.stats then falls back.
    """
    kinds: dict[str, str] = {}
    imported = [t for t in tickers if is_csv_ticker(t)]
    fred = [t for t in tickers if t.startswith("FRED:")]
    async with AsyncSessionLocal() as session:
        if imported or fred:
            # One snapshot for all queries: a replacement may change values and kind together.
            await session.connection(execution_options={"isolation_level": "REPEATABLE READ"})
        if fred:
            stored = await session.execute(
                text(
                    "SELECT ticker, units, frequency FROM fred_series "
                    "WHERE ticker = ANY(:tickers)"
                ),
                {"tickers": fred},
            )
            kinds.update(
                (ticker, stats.fred_kind(units, frequency))
                for ticker, units, frequency in stored.fetchall()
            )
            # Over all stored dates: the kind must not change with the requested range.
            signed = await session.execute(
                text(
                    "SELECT DISTINCT ticker FROM price_data "
                    "WHERE ticker = ANY(:tickers) AND close <= 0"
                ),
                {"tickers": fred},
            )
            kinds = stats.signed_kinds([ticker for (ticker,) in signed.fetchall()], kinds)
        if imported:
            stored = await session.execute(
                text(
                    "SELECT ticker, MIN(kind) FROM uploaded_series "
                    "WHERE ticker = ANY(:tickers) GROUP BY ticker"
                ),
                {"tickers": imported},
            )
            kinds.update((ticker, kind) for ticker, kind in stored.fetchall())
        result = await session.execute(
            text("""
                SELECT ticker, ts, close
                FROM price_data
                WHERE ticker = ANY(:tickers)
                  AND ts >= :start AND ts <= :end
                UNION ALL
                SELECT ticker, ts, close
                FROM uploaded_series
                WHERE ticker = ANY(:tickers)
                  AND ts >= :start AND ts <= :end
                ORDER BY ts ASC
            """),
            {"tickers": tickers, "start": start, "end": end},
        )
        rows = result.fetchall()

    if not rows:
        return pd.DataFrame(), kinds

    df = pd.DataFrame(rows, columns=["ticker", "ts", "close"])
    df["ts"] = pd.to_datetime(df["ts"], utc=True)
    pivot = df.pivot_table(index="ts", columns="ticker", values="close", aggfunc="last")
    pivot.columns.name = None
    return pivot, kinds


async def _shared_prices(
    tickers: list[str], start: date, end: date
) -> tuple[pd.DataFrame, dict[str, str]]:
    """_load_prices, run once for the cards of a view that ask for the same prices together."""
    versions = get_ticker_versions(tickers)
    key = ("prices", tuple((t, versions.get(t, 0)) for t in tickers), start, end)
    prices, kinds = await share(key, lambda: _load_prices(tickers, start, end))
    return prices, stats.measured_kinds(prices, kinds)


async def rolling_correlation_matrix(
    tickers: list[str], start: date, end: date, window: int
) -> dict[str, Any]:
    prices, kinds = await _shared_prices(tickers, start, end)
    return await asyncio.to_thread(stats.correlation_matrix, prices, tickers, window, kinds)


async def asset_stats(tickers: list[str], start: date, end: date) -> list[dict[str, Any]]:
    prices, kinds = await _shared_prices(tickers, start, end)
    return await asyncio.to_thread(stats.asset_stats, prices, tickers, kinds)


async def asset_series(tickers: list[str], start: date, end: date) -> JSONResponse:
    prices, kinds = await _shared_prices(tickers, start, end)
    # The payload is large, so it is serialised in the worker thread as well.
    return await asyncio.to_thread(
        lambda: JSONResponse(stats.asset_series(prices, tickers, kinds))
    )


async def asset_coverage(tickers: list[str]) -> list[dict[str, Any]]:
    if not tickers:
        return []
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("""
                SELECT ticker, MIN(ts) AS first_ts, MAX(ts) AS last_ts, COUNT(*) AS rows
                FROM price_data
                WHERE ticker = ANY(:tickers)
                GROUP BY ticker
                UNION ALL
                SELECT ticker, MIN(ts), MAX(ts), COUNT(*)
                FROM uploaded_series
                WHERE ticker = ANY(:tickers)
                GROUP BY ticker
            """),
            {"tickers": tickers},
        )
        rows = result.fetchall()

    by_ticker: dict[str, dict[str, Any]] = {}
    for ticker, first_ts, last_ts, count in rows:
        first_str = first_ts.date().isoformat() if hasattr(first_ts, "date") else str(first_ts)[:10]
        last_str = last_ts.date().isoformat() if hasattr(last_ts, "date") else str(last_ts)[:10]
        by_ticker[str(ticker)] = {
            "ticker": str(ticker),
            "first": first_str,
            "last": last_str,
            "rows": int(count),
        }

    return [by_ticker[t] for t in tickers if t in by_ticker]


async def lead_lag(
    tickers: list[str], start: date, end: date, max_lag: int
) -> tuple[dict[str, Any], bool]:
    """The scan, and whether every ticker had data (so it is safe to cache)."""
    prices, kinds = await _shared_prices(tickers, start, end)
    complete = all(t in prices.columns for t in tickers)
    return await asyncio.to_thread(stats.lead_lag, prices, tickers, max_lag, kinds), complete


async def diversification(
    tickers: list[str], start: date, end: date, window: int
) -> tuple[dict[str, Any], bool]:
    """The summary, and whether every ticker had data (so it is safe to cache)."""
    prices, kinds = await _shared_prices(tickers, start, end)
    complete = all(t in prices.columns for t in tickers)
    result = await asyncio.to_thread(stats.diversification, prices, tickers, window, kinds)
    return result, complete


async def stress_correlations(
    tickers: list[str], start: date, end: date, benchmark: str
) -> tuple[dict[str, Any], bool]:
    """The split matrices, and whether every ticker had data (so it is safe to cache)."""
    wanted = list(dict.fromkeys([*tickers, benchmark]))
    prices, kinds = await _shared_prices(wanted, start, end)
    complete = all(t in prices.columns for t in wanted)
    result = await asyncio.to_thread(
        stats.stress_correlations, prices, tickers, benchmark, kinds
    )
    return result, complete


async def portfolio(
    tickers: list[str], weights: list[float], start: date, end: date, benchmark: str
) -> tuple[dict[str, Any], bool]:
    """The portfolio, and whether every ticker had data (so it is safe to cache)."""
    wanted = list(dict.fromkeys([*tickers, benchmark]))
    prices, kinds = await _shared_prices(wanted, start, end)
    complete = all(t in prices.columns for t in wanted)
    known_until = min(end, date.today())
    result = await asyncio.to_thread(
        stats.portfolio, prices, tickers, weights, kinds, known_until, benchmark
    )
    return result, complete


async def preset_weights(
    tickers: list[str], method: str, start: date, end: date
) -> tuple[dict[str, Any], bool]:
    """The weights, and whether every ticker had data (so they are safe to cache)."""
    prices, kinds = await _shared_prices(tickers, start, end)
    complete = all(t in prices.columns for t in tickers)
    return await asyncio.to_thread(stats.preset_weights, prices, tickers, method, kinds), complete


async def _run_pair(func, a: str, b: str, start: date, end: date, *args) -> dict[str, Any]:
    prices, kinds = await _shared_prices([a, b], start, end)
    series = [
        prices[t] if t in prices.columns else pd.Series(dtype=float, index=pd.DatetimeIndex([]))
        for t in (a, b)
    ]
    return await asyncio.to_thread(
        func, *series, stats.kind_of(a, kinds), stats.kind_of(b, kinds), *args
    )


async def pair_chart(a: str, b: str, start: date, end: date) -> dict[str, Any]:
    return await _run_pair(stats.pair_chart, a, b, start, end)


async def cross_correlation_function(
    a: str, b: str, start: date, end: date, max_lag: int = 30
) -> dict[str, Any]:
    return await _run_pair(stats.cross_correlation, a, b, start, end, max_lag)


async def rolling_pair(a: str, b: str, start: date, end: date, window: int) -> dict[str, Any]:
    return await _run_pair(stats.rolling_pair, a, b, start, end, window)


async def pair_scatter(a: str, b: str, start: date, end: date) -> dict[str, Any]:
    return await _run_pair(stats.pair_scatter, a, b, start, end, a, b)


async def cointegration_test(a: str, b: str, start: date, end: date) -> dict[str, Any]:
    return await _run_pair(stats.cointegration, a, b, start, end)
