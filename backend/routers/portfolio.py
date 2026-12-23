import math
from datetime import date

from fastapi import APIRouter, HTTPException, Query

from routers.correlations import version_key
from routers.params import parse_tickers
from services import correlation
from services.cache import cache_get, cache_set

router = APIRouter()


def _parse_weights(raw: str, tickers: str) -> tuple[list[str], list[float]]:
    """Tickers with normalised weights; 422 unless they pair up one to one."""

    def fail(detail: str):
        raise HTTPException(status_code=422, detail=detail)

    names = parse_tickers(tickers)
    # parse_tickers drops blanks and repeats, which would shift the weights.
    if not names or len(names) != len(tickers.split(",")):
        fail("Tickers must be a list without blanks or repeats.")
    try:
        weights = [float(w) for w in raw.split(",")]
    except ValueError:
        fail("Weights must be numbers.")
    if len(weights) != len(names):
        fail(f"Expected {len(names)} weights, one per ticker, but got {len(weights)}.")
    total = sum(weights)
    if not all(w >= 0 for w in weights) or not 0 < total < math.inf:
        fail("Weights must be finite and not negative, and must not all be zero.")
    return names, [w / total for w in weights]


@router.get("")
async def get_portfolio(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
    weights: str = Query(..., description="Comma-separated weights in the same order"),
    start: date = Query(...),
    end: date = Query(...),
):
    ticker_list, shares = _parse_weights(weights, tickers)
    share_key = ",".join(f"{w:.10g}" for w in shares)
    cache_key = f"portfolio:v1:{version_key(ticker_list)}:{share_key}:{start}:{end}"
    cached = cache_get(cache_key)
    if cached is not None:
        return cached

    result, complete = await correlation.portfolio(ticker_list, shares, start, end)
    if complete:  # a missing ticker may still be loading
        cache_set(cache_key, result, ttl=3600)
    return result
