from datetime import date

from fastapi import APIRouter, Query

from services import correlation

router = APIRouter()


@router.get("/chart")
async def get_pair_chart(
    a: str = Query(...),
    b: str = Query(...),
    start: date = Query(...),
    end: date = Query(...),
):
    return await correlation.pair_chart(a, b, start, end)


@router.get("/ccf")
async def get_ccf(
    a: str = Query(...),
    b: str = Query(...),
    start: date = Query(...),
    end: date = Query(...),
    max_lag: int = Query(30, ge=1, le=90),
):
    return await correlation.cross_correlation_function(a, b, start, end, max_lag)


@router.get("/rolling")
async def get_rolling(
    a: str = Query(...),
    b: str = Query(...),
    start: date = Query(...),
    end: date = Query(...),
    window: int = Query(90, ge=10, le=365),
):
    return await correlation.rolling_pair(a, b, start, end, window)


@router.get("/cointegration")
async def get_cointegration(
    a: str = Query(...),
    b: str = Query(...),
    start: date = Query(...),
    end: date = Query(...),
):
    return await correlation.cointegration_test(a, b, start, end)


@router.get("/scatter")
async def get_scatter(
    a: str = Query(...),
    b: str = Query(...),
    start: date = Query(...),
    end: date = Query(...),
):
    return await correlation.pair_scatter(a, b, start, end)
