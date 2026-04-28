import pandas as pd
from fastapi import APIRouter, Query
from datetime import date as date_type
from services.correlation import cross_correlation_function, cointegration_test, _load_prices

router = APIRouter()


@router.get("/chart")
async def get_pair_chart(
    a: str = Query(...),
    b: str = Query(...),
    start: str = Query(...),
    end: str = Query(...),
):
    start_date = date_type.fromisoformat(start)
    end_date = date_type.fromisoformat(end)

    prices = await _load_prices([a, b], start_date, end_date)
    if prices.empty:
        return {"dates": [], "a": [], "b": []}

    dates = [str(d.date()) for d in prices.index]
    result: dict = {"dates": dates, "a": [], "b": []}

    for key, col in [("a", a), ("b", b)]:
        if col in prices.columns:
            series = prices[col]
            first_valid = series.first_valid_index()
            if first_valid is not None:
                base = series.loc[first_valid]
                normalized = (series / base * 100).round(4)
                result[key] = [
                    round(v, 4) if not pd.isna(v) else None
                    for v in normalized.tolist()
                ]

    return result


@router.get("/ccf")
async def get_ccf(
    a: str = Query(...),
    b: str = Query(...),
    start: str = Query(...),
    end: str = Query(...),
    max_lag: int = Query(30, ge=1, le=90),
):
    start_date = date_type.fromisoformat(start)
    end_date = date_type.fromisoformat(end)
    return await cross_correlation_function(a, b, start_date, end_date, max_lag)


@router.get("/cointegration")
async def get_cointegration(
    a: str = Query(...),
    b: str = Query(...),
    start: str = Query(...),
    end: str = Query(...),
):
    start_date = date_type.fromisoformat(start)
    end_date = date_type.fromisoformat(end)
    return await cointegration_test(a, b, start_date, end_date)
