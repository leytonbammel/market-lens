import hashlib
import math
from datetime import date
from typing import Literal

from fastapi import APIRouter, HTTPException, Query

from routers.correlations import cached, version_key
from routers.params import Ticker, parse_tickers
from services import correlation

router = APIRouter()


def _data_version(tickers_version_key: str) -> str:
    """Short opaque hash of the basket's ticker version keys."""
    return hashlib.sha256(tickers_version_key.encode()).hexdigest()[:12]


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
    benchmark: Ticker = "SPY",
):
    ticker_list, shares = _parse_weights(weights, tickers)
    share_key = ",".join(f"{w:.10g}" for w in shares)
    versions = version_key([*ticker_list, benchmark])  # the last ticker is the benchmark
    basket_versions = versions.rsplit("|", 1)[0]
    dv = _data_version(basket_versions)
    cache_key = f"portfolio:v8:{versions}:{share_key}:{start}:{end}"

    async def compute():
        result, complete = await correlation.portfolio(ticker_list, shares, start, end, benchmark)
        return {**result, "data_version": dv}, complete

    return await cached(cache_key, compute)


@router.get("/preset")
async def get_preset_weights(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
    method: Literal["inverse_volatility", "min_variance"] = Query(...),
    start: date = Query(...),
    end: date = Query(...),
):
    ticker_list = parse_tickers(tickers)
    if not ticker_list:
        raise HTTPException(status_code=422, detail="Enter at least one ticker.")
    versions = version_key(ticker_list)
    dv = _data_version(versions)
    cache_key = f"preset:v2:{method}:{versions}:{start}:{end}"

    async def compute():
        result, complete = await correlation.preset_weights(ticker_list, method, start, end)
        return {**result, "data_version": dv}, complete

    return await cached(cache_key, compute)
