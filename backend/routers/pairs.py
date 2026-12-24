from datetime import date

from fastapi import APIRouter, Query

from routers.params import Base, Ticker
from services import correlation

router = APIRouter()


@router.get("/chart")
async def get_pair_chart(
    a: Ticker,
    b: Ticker,
    start: date = Query(...),
    end: date = Query(...),
    base: Base = None,
):
    return await correlation.pair_chart(a, b, start, end, base)


@router.get("/ccf")
async def get_ccf(
    a: Ticker,
    b: Ticker,
    start: date = Query(...),
    end: date = Query(...),
    max_lag: int = Query(30, ge=1, le=90),
    base: Base = None,
):
    return await correlation.cross_correlation_function(a, b, start, end, max_lag, base)


@router.get("/rolling")
async def get_rolling(
    a: Ticker,
    b: Ticker,
    start: date = Query(...),
    end: date = Query(...),
    window: int = Query(90, ge=10, le=365),
    base: Base = None,
):
    return await correlation.rolling_pair(a, b, start, end, window, base)


@router.get("/cointegration")
async def get_cointegration(
    a: Ticker,
    b: Ticker,
    start: date = Query(...),
    end: date = Query(...),
    base: Base = None,
):
    return await correlation.cointegration_test(a, b, start, end, base)


@router.get("/scatter")
async def get_scatter(
    a: Ticker,
    b: Ticker,
    start: date = Query(...),
    end: date = Query(...),
    base: Base = None,
):
    return await correlation.pair_scatter(a, b, start, end, base)
