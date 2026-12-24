import os
import asyncio
import logging
from datetime import date, datetime, timedelta, timezone

from services import ingest_lock
from services.cache import bump_ticker_version
from services.csv_import import is_csv_ticker
from services.currency import LEAD_DAYS, LOOKAHEAD_DAYS
from services.data_fetch import FredNonRetryableError, sanitize_error_detail
from services.fetch_log import REFRESH_ACTIVE_DAYS
from services.stats import RISK_FREE_MAX_AGE_DAYS, RISK_FREE_TICKER
from workers.celery_app import celery_app

logger = logging.getLogger(__name__)

DATABASE_URL_SYNC = os.getenv(
    "DATABASE_URL", "postgresql+asyncpg://marketlens:marketlens@db:5432/marketlens"
).replace("postgresql+asyncpg://", "postgresql://")

REFRESH_STAGGER_SECONDS = max(1, int(os.getenv("REFRESH_STAGGER_SECONDS", "15")))


# Imported series belong to the user; no provider may overwrite them.
NOT_FETCHED = {"status": "error", "detail": "Imported series are not fetched."}


def _upsert_rows(rows: list[dict]) -> None:
    """Synchronous upsert using psycopg2 — safe in Celery forked workers."""
    import psycopg2
    from psycopg2.extras import execute_values

    # One statement may not update the same row twice, so the last value of a date wins.
    unique = {
        (row["ticker"], row["ts"]): (row["ticker"], row["ts"], row["close"], row["volume"])
        for row in rows
    }

    conn = psycopg2.connect(DATABASE_URL_SYNC)
    try:
        with conn:
            with conn.cursor() as cur:
                execute_values(
                    cur,
                    """
                    INSERT INTO price_data (ticker, ts, close, volume)
                    VALUES %s
                    ON CONFLICT (ticker, ts) DO UPDATE
                      SET close = EXCLUDED.close,
                          volume = EXCLUDED.volume
                    """,
                    list(unique.values()),
                    page_size=5000,
                )
    finally:
        conn.close()


def _store_fred_metadata(ticker: str, units: str, frequency: str) -> None:
    import psycopg2

    conn = psycopg2.connect(DATABASE_URL_SYNC)
    try:
        with conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO fred_series (ticker, units, frequency)
                    VALUES (%s, %s, %s)
                    ON CONFLICT (ticker) DO UPDATE
                      SET units = EXCLUDED.units,
                          frequency = EXCLUDED.frequency
                    """,
                    (ticker, units, frequency),
                )
    finally:
        conn.close()


def _store_asset_quote(ticker: str, currency: str | None, instrument_type: str | None) -> None:
    """Values Yahoo left out keep what an earlier fetch found."""
    import psycopg2

    conn = psycopg2.connect(DATABASE_URL_SYNC)
    try:
        with conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO asset_quotes (ticker, currency, instrument_type)
                    VALUES (%s, %s, %s)
                    ON CONFLICT (ticker) DO UPDATE
                      SET currency = COALESCE(EXCLUDED.currency, asset_quotes.currency),
                          instrument_type =
                            COALESCE(EXCLUDED.instrument_type, asset_quotes.instrument_type)
                    """,
                    (ticker, currency, instrument_type),
                )
    finally:
        conn.close()


def _has_fred_metadata(ticker: str) -> bool:
    import psycopg2

    conn = psycopg2.connect(DATABASE_URL_SYNC)
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT 1 FROM fred_series WHERE ticker = %s", (ticker,))
            return cur.fetchone() is not None
    finally:
        conn.close()


