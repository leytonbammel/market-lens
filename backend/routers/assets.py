import asyncio
from datetime import date, timedelta
import logging
import re
import uuid

from celery.result import AsyncResult
from celery.states import READY_STATES
from fastapi import APIRouter, HTTPException, Query
import httpx
from pydantic import BaseModel, Field, field_validator, model_validator

from routers.params import (
    MAX_TICKERS,
    Base,
    RiskFreeRate,
    check_provider_ticker,
    is_valid_ticker,
    parse_tickers,
)
from services import ingest_lock
from services.cache import cache_get, cache_set
from services.correlation import asset_coverage, asset_currencies, asset_series, asset_stats
from services.csv_import import is_csv_ticker
from services.data_fetch import FredMatch, has_fred_key, sanitize_error_detail, search_fred_series
from services.fetch_log import plan_load, tickers_without_quote, touch_and_get_fetch_logs
from services.single_flight import share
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


SEARCH_TTL_SECONDS = 86400
PARTIAL_SEARCH_TTL_SECONDS = 120  # without FRED's answer, which may be back soon
MAX_STRONG_TITLES = 3


async def _search_yahoo(query: str) -> tuple[list[dict] | None, bool]:
    """(matches, short_ttl): Yahoo's matches that can be loaded, or (None, False) on failure."""
    share_class = SHARE_CLASS_RE.fullmatch(query)
    yahoo_query = "-".join(share_class.groups()).upper() if share_class else query
    results = []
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
    except Exception as exc:
        # Yahoo refuses some queries (such as "日本") with a 400: those have no match,
        # but cache only briefly in case it was a transient Yahoo quirk.
        if isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code == 400:
            return [], True
        return None, False
    return results, False


def _words(text: str) -> list[str]:
    return re.findall(r"\w+", text.lower())


def _strong_title_matches(query: str, matches: list[FredMatch]) -> list[str]:
    """Ids of series whose title is the query or, for several words, starts with it."""
    wanted = _words(query)
    if not wanted:
        return []
    strong = []
    for match in matches:
        title = _words(match.title)
        if title == wanted or (len(wanted) > 1 and title[: len(wanted)] == wanted):
            strong.append((title != wanted, -match.popularity, match.id))
    # Stable: FRED's own order decides between equals.
    strong.sort(key=lambda entry: entry[:2])
    return [series_id for _, _, series_id in strong[:MAX_STRONG_TITLES]]


@router.get("/search")
async def search_assets(
    q: str = Query(..., min_length=1, max_length=100),
    fred: bool = Query(
        True, description="false answers without waiting for FRED, with its built-in series only"
    ),
):
    query = q.strip()
    if not query:
        return []
    has_key = has_fred_key()
    # Whether there is a key is part of the cache key, so adding one takes effect at once.
    cache_key = f"search:v5:{'fred' if has_key else 'no-fred'}:{query.lower()}"
    cached = cache_get(cache_key)
    if cached is not None:
        return cached
    ask_fred = has_key and fred
    if has_key and not fred:
        cache_key = f"search:v5:quick:{query.lower()}"
        cached = cache_get(cache_key)
        if cached is not None:
            return cached

    fred_only = query.lower().startswith("fred:")
    fred_query = query[len("fred:"):].strip() if fred_only else query

    async def no_yahoo() -> tuple[list[dict], bool]:
        return [], False

    async def no_fred() -> tuple[list, bool]:
        return [], False

    (yahoo, yahoo_short_ttl), (series, fred_short_ttl) = await asyncio.gather(
        no_yahoo() if fred_only
        # The browser asks for the quick and the complete answer at the same time.
        else share(("yahoo-search", query), lambda: _search_yahoo(query)),
        # A single letter matches too much to be of use.
        search_fred_series(fred_query) if ask_fred and len(fred_query) > 1 else no_fred(),
    )

    q_lower = query.lower()
    built_in = [
        item
        for item in FRED_TICKERS
        if q_lower in item["ticker"].lower() or q_lower in item["name"].lower()
    ]
    names = {item["ticker"]: item for item in FRED_TICKERS}
    found = [
        names.get(f"FRED:{match.id}")
        or {"ticker": f"FRED:{match.id}", "name": match.title, "type": "macro"}
        for match in series or []
        if is_valid_ticker(f"FRED:{match.id}")
    ]

    def rank(item: dict) -> int:
        """Tickers typed in full first: Yahoo's, then FRED's."""
        if item["ticker"].lower() == q_lower:
            return 0
        return 1 if item["ticker"].lower() == f"fred:{fred_query.lower()}" else 2

    # Loose FRED matches come last (sorting keeps the order within a rank).
    without_fred = [*built_in, *(yahoo or [])]
    unique = {item["ticker"]: item for item in [*without_fred, *found]}
    results = sorted(unique.values(), key=rank)
    # Strong title matches go below the first result, never above it: that one is what a
    # queued Enter adds, and what the browser highlights before FRED answers.
    exact = sum(rank(item) < 2 for item in results)
    strong = [
        unique[f"FRED:{series_id}"]
        for series_id in _strong_title_matches(fred_query, series or [])
        if f"FRED:{series_id}" in unique
    ]
    head = results[: max(exact, 1 if without_fred else 0)]
    results = list({item["ticker"]: item for item in [*head, *strong, *results]}.values())

    if not results and (yahoo is None or series is None):
        service = "Yahoo Finance" if yahoo is None else "FRED"
        raise HTTPException(status_code=503, detail=f"{service} search is unavailable.")
    if yahoo is not None:
        ttl = (
            PARTIAL_SEARCH_TTL_SECONDS
            if series is None or yahoo_short_ttl or fred_short_ttl
            else SEARCH_TTL_SECONDS
        )
        cache_set(cache_key, results, ttl=ttl)
    return results


