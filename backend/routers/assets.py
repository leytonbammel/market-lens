import asyncio
from datetime import date, timedelta
import logging
import re

from celery.result import AsyncResult
from fastapi import APIRouter, HTTPException, Query
import httpx
from pydantic import BaseModel, Field, field_validator, model_validator

from routers.params import MAX_TICKERS, check_provider_ticker, is_valid_ticker, parse_tickers
from services.cache import cache_get, cache_set
from services.correlation import asset_coverage, asset_series, asset_stats
from services.csv_import import is_csv_ticker
from services.data_fetch import sanitize_error_detail
from services.fetch_log import plan_load, touch_and_get_fetch_logs
from workers.celery_app import celery_app

router = APIRouter()
logger = logging.getLogger(__name__)

EARLIEST_START = date(1900, 1, 1)
MAX_JOB_IDS = 50
FETCH_LOG_TIMEOUT_SECONDS = 5

FRED_TICKERS = [
    {"ticker": "FRED:DGS10", "name": "10-Year Treasury Yield", "type": "macro"},
    {"ticker": "FRED:T10Y2Y", "name": "Yield Curve (10Y-2Y Spread)", "type": "macro"},
    {"ticker": "FRED:CPIAUCSL", "name": "CPI (Inflation)", "type": "macro"},
    {"ticker": "FRED:DEXUSEU", "name": "USD/EUR Exchange Rate", "type": "macro"},
    {"ticker": "FRED:DCOILWTICO", "name": "WTI Crude Oil", "type": "macro"},
    {"ticker": "FRED:BAMLH0A0HYM2", "name": "High Yield Credit Spread", "type": "macro"},
]

# Yahoo's quoteType for everything that is not a plain stock.
YAHOO_TYPES = {
    "CRYPTOCURRENCY": "crypto",
    "ETF": "etf",
    "INDEX": "index",
    "FUTURE": "future",
    "CURRENCY": "fx",
    "MUTUALFUND": "fund",
}
SHARE_CLASS_RE = re.compile(r"([A-Za-z]{1,5})\.([ABab])")  # BRK.B, which Yahoo writes as BRK-B


@router.get("/search")
async def search_assets(q: str = Query(..., min_length=1)):
    cache_key = f"search:v3:{q.lower().strip()}"
    cached = cache_get(cache_key)
    if cached is not None:
        return cached

    results = []
    q_lower = q.lower()

    for ft in FRED_TICKERS:
        if q_lower in ft["ticker"].lower() or q_lower in ft["name"].lower():
            results.append(ft)

    share_class = SHARE_CLASS_RE.fullmatch(q.strip())
    yahoo_query = "-".join(share_class.groups()).upper() if share_class else q
    yahoo_ok = False
    try:
        async with httpx.AsyncClient(timeout=10, headers={"User-Agent": "Mozilla/5.0"}) as client:
            resp = await client.get(
                "https://query1.finance.yahoo.com/v1/finance/search",
                params={"q": yahoo_query, "newsCount": 0, "quotesCount": 10, "enableFuzzyQuery": "true"},
            )
            resp.raise_for_status()
            quotes = resp.json().get("quotes", [])
        for quote in quotes:
            symbol = quote.get("symbol", "")
            if not is_valid_ticker(symbol) or is_csv_ticker(symbol):  # it could not be loaded
                continue
            quote_type = str(quote.get("quoteType") or "").upper()
            if quote_type == "OPTION":  # contracts crowd out the share itself
                continue
            name = quote.get("longname") or quote.get("shortname") or symbol
            type_str = YAHOO_TYPES.get(quote_type, "stock")
            results.append({"ticker": symbol, "name": name, "type": type_str})
        yahoo_ok = True
    except Exception as exc:
        # Yahoo refuses some queries (such as "日本") with a 400: those have no match.
        refused = isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code == 400
        if not results and not refused:
            raise HTTPException(status_code=503, detail="Yahoo Finance search is unavailable.")
        # Otherwise the FRED matches are returned, without caching.

    if yahoo_ok:
        cache_set(cache_key, results, ttl=86400)
    return results


@router.get("/stats")
async def get_asset_stats(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
    start: date = Query(...),
    end: date = Query(...),
):
    return await asset_stats(parse_tickers(tickers), start, end)


@router.get("/series")
async def get_asset_series(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
    start: date = Query(...),
    end: date = Query(...),
):
    return await asset_series(parse_tickers(tickers), start, end)