def _record_fetch_log(
    ticker: str,
    start: date,
    end: date,
    now: datetime | None = None,
) -> None:
    """Record a successful provider fetch in fetch_log without renewing last_requested_at on refresh."""
    import psycopg2

    now_utc = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    conn = psycopg2.connect(DATABASE_URL_SYNC)
    try:
        with conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO fetch_log (ticker, "start", "end", fetched_at, last_requested_at)
                    VALUES (%(ticker)s, %(start)s, %(end)s, %(now)s, %(now)s)
                    ON CONFLICT (ticker) DO UPDATE
                      SET "start" = CASE
                            WHEN EXCLUDED."start" <= fetch_log."end" + 1
                             AND fetch_log."start" <= EXCLUDED."end" + 1
                            THEN LEAST(fetch_log."start", EXCLUDED."start")
                            ELSE EXCLUDED."start"
                          END,
                          "end" = CASE
                            WHEN EXCLUDED."start" <= fetch_log."end" + 1
                             AND fetch_log."start" <= EXCLUDED."end" + 1
                            THEN GREATEST(fetch_log."end", EXCLUDED."end")
                            ELSE EXCLUDED."end"
                          END,
                          fetched_at = CASE
                            WHEN NOT (
                              EXCLUDED."start" <= fetch_log."end" + 1
                              AND fetch_log."start" <= EXCLUDED."end" + 1
                            )
                              OR (
                                EXCLUDED."start" <= fetch_log."start"
                                AND EXCLUDED."end" >= fetch_log."end"
                              )
                            THEN EXCLUDED.fetched_at
                            ELSE fetch_log.fetched_at
                          END
                    """,
                    {"ticker": ticker, "start": start, "end": end, "now": now_utc},
                )
    finally:
        conn.close()


def _get_refresh_ticker_ranges(now: datetime | None = None) -> list[tuple[str, date, date]]:
    """Return (ticker, start, end) from fetch_log for tickers requested in the last 30 days."""
    import psycopg2

    now_utc = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    cutoff = now_utc - timedelta(days=REFRESH_ACTIVE_DAYS)
    conn = psycopg2.connect(DATABASE_URL_SYNC)
    try:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT ticker, "start", "end"
                FROM fetch_log
                WHERE last_requested_at >= %s
                ORDER BY ticker ASC
                """,
                (cutoff,),
            )
            rows = cur.fetchall()
            return [(str(ticker), start_d, end_d) for ticker, start_d, end_d in rows]
    finally:
        conn.close()


class IngestTask(celery_app.Task):
    """Releases the lock that `POST /assets/load` took for the job."""

    def after_return(self, status, retval, task_id, args, kwargs, einfo):
        if status != "RETRY":  # a retry keeps the job's id, and its lock
            ingest_lock.release(*args, task_id)


@celery_app.task(name="ingest_ticker", base=IngestTask, bind=True, max_retries=3)
def ingest_ticker(self, ticker: str, start: str, end: str):
    from services.data_fetch import fetch_prices

    if is_csv_ticker(ticker):
        return NOT_FETCHED

    start_date = date.fromisoformat(start)
    end_date = date.fromisoformat(end)

    fetch_start, fetch_end = start_date, end_date
    if ticker.endswith("=X"):
        # A range can start at a weekend, whose exchange rate is the one from before it, and a
        # bad rate at its end is recognised by the ones after it.
        fetch_start -= timedelta(days=LEAD_DAYS)
        today = datetime.now(timezone.utc).date()
        fetch_end = max(end_date, min(end_date + timedelta(days=LOOKAHEAD_DAYS), today))
    try:
        df = fetch_prices(ticker, fetch_start, fetch_end)
    except Exception as exc:
        raise self.retry(exc=exc, countdown=30)

    if df.empty:
        return {"status": "no_data", "ticker": ticker}

    rows = [
        {
            "ticker": str(row["ticker"]),
            "ts": row["ts"].to_pydatetime(),
            "close": float(row["close"]),
            "volume": int(row["volume"]),
        }
        for _, row in df.iterrows()
    ]

    try:
        # Before the version changes, so nothing is cached with the old currency under the new
        # one. If it is not stored, a load an hour later asks again.
        try:
            quote = df.attrs.get("quote", (None, None))
            if any(quote):  # an empty row would keep later loads from asking again
                _store_asset_quote(ticker, *quote)
        except Exception as exc:  # the prices are useful without it
            logger.warning("Currency of %s not stored (%s).", ticker, type(exc).__name__)
        _upsert_rows(rows)
        # Before the log: if that fails, the new prices must not stay behind cached results.
        bump_ticker_version(ticker)
        _record_fetch_log(ticker, start_date, end_date)
    except Exception as exc:
        raise self.retry(exc=exc, countdown=30)

    return {"status": "ok", "ticker": ticker, "rows": len(rows)}