@router.get("/stats")
async def get_asset_stats(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
    start: date = Query(...),
    end: date = Query(...),
    base: Base = None,
    rf: RiskFreeRate = None,
):
    return await asset_stats(parse_tickers(tickers), start, end, base, rf)


@router.get("/series")
async def get_asset_series(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
    start: date = Query(...),
    end: date = Query(...),
    base: Base = None,
):
    return await asset_series(parse_tickers(tickers), start, end, base)


@router.get("/currencies")
async def get_asset_currencies(
    tickers: str = Query(..., description="Comma-separated list of tickers"),
    base: Base = None,
):
    """What each ticker is quoted in, whether they mix, and the rates to load for `base`."""
    # A full basket plus the stress and portfolio benchmarks.
    return await asset_currencies(parse_tickers(tickers, limit=MAX_TICKERS + 2), base)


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

    incomplete: set[str] = set()
    logged = [t for t in body.tickers if t in entries and not t.startswith("FRED:")]
    if logged:
        try:
            incomplete = await asyncio.wait_for(
                tickers_without_quote(logged), timeout=FETCH_LOG_TIMEOUT_SECONDS
            )
        except Exception as exc:
            logger.warning("Currency lookup failed (%s).", type(exc).__name__)

    to_fetch, fresh = plan_load(
        body.tickers,
        body.start,
        body.end,
        entries,
        force=body.force,
        incomplete=incomplete,
    )

    job_ids = []
    # Each is given up after its first error: every try could wait for the timeout.
    locking = checking = True

    def claim(lock: tuple[str, str, str], job_id: str) -> str | None:
        """The id of a running job to join, or None if `job_id` is to be queued."""
        nonlocal checking
        # Retry in the browser sends force, and the job it gave up on may be dead.
        running = ingest_lock.claim(*lock, job_id, replace=body.force)
        if not running or not checking:
            return running
        try:
            ended = AsyncResult(running, app=celery_app).state in READY_STATES
        except Exception as exc:  # its message may hold the Redis URL and password
            checking = False
            logger.warning("Joining jobs without checking them (%s).", type(exc).__name__)
            return running
        if not ended:
            return running
        if ingest_lock.take_over(*lock, running, job_id):
            return None
        return ingest_lock.claim(*lock, job_id)  # released, or taken by another load

    for ticker, fetch_start, fetch_end in to_fetch:
        start_str = fetch_start.isoformat()
        end_str = fetch_end.isoformat()
        ingest = ingest_fred if ticker.startswith("FRED:") else ingest_ticker
        job_id = str(uuid.uuid4())  # the lock needs it before the job can start and end
        lock = (ticker, start_str, end_str)
        attempted = locking  # after an error the lock may be held all the same
        if locking:
            try:
                running = claim(lock, job_id)
            except Exception as exc:
                locking, running = False, None
                logger.warning("Loading without ingest locks (%s).", type(exc).__name__)
            if running:
                job_ids.append({"ticker": ticker, "job_id": running})
                continue
        try:
            task = ingest.apply_async(args=(ticker, start_str, end_str), task_id=job_id)
        except Exception as exc:
            if attempted:
                ingest_lock.release(*lock, job_id)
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
        if locking:
            try:
                ingest_lock.extend(*lock, job_id)
            except Exception as exc:
                locking = False
                logger.warning("Ingest lock not extended (%s).", type(exc).__name__)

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