@router.get("/coverage")
async def get_asset_coverage(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
):
    return await asset_coverage(parse_tickers(tickers))


class LoadRequest(BaseModel):
    tickers: list[str]
    start: date = date(2020, 1, 1)
    end: date = Field(default_factory=date.today)
    force: bool = False

    @field_validator("tickers")
    @classmethod
    def validate_tickers(cls, v: list[str]) -> list[str]:
        if not v or len(v) > MAX_TICKERS:
            raise ValueError(f"Between 1 and {MAX_TICKERS} tickers are required.")
        cleaned: list[str] = []
        for raw in v:
            t = check_provider_ticker(raw)
            if t not in cleaned:
                cleaned.append(t)
        return cleaned

    @model_validator(mode="after")
    def validate_date_order(self) -> "LoadRequest":
        # Clients east of UTC can already be on tomorrow's date; anything later has no
        # data and overflows date arithmetic.
        self.end = min(self.end, date.today() + timedelta(days=1))
        self.start = max(self.start, EARLIEST_START)
        if self.start > self.end:
            raise ValueError("start must be on or before end.")
        return self


@router.post("/load")
async def load_assets(body: LoadRequest):
    from workers.tasks import ingest_ticker, ingest_fred

    try:
        entries = await asyncio.wait_for(
            touch_and_get_fetch_logs(body.tickers),
            timeout=FETCH_LOG_TIMEOUT_SECONDS,
        )
    except Exception as exc:
        logger.warning(
            "fetch_log lookup failed (%s); enqueueing all tickers.",
            type(exc).__name__,
        )
        entries = {}

    to_fetch, fresh = plan_load(
        body.tickers,
        body.start,
        body.end,
        entries,
        force=body.force,
    )

    job_ids = []
    for ticker, fetch_start, fetch_end in to_fetch:
        start_str = fetch_start.isoformat()
        end_str = fetch_end.isoformat()
        ingest = ingest_fred if ticker.startswith("FRED:") else ingest_ticker
        try:
            task = ingest.delay(ticker, start_str, end_str)
        except Exception as exc:
            logger.warning(
                "Queued %d of %d jobs before the broker failed (%s).",
                len(job_ids),
                len(to_fetch),
                type(exc).__name__,
            )
            if not job_ids:
                raise HTTPException(status_code=503, detail="The job queue is unavailable.")
            # Report the queued jobs: after an error the client sends the whole batch again.
            break
        job_ids.append({"ticker": ticker, "job_id": task.id})

    return {"jobs": job_ids, "fresh": fresh}


def _job_status(job_id: str) -> dict:
    try:
        res = AsyncResult(job_id, app=celery_app)
        celery_state = res.state
        result = res.result
    except Exception as exc:
        return {
            "job_id": job_id,
            "state": "error",
            "detail": sanitize_error_detail(str(exc)),
        }

    if celery_state in ("PENDING", "RECEIVED"):
        return {"job_id": job_id, "state": "pending", "detail": None}

    if celery_state == "STARTED":
        return {"job_id": job_id, "state": "running", "detail": None}

    if celery_state == "RETRY":  # result is the exception that caused the retry
        detail = sanitize_error_detail(str(result)) if result is not None else None
        return {"job_id": job_id, "state": "retrying", "detail": detail}

    if celery_state == "SUCCESS":
        if isinstance(result, dict):
            status = result.get("status")
            if status == "no_data":
                detail = result.get("detail")
                return {
                    "job_id": job_id,
                    "state": "no_data",
                    "detail": sanitize_error_detail(str(detail)) if detail else None,
                }
            if status == "error":
                detail = result.get("detail") or "Task failed"
                return {
                    "job_id": job_id,
                    "state": "error",
                    "detail": sanitize_error_detail(str(detail)),
                }
        return {"job_id": job_id, "state": "ok", "detail": None}

    if celery_state in ("FAILURE", "REVOKED"):
        detail = sanitize_error_detail(str(result)) if result is not None else "Task failed"
        return {"job_id": job_id, "state": "error", "detail": detail}

    return {"job_id": job_id, "state": "pending", "detail": None}


@router.get("/jobs")
def get_jobs(ids: str = Query(..., min_length=1, description="Comma-separated job IDs")):
    job_ids = list(dict.fromkeys(j.strip() for j in ids.split(",") if j.strip()))
    if len(job_ids) > MAX_JOB_IDS:
        raise HTTPException(status_code=422, detail=f"At most {MAX_JOB_IDS} job IDs are allowed.")
    return [_job_status(jid) for jid in job_ids]