@celery_app.task(name="ingest_fred", base=IngestTask, bind=True, max_retries=3)
def ingest_fred(self, series_id: str, start: str, end: str):
    from services.data_fetch import fetch_fred_metadata, fetch_fred_series

    if is_csv_ticker(series_id):
        return NOT_FETCHED

    start_date = date.fromisoformat(start)
    end_date = date.fromisoformat(end)

    fetch_start = start_date
    if series_id == RISK_FREE_TICKER:  # a range can start at a weekend, whose rate is Friday's
        fetch_start -= timedelta(days=RISK_FREE_MAX_AGE_DAYS)
    try:
        df = asyncio.run(fetch_fred_series(series_id, fetch_start, end_date))
    except FredNonRetryableError:
        raise
    except Exception as exc:
        raise self.retry(
            exc=RuntimeError(sanitize_error_detail(str(exc))),
            countdown=60,
        )

    if df.empty:
        return {"status": "no_data", "series_id": series_id}

    rows = [
        {
            "ticker": str(row["ticker"]),
            "ts": row["ts"].to_pydatetime(),
            "close": float(row["close"]),
            "volume": 0,
        }
        for _, row in df.iterrows()
    ]

    # One retry: each request returns None on failure.
    metadata = asyncio.run(fetch_fred_metadata(series_id)) or asyncio.run(
        fetch_fred_metadata(series_id)
    )

    try:
        # Before the version changes, so nothing is cached with the old kind under the new one.
        stored = False
        if metadata:
            try:
                _store_fred_metadata(series_id, *metadata)
                stored = True
            except Exception as exc:  # the prices are useful without it
                logger.warning(
                    "FRED metadata for %s not stored (%s).", series_id, type(exc).__name__
                )
        _upsert_rows(rows)
        bump_ticker_version(series_id)
        classified = stored
        if not stored:
            try:
                classified = _has_fred_metadata(series_id)
            except Exception as exc:  # unknown counts as not classified; the prices are stored
                logger.warning(
                    "FRED metadata for %s not looked up (%s).", series_id, type(exc).__name__
                )
        # Without a log entry the next load fetches again, and so classifies the series.
        if classified:
            _record_fetch_log(series_id, start_date, end_date)
    except Exception as exc:
        raise self.retry(exc=exc, countdown=60)

    return {"status": "ok", "series_id": series_id, "rows": len(rows)}


@celery_app.task(name="refresh_all_tickers")
def refresh_all_tickers():
    """Daily refresh: refetch tickers requested in the last 30 days across their logged range extended to today."""
    ranges = [r for r in _get_refresh_ticker_ranges() if not is_csv_ticker(r[0])]
    today = datetime.now(timezone.utc).date()
    scheduled: list[str] = []

    for idx, (ticker, logged_start, logged_end) in enumerate(ranges):
        start_str = logged_start.isoformat()
        end_str = max(logged_end, today).isoformat()
        countdown = idx * REFRESH_STAGGER_SECONDS
        if ticker.startswith("FRED:"):
            ingest_fred.apply_async(
                args=(ticker, start_str, end_str),
                countdown=countdown,
            )
        else:
            ingest_ticker.apply_async(
                args=(ticker, start_str, end_str),
                countdown=countdown,
            )
        scheduled.append(ticker)

    return {"status": "ok", "scheduled": len(scheduled), "tickers": scheduled}
