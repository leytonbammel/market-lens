from datetime import date

from fastapi import APIRouter, Query

from routers.params import Ticker, parse_tickers
from services import correlation
from services.cache import cache_get, cache_set, get_ticker_versions
from services.correlation import rolling_correlation_matrix

router = APIRouter()


def version_key(tickers: list[str]) -> str:
    """Changes whenever any of the tickers is re-ingested."""
    versions = get_ticker_versions(tickers)
    return "|".join(f"{t}@{versions.get(t, 0)}" for t in tickers)


@router.get("/matrix")
async def get_correlation_matrix(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
    start: date = Query(...),
    end: date = Query(...),
    window: int = Query(90, ge=10, le=365),
):
    ticker_list = parse_tickers(tickers)
    # Bump the version when the shape or the statistics (e.g. a ticker's kind) change.
    cache_key = f"corr:v3:{version_key(ticker_list)}:{start}:{end}:{window}"
    cached = cache_get(cache_key)
    if cached is not None:
        return cached

    result = await rolling_correlation_matrix(ticker_list, start, end, window)
    if not result["missing"]:  # a missing ticker may still be loading
        cache_set(cache_key, result, ttl=3600)
    return result


@router.get("/leadlag")
async def get_lead_lag(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
    start: date = Query(...),
    end: date = Query(...),
    max_lag: int = Query(10, ge=1, le=60),
):
    ticker_list = parse_tickers(tickers)
    cache_key = f"leadlag:v2:{version_key(ticker_list)}:{start}:{end}:{max_lag}"
    cached = cache_get(cache_key)
    if cached is not None:
        return cached

    result, complete = await correlation.lead_lag(ticker_list, start, end, max_lag)
    if complete:  # a missing ticker may still be loading
        cache_set(cache_key, result, ttl=3600)
    return result


@router.get("/diversification")
async def get_diversification(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
    start: date = Query(...),
    end: date = Query(...),
    window: int = Query(90, ge=10, le=365),
):
    ticker_list = parse_tickers(tickers)
    cache_key = f"div:v1:{version_key(ticker_list)}:{start}:{end}:{window}"
    cached = cache_get(cache_key)
    if cached is not None:
        return cached

    result, complete = await correlation.diversification(ticker_list, start, end, window)
    if complete:  # a missing ticker may still be loading
        cache_set(cache_key, result, ttl=3600)
    return result


@router.get("/stress")
async def get_stress_correlations(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
    start: date = Query(...),
    end: date = Query(...),
    benchmark: Ticker = "SPY",
):
    ticker_list = parse_tickers(tickers)
    versions = version_key([*ticker_list, benchmark])
    cache_key = f"stress:v3:{versions}:{start}:{end}"  # the last ticker is the benchmark
    cached = cache_get(cache_key)
    if cached is not None:
        return cached

    result, complete = await correlation.stress_correlations(ticker_list, start, end, benchmark)
    if complete:  # a missing ticker may still be loading
        cache_set(cache_key, result, ttl=3600)
    return result
