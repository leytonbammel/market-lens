from fastapi import APIRouter, Query
from datetime import date
from services.data_fetch import fetch_fred_series

router = APIRouter()

FRED_SERIES_NAMES = {
    "FRED:DGS10": "10-Year Treasury Yield",
    "FRED:T10Y2Y": "Yield Curve (10Y-2Y Spread)",
    "FRED:CPIAUCSL": "CPI (Inflation)",
    "FRED:DEXUSEU": "USD/EUR Exchange Rate",
    "FRED:DCOILWTICO": "WTI Crude Oil",
    "FRED:BAMLH0A0HYM2": "High Yield Credit Spread",
}


@router.get("/series")
async def get_macro_series(
    series_id: str = Query(...),
    start: date = Query(...),
    end: date = Query(...),
):
    df = await fetch_fred_series(series_id, start, end)
    if df.empty:
        return {"dates": [], "values": [], "name": FRED_SERIES_NAMES.get(series_id, series_id)}

    return {
        "dates": df["ts"].dt.strftime("%Y-%m-%d").tolist(),
        "values": df["close"].round(4).tolist(),
        "name": FRED_SERIES_NAMES.get(series_id, series_id),
    }
