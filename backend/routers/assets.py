from datetime import date

from fastapi import APIRouter, Query
from pydantic import BaseModel
import httpx
from routers.params import parse_tickers
from services.cache import cache_get, cache_set
from services.correlation import asset_stats

router = APIRouter()

FRED_TICKERS = [
    {"ticker": "FRED:DGS10", "name": "10-Year Treasury Yield", "type": "macro"},
    {"ticker": "FRED:T10Y2Y", "name": "Yield Curve (10Y-2Y Spread)", "type": "macro"},
    {"ticker": "FRED:CPIAUCSL", "name": "CPI (Inflation)", "type": "macro"},
    {"ticker": "FRED:DEXUSEU", "name": "USD/EUR Exchange Rate", "type": "macro"},
    {"ticker": "FRED:DCOILWTICO", "name": "WTI Crude Oil", "type": "macro"},
    {"ticker": "FRED:BAMLH0A0HYM2", "name": "High Yield Credit Spread", "type": "macro"},
]


@router.get("/search")
async def search_assets(q: str = Query(..., min_length=1)):
    cache_key = f"search:{q.lower().strip()}"
    cached = cache_get(cache_key)
    if cached is not None:
        return cached

    results = []
    q_lower = q.lower()

    for ft in FRED_TICKERS:
        if q_lower in ft["ticker"].lower() or q_lower in ft["name"].lower():
            results.append(ft)

    try:
        async with httpx.AsyncClient(timeout=10, headers={"User-Agent": "Mozilla/5.0"}) as client:
            resp = await client.get(
                "https://query1.finance.yahoo.com/v1/finance/search",
                params={"q": q, "newsCount": 0, "quotesCount": 10, "enableFuzzyQuery": "true"},
            )
            resp.raise_for_status()
            quotes = resp.json().get("quotes", [])
        for quote in quotes:
            symbol = quote.get("symbol", "")
            if not symbol:
                continue
            name = quote.get("longname") or quote.get("shortname") or symbol
            raw_type = (quote.get("quoteType") or "stock").lower()
            if raw_type == "cryptocurrency":
                type_str = "crypto"
            elif raw_type == "etf":
                type_str = "etf"
            else:
                type_str = "stock"
            results.append({"ticker": symbol, "name": name, "type": type_str})
    except Exception:
        # Yahoo Finance search unavailable — return only FRED matches
        pass

    cache_set(cache_key, results, ttl=86400)
    return results


@router.get("/stats")
async def get_asset_stats(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
    start: date = Query(...),
    end: date = Query(...),
):
    return await asset_stats(parse_tickers(tickers), start, end)


class LoadRequest(BaseModel):
    tickers: list[str]
    start: str = "2020-01-01"
    end: str = "2024-12-31"


@router.post("/load")
async def load_assets(body: LoadRequest):
    from workers.tasks import ingest_ticker, ingest_fred

    job_ids = []
    for ticker in body.tickers:
        if ticker.startswith("FRED:"):
            task = ingest_fred.delay(ticker, body.start, body.end)
        else:
            task = ingest_ticker.delay(ticker, body.start, body.end)
        job_ids.append({"ticker": ticker, "job_id": task.id})

    return {"jobs": job_ids}
