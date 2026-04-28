from fastapi import APIRouter, Query
from datetime import date as date_type
from services.correlation import rolling_correlation_matrix
from services.cache import cache_get, cache_set

router = APIRouter()


@router.get("/matrix")
async def get_correlation_matrix(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
    start: str = Query(...),
    end: str = Query(...),
    window: int = Query(90, ge=5, le=365),
):
    ticker_list = [t.strip() for t in tickers.split(",") if t.strip()]
    if len(ticker_list) < 2:
        return {}

    cache_key = f"corr:{'|'.join(sorted(ticker_list))}:{start}:{end}:{window}"
    cached = cache_get(cache_key)
    if cached is not None:
        return cached

    start_date = date_type.fromisoformat(start)
    end_date = date_type.fromisoformat(end)

    matrix = await rolling_correlation_matrix(ticker_list, start_date, end_date, window)
    cache_set(cache_key, matrix, ttl=3600)
    return matrix
