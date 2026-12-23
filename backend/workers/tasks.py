import os
import asyncio
from datetime import date

from services.cache import bump_ticker_version
from services.data_fetch import FredNonRetryableError, sanitize_error_detail
from workers.celery_app import celery_app

DATABASE_URL_SYNC = os.getenv(
    "DATABASE_URL", "postgresql+asyncpg://marketlens:marketlens@db:5432/marketlens"
).replace("postgresql+asyncpg://", "postgresql://")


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


@celery_app.task(name="ingest_ticker", bind=True, max_retries=3)
def ingest_ticker(self, ticker: str, start: str, end: str):
    from services.data_fetch import fetch_prices

    start_date = date.fromisoformat(start)
    end_date = date.fromisoformat(end)

    try:
        df = fetch_prices(ticker, start_date, end_date)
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
