"""Fetch log freshness rules and async lookup/touch helpers for POST /assets/load."""
from __future__ import annotations

from collections.abc import Collection
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import text

from db.timescale import AsyncSessionLocal

FRESH_TTL = timedelta(hours=12)
QUOTE_RETRY = timedelta(hours=1)  # some tickers never have currency metadata
REFRESH_ACTIVE_DAYS = 30


@dataclass(frozen=True)
class FetchLogEntry:
    ticker: str
    start: date
    end: date
    fetched_at: datetime
    last_requested_at: datetime


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def is_fresh(
    entry: FetchLogEntry | None,
    req_start: date,
    req_end: date,
    now: datetime,
) -> bool:
    """Return True when entry is < 12h old and covers [req_start, req_end].

    Requests with req_end >= today count as covered only when the logged range reached
    today and the fetch itself ran today (handles east-of-UTC clients sending tomorrow).
    """
    if entry is None:
        return False
    now_utc = _as_utc(now)
    fetched_utc = _as_utc(entry.fetched_at)
    if now_utc - fetched_utc >= FRESH_TTL:
        return False
    if entry.start > req_start:
        return False
    today = now_utc.date()
    if req_end >= today:
        return entry.end >= today and fetched_utc.date() >= today
    return entry.end >= req_end and fetched_utc.date() > req_end


def fetch_range_for(
    entry: FetchLogEntry | None,
    req_start: date,
    req_end: date,
) -> tuple[date, date]:
    """Return the full range to refetch: requested range unioned with any logged range."""
    if entry is None:
        return req_start, req_end
    return min(req_start, entry.start), max(req_end, entry.end)


def plan_load(
    tickers: list[str],
    req_start: date,
    req_end: date,
    entries: dict[str, FetchLogEntry],
    *,
    force: bool = False,
    incomplete: Collection[str] = (),
    now: datetime | None = None,
) -> tuple[list[tuple[str, date, date]], list[str]]:
    """Partition tickers into [(ticker, start, end), ...] to enqueue and [ticker, ...] fresh.

    `incomplete` tickers have prices but lack something that only a fetch can add. They are
    fetched again once their last fetch is QUOTE_RETRY old, not on every load.
    """
    now_utc = _as_utc(now or datetime.now(timezone.utc))
    to_fetch: list[tuple[str, date, date]] = []
    fresh: list[str] = []

    for ticker in tickers:
        entry = entries.get(ticker)
        retry = ticker in incomplete and (
            entry is None or now_utc - _as_utc(entry.fetched_at) >= QUOTE_RETRY
        )
        if not force and not retry and is_fresh(entry, req_start, req_end, now_utc):
            fresh.append(ticker)
        else:
            start_d, end_d = fetch_range_for(entry, req_start, req_end)
            to_fetch.append((ticker, start_d, end_d))

    return to_fetch, fresh


async def tickers_without_quote(tickers: list[str]) -> set[str]:
    """Tickers whose fetch stored nothing about their currency, or came before that was stored."""
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text(
                "SELECT ticker FROM asset_quotes WHERE ticker = ANY(:tickers) "
                "AND (currency IS NOT NULL OR instrument_type IS NOT NULL)"
            ),
            {"tickers": tickers},
        )
        return set(tickers) - {ticker for (ticker,) in result.fetchall()}


async def touch_and_get_fetch_logs(
    tickers: list[str],
    now: datetime | None = None,
) -> dict[str, FetchLogEntry]:
    """Update last_requested_at for logged tickers and return their current fetch_log rows."""
    if not tickers:
        return {}

    now_utc = _as_utc(now or datetime.now(timezone.utc))
    async with AsyncSessionLocal() as session, session.begin():
        result = await session.execute(
            text(
                'UPDATE fetch_log '
                'SET last_requested_at = GREATEST(last_requested_at, :now) '
                'WHERE ticker = ANY(:tickers) '
                'RETURNING ticker, "start", "end", fetched_at, last_requested_at'
            ),
            {"tickers": tickers, "now": now_utc},
        )
        rows = result.fetchall()

    return {
        str(ticker): FetchLogEntry(
            ticker=str(ticker),
            start=start_d,
            end=end_d,
            fetched_at=_as_utc(fetched_at),
            last_requested_at=_as_utc(last_requested_at),
        )
        for ticker, start_d, end_d, fetched_at, last_requested_at in rows
    }
