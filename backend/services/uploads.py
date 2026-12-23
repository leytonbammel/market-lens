"""Storage of uploaded series, in their own table so providers never touch them."""
from datetime import date, datetime, timezone

from sqlalchemy import text

from db.timescale import AsyncSessionLocal

MAX_SERIES = 100
UPLOAD_LOCK_KEY = 619420184


class TooManySeriesError(Exception):
    pass


async def _lock(session) -> None:
    """One writer at a time, so two uploads of a name cannot interleave their rows."""
    await session.execute(text(f"SELECT pg_advisory_xact_lock({UPLOAD_LOCK_KEY})"))


async def replace_series(ticker: str, rows: list[tuple[date, float]], kind: str) -> bool:
    """Store the series in place of any earlier one; True when there was one."""
    async with AsyncSessionLocal() as session, session.begin():
        await _lock(session)
        deleted = await session.execute(
            text("DELETE FROM uploaded_series WHERE ticker = :ticker"), {"ticker": ticker}
        )
        replaced = deleted.rowcount > 0
        if not replaced:
            total = await session.scalar(text("SELECT COUNT(DISTINCT ticker) FROM uploaded_series"))
            if total >= MAX_SERIES:
                raise TooManySeriesError
        await session.execute(
            text(
                "INSERT INTO uploaded_series (ticker, ts, close, kind) "
                "VALUES (:ticker, :ts, :close, :kind)"
            ),
            [
                {
                    "ticker": ticker,
                    "ts": datetime(day.year, day.month, day.day, tzinfo=timezone.utc),
                    "close": value,
                    "kind": kind,
                }
                for day, value in rows
            ],
        )
    return replaced


async def delete_series(ticker: str) -> bool:
    async with AsyncSessionLocal() as session, session.begin():
        await _lock(session)
        deleted = await session.execute(
            text("DELETE FROM uploaded_series WHERE ticker = :ticker"), {"ticker": ticker}
        )
    return deleted.rowcount > 0


async def list_series() -> list[dict]:
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text(
                "SELECT ticker, MIN(ts), MAX(ts), COUNT(*), MIN(kind) FROM uploaded_series "
                "GROUP BY ticker ORDER BY ticker"
            )
        )
        return [
            {
                "ticker": ticker,
                "first": first.date().isoformat(),
                "last": last.date().isoformat(),
                "rows": count,
                "kind": kind,
            }
            for ticker, first, last, count, kind in result.fetchall()
        ]
