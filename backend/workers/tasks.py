import os
import asyncio
from datetime import date

from services.cache import bump_ticker_version
from services.data_fetch import FredNonRetryableError, sanitize_error_detail
from workers.celery_app import celery_app

DATABASE_URL_SYNC = os.getenv(
    "DATABASE_URL", "postgresql+asyncpg://marketlens:marketlens@db:5432/marketlens"
).replace("postgresql+asyncpg://", "postgresql://")

REFRESH_STAGGER_SECONDS = max(1, int(os.getenv("REFRESH_STAGGER_SECONDS", "15")))


def _upsert_rows(rows: list[dict]) -> None:
    """Synchronous upsert using psycopg2 — safe in Celery forked workers."""
    import psycopg2
    from psycopg2.extras import execute_batch

    conn = psycopg2.connect(DATABASE_URL_SYNC)
    try:
        with conn:
            with conn.cursor() as cur:
                execute_batch(
                    cur,
                    """
                    INSERT INTO price_data (ticker, ts, close, volume)
                    VALUES (%(ticker)s, %(ts)s, %(close)s, %(volume)s)
                    ON CONFLICT (ticker, ts) DO UPDATE
                      SET close = EXCLUDED.close,
                          volume = EXCLUDED.volume
                    """,
                    rows,
                    page_size=500,
                )
    finally:
        conn.close()


def _ticker_has_stored_rows(ticker: str) -> bool:
    """Return True if price_data already has at least one row for ticker."""
    import psycopg2

    conn = psycopg2.connect(DATABASE_URL_SYNC)
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT 1 FROM price_data WHERE ticker = %s LIMIT 1", (ticker,))
            return cur.fetchone() is not None
    finally:
        conn.close()


def _get_stored_ticker_ranges() -> list[tuple[str, date, date]]:
    """Return (ticker, first_date, last_date) for every ticker stored in price_data."""
    import psycopg2

    conn = psycopg2.connect(DATABASE_URL_SYNC)
    try:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT ticker, MIN(ts)::date AS first_date, MAX(ts)::date AS last_date
                FROM price_data
                GROUP BY ticker
                ORDER BY ticker ASC
                """
            )
            rows = cur.fetchall()
            return [(str(ticker), first_date, last_date) for ticker, first_date, last_date in rows]
    finally:
        conn.close()


@celery_app.task(name="ingest_ticker", bind=True, max_retries=3)
def ingest_ticker(self, ticker: str, start: str, end: str, expect_data: bool = False):
    from services.data_fetch import fetch_prices

    start_date = date.fromisoformat(start)
    end_date = date.fromisoformat(end)

    try:
        df = fetch_prices(ticker, start_date, end_date)
    except Exception as exc:
        raise self.retry(exc=exc, countdown=30)

    if df.empty:
        # yf.download swallows rate-limit/network errors and returns an empty DataFrame.
        # If this ticker is known to have stored rows (or this is a scheduled refresh),
        # retry rather than misreporting a transient provider failure as no_data.
        has_existing = expect_data
        if not has_existing:
            try:
                has_existing = _ticker_has_stored_rows(ticker)
            except Exception:
                has_existing = False
        if has_existing:
            raise self.retry(
                exc=RuntimeError(
                    f"Empty response from Yahoo Finance for {ticker}; retrying transient/rate-limit failure"
                ),
                countdown=60,
            )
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
        _upsert_rows(rows)
    except Exception as exc:
        raise self.retry(exc=exc, countdown=30)

    bump_ticker_version(ticker)
    return {"status": "ok", "ticker": ticker, "rows": len(rows)}


@celery_app.task(name="ingest_fred", bind=True, max_retries=3)
def ingest_fred(self, series_id: str, start: str, end: str):
    from services.data_fetch import fetch_fred_series

    start_date = date.fromisoformat(start)
    end_date = date.fromisoformat(end)

    try:
        df = asyncio.run(fetch_fred_series(series_id, start_date, end_date))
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

    try:
        _upsert_rows(rows)
    except Exception as exc:
        raise self.retry(exc=exc, countdown=60)

    bump_ticker_version(series_id)
    return {"status": "ok", "series_id": series_id, "rows": len(rows)}


@celery_app.task(name="refresh_all_tickers")
def refresh_all_tickers():
    """Daily refresh: refetch each stored ticker's full range, staggered by countdown."""
    ranges = _get_stored_ticker_ranges()
    today = date.today()
    scheduled: list[str] = []

    for idx, (ticker, first_date, last_date) in enumerate(ranges):
        start_str = first_date.isoformat()
        end_str = max(last_date, today).isoformat()
        countdown = idx * REFRESH_STAGGER_SECONDS
        if ticker.startswith("FRED:"):
            ingest_fred.apply_async(
                args=(ticker, start_str, end_str),
                countdown=countdown,
            )
        else:
            ingest_ticker.apply_async(
                args=(ticker, start_str, end_str),
                kwargs={"expect_data": True},
                countdown=countdown,
            )
        scheduled.append(ticker)

    return {"status": "ok", "scheduled": len(scheduled), "tickers": scheduled}
