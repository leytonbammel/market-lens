from datetime import date

from fastapi import APIRouter, HTTPException, Query

from routers.params import ProviderTicker
from services.data_fetch import (
    FredNonRetryableError,
    fetch_fred_series,
    sanitize_error_detail,
)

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
    series_id: ProviderTicker,
    start: date = Query(...),
    end: date = Query(...),
):
    try:
        df = await fetch_fred_series(series_id, start, end)
    except FredNonRetryableError as exc:
        raise HTTPException(status_code=400, detail=sanitize_error_detail(str(exc)))
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=sanitize_error_detail(str(exc)))

    if df.empty:
        return {"dates": [], "values": [], "name": FRED_SERIES_NAMES.get(series_id, series_id)}

    return {
        "dates": df["ts"].dt.strftime("%Y-%m-%d").tolist(),
        "values": df["close"].round(4).tolist(),
        "name": FRED_SERIES_NAMES.get(series_id, series_id),
    }
