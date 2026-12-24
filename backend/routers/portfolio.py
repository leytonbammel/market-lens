import math
from datetime import date
from typing import Literal

from fastapi import APIRouter, HTTPException, Query

from routers.correlations import cached, price_key
from routers.params import Base, RiskFreeRate, Ticker, parse_tickers
from services import correlation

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
    benchmark: Ticker = "SPY",
    base: Base = None,
    rf: RiskFreeRate = None,
):
    ticker_list, shares = _parse_weights(weights, tickers)
    share_key = ",".join(f"{w:.10g}" for w in shares)
    versions = await price_key([*ticker_list, benchmark], base, rf)  # the last ticker is the benchmark
    cache_key = f"portfolio:v14:{versions}:{share_key}:{start}:{end}"
    return await cached(
        cache_key,
        lambda: correlation.portfolio(ticker_list, shares, start, end, benchmark, base, rf),
    )


@router.get("/preset")
async def get_preset_weights(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
    method: Literal["inverse_volatility", "min_variance"] = Query(...),
    start: date = Query(...),
    end: date = Query(...),
    base: Base = None,
    rf: RiskFreeRate = None,
):
    ticker_list = parse_tickers(tickers)
    if not ticker_list:
        raise HTTPException(status_code=422, detail="Enter at least one ticker.")
    cache_key = f"preset:v9:{method}:{await price_key(ticker_list, base, rf)}:{start}:{end}"
    return await cached(
        cache_key, lambda: correlation.preset_weights(ticker_list, method, start, end, base, rf)
    )
