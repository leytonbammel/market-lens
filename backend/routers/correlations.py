from collections.abc import Awaitable, Callable
from datetime import date
from typing import Any

from fastapi import APIRouter, Query

from routers.params import Base, Ticker, parse_tickers
from services import correlation
from services.cache import cache_get, cache_set, get_ticker_versions
from services.single_flight import share
from services.stats import RISK_FREE_TICKER

router = APIRouter()


def version_key(tickers: list[str]) -> str:
    """Changes whenever any of the tickers is re-ingested."""
    versions = get_ticker_versions(tickers)
    return "|".join(f"{t}@{versions.get(t, 0)}" for t in tickers)


async def price_key(tickers: list[str], base: str | None, rf: str | None = None) -> str:
    """version_key, which also changes with the base currency and with the rates it needs.

    `rf` adds the risk-free rate in the same way.
    """
    key = version_key(tickers)
    if rf:
        key = f"{key}|rf:{rf}|{version_key([RISK_FREE_TICKER])}"
    if base is None:
        return key
    return f"{key}|in:{base}|{version_key(await correlation.fx_tickers(tickers, base))}"


async def cached(key: str, compute: Callable[[], Awaitable[tuple[Any, bool]]]) -> Any:
    """The stored result, or a new one, which overlapping identical requests share.

    `compute` also says whether to store it: a missing ticker may still be loading.
    """
    stored = cache_get(key)
    if stored is not None:
        return stored

    async def run() -> Any:
        result, complete = await compute()
        if complete:
            cache_set(key, result, ttl=3600)
        return result

    return await share(key, run)


@router.get("/matrix")
async def get_correlation_matrix(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
    start: date = Query(...),
    end: date = Query(...),
    window: int = Query(90, ge=10, le=365),
    base: Base = None,
):
    ticker_list = parse_tickers(tickers)
    # Bump the version when the shape or the statistics (e.g. a ticker's kind) change.
    cache_key = f"corr:v6:{await price_key(ticker_list, base)}:{start}:{end}:{window}"

    async def compute():
        result = await correlation.rolling_correlation_matrix(ticker_list, start, end, window, base)
        return result, not result["missing"]

    return await cached(cache_key, compute)


@router.get("/leadlag")
async def get_lead_lag(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
    start: date = Query(...),
    end: date = Query(...),
    max_lag: int = Query(10, ge=1, le=60),
    base: Base = None,
):
    ticker_list = parse_tickers(tickers)
    cache_key = f"leadlag:v5:{await price_key(ticker_list, base)}:{start}:{end}:{max_lag}"
    return await cached(
        cache_key, lambda: correlation.lead_lag(ticker_list, start, end, max_lag, base)
    )


@router.get("/diversification")
async def get_diversification(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
    start: date = Query(...),
    end: date = Query(...),
    window: int = Query(90, ge=10, le=365),
    base: Base = None,
):
    ticker_list = parse_tickers(tickers)
    cache_key = f"div:v4:{await price_key(ticker_list, base)}:{start}:{end}:{window}"
    return await cached(
        cache_key, lambda: correlation.diversification(ticker_list, start, end, window, base)
    )


@router.get("/stress")
async def get_stress_correlations(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
    start: date = Query(...),
    end: date = Query(...),
    benchmark: Ticker = "SPY",
    base: Base = None,
):
    ticker_list = parse_tickers(tickers)
    versions = await price_key([*ticker_list, benchmark], base)  # the last is the benchmark
    cache_key = f"stress:v6:{versions}:{start}:{end}"
    return await cached(
        cache_key,
        lambda: correlation.stress_correlations(ticker_list, start, end, benchmark, base),
    )
