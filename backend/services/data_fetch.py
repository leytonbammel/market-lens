import asyncio
import logging
import os
import re
import tempfile
import time
from datetime import date, timedelta
from typing import NamedTuple

import httpx
import pandas as pd
import yfinance as yf
from yfinance.data import YfData
from yfinance.exceptions import YFPricesMissingError, YFTickerMissingError

logger = logging.getLogger(__name__)

# Suppress httpx/httpcore INFO logs so FRED request URLs (containing api_key) are never logged.
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)

# Let yfinance propagate rate-limit and network exceptions instead of swallowing them into empty frames.
yf.config.debug.hide_exceptions = False

FRED_BASE_URL = "https://api.stlouisfed.org/fred/series/observations"
FRED_SERIES_URL = "https://api.stlouisfed.org/fred/series"
FRED_SEARCH_URL = "https://api.stlouisfed.org/fred/series/search"
FRED_SEARCH_LIMIT = 10
# Yahoo's tickers wait for this answer, but FRED needs up to 7 s for a broad word ("housing")
# that nobody searched for lately, and under 1 s otherwise.
FRED_SEARCH_TIMEOUT_SECONDS = 8

# Yahoo's explanations for a symbol or range it has no prices for. Any other reason
# (server error, throttling, ...) is treated as transient.
_MISSING_DATA_RE = re.compile(r"no data found|data doesn.?t exist|delisted", re.IGNORECASE)

_URL_WITH_KEY_RE = re.compile(r"https?://[^\s'\"]*api_key=[^\s'\"]*", re.IGNORECASE)
_API_KEY_PARAM_RE = re.compile(r"(api_key=)[^\s&'\"\)]+", re.IGNORECASE)

_configured_yf_cache_pid: int | None = None


def _ensure_yf_cache_location() -> None:
    """Point yfinance's sqlite caches at a private temp directory, once per process.

    Forked workers must not share one, hence the pid check. Without a cache yfinance only
    makes more requests, so a failure here must not stop the fetch.
    """
    global _configured_yf_cache_pid
    pid = os.getpid()
    if _configured_yf_cache_pid == pid:
        return
    _configured_yf_cache_pid = pid
    try:
        yf.set_tz_cache_location(tempfile.mkdtemp(prefix="marketlens-yf-cache-"))
    except Exception as exc:
        logger.warning("Could not set up the yfinance cache: %s", exc)


# yfinance asks for a cookie and crumb before each request until it has them. Where DNS blocks
# fc.yahoo.com (many ad blockers do) that never succeeds, and cost 0.7 s per request. The
# chart API works without them, so after a failure go without for a while.
CRUMB_RETRY_SECONDS = 600
_no_crumb_until = 0.0
_fetch_cookie_and_crumb = YfData._get_cookie_and_crumb


def _get_cookie_and_crumb(self, timeout):
    global _no_crumb_until
    if self._crumb is None and time.monotonic() < _no_crumb_until:
        return None, self._cookie_strategy
    try:
        crumb, strategy = _fetch_cookie_and_crumb(self, timeout)
    except Exception:
        # On a 429 yfinance has already stored the error text as the crumb.
        self._crumb = None
        _no_crumb_until = time.monotonic() + CRUMB_RETRY_SECONDS
        raise
    if crumb is None:
        _no_crumb_until = time.monotonic() + CRUMB_RETRY_SECONDS
    return crumb, strategy


YfData._get_cookie_and_crumb = _get_cookie_and_crumb


class FredNonRetryableError(Exception):
    """Raised when a FRED request cannot succeed on retry (missing key or 4xx other than 429)."""


def sanitize_error_detail(message: str) -> str:
    """Remove any FRED api_key or URLs containing it from an error message."""
    cleaned = _URL_WITH_KEY_RE.sub("[redacted-url]", message)
    cleaned = _API_KEY_PARAM_RE.sub(r"\1[REDACTED]", cleaned)
    api_key = os.getenv("FRED_API_KEY", "").strip()
    if api_key:
        cleaned = cleaned.replace(api_key, "[REDACTED]")
    return cleaned


def _empty_price_df() -> pd.DataFrame:
    return pd.DataFrame(columns=["ticker", "ts", "close", "volume"])


def _normalize_exchange_dates(series: pd.Series) -> pd.Series:
    """Keep the exchange calendar date at midnight UTC without shifting across timezones."""
    ts = pd.to_datetime(series)
    if getattr(ts.dt, "tz", None) is not None:
        ts = ts.dt.tz_localize(None)
    return ts.dt.normalize().dt.tz_localize("UTC")


def _quote(ticker: yf.Ticker) -> tuple[str | None, str | None]:
    """(currency, instrument type) from the answer history() has already received."""
    try:
        meta = ticker.history_metadata
        values = meta.get("currency"), meta.get("instrumentType")
    except Exception as exc:  # the prices are useful without it
        logger.warning("No currency in Yahoo's answer (%s).", type(exc).__name__)
        return None, None
    currency, instrument = (v if isinstance(v, str) and v else None for v in values)
    return currency, instrument


def fetch_prices(ticker: str, start: date, end: date) -> pd.DataFrame:
    """Daily closes; attrs["quote"] is what `_quote` found."""
    _ensure_yf_cache_location()
    # Ensure yfinance raises provider/network errors rather than silently returning empty frames.
    yf.config.debug.hide_exceptions = False
    # yfinance memoises raw responses, errors included, so without this a Celery retry in
    # the same process would replay the failure instead of asking Yahoo again.
    YfData.cache_get.cache_clear()

    # yfinance `end` is exclusive; add 1 day so the requested end date is included.
    try:
        source = yf.Ticker(ticker)
        df = source.history(
            start=start,
            end=end + timedelta(days=1),
            auto_adjust=True,
        )
    except YFTickerMissingError as exc:
        # Unknown/delisted tickers or ranges with no price data map to no_data (no retry).
        # Propagate if Yahoo reported a 5xx status code inside a missing-prices payload, or
        # gave a reason that is not about missing data.
        if isinstance(exc, YFPricesMissingError):
            if "Yahoo status_code = 5" in (exc.debug_info or ""):
                raise
            if exc.yahoo_reason and not _MISSING_DATA_RE.search(exc.yahoo_reason):
                raise
        return _empty_price_df()
    except Exception as exc:
        # When /v8/finance/chart reports an unknown/delisted symbol, yfinance falls back to
        # /v7/finance/quote (up to twice per process), which raises HTTPError 401/404 with
        # hide_exceptions=False. Treat only that fallback failure as missing ticker (no_data);
        # let all rate-limit, 5xx, and network errors propagate for retry.
        resp = getattr(exc, "response", None)
        status_code = getattr(resp, "status_code", None)
        url = str(getattr(resp, "url", ""))
        if status_code in (401, 404) and "/v7/finance/quote" in url:
            return _empty_price_df()
        raise

    if df.empty:
        return _empty_price_df()

    if isinstance(df.columns, pd.MultiIndex):
        df.columns = df.columns.droplevel(1)

    if isinstance(df.index, pd.DatetimeIndex):
        idx = df.index
        if idx.tz is not None:
            # Strip exchange timezone without converting to UTC so the exchange date never shifts.
            idx = idx.tz_localize(None)
        df = df.copy()
        df.index = idx.normalize().tz_localize("UTC")
        df.index.name = "Date"

    df = df.reset_index()

    date_col = "Date" if "Date" in df.columns else df.columns[0]
    close_col = "Close" if "Close" in df.columns else "Adj Close"
    vol_col = "Volume" if "Volume" in df.columns else None

    df = df.rename(columns={date_col: "ts", close_col: "close"})
    if vol_col:
        df = df.rename(columns={vol_col: "volume"})
    else:
        df["volume"] = 0

    df["ts"] = _normalize_exchange_dates(df["ts"])
    df["ticker"] = ticker
    df = df[["ticker", "ts", "close", "volume"]].copy()

    df["close"] = pd.to_numeric(df["close"], errors="coerce").ffill(limit=5)
    df["volume"] = pd.to_numeric(df["volume"], errors="coerce").fillna(0).astype(int)
    df = df.dropna(subset=["close"])
    df = df.drop_duplicates(subset=["ts"], keep="last")
    df.attrs["quote"] = _quote(source)

    return df


async def fetch_fred_series(series_id: str, start: date, end: date) -> pd.DataFrame:
    api_key = os.getenv("FRED_API_KEY", "").strip()
    if not api_key:
        raise FredNonRetryableError("FRED_API_KEY is not configured.")

    clean_id = series_id.removeprefix("FRED:")

    try:
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.get(
                FRED_BASE_URL,
                params={
                    "series_id": clean_id,
                    "observation_start": start.isoformat(),
                    "observation_end": end.isoformat(),
                    "api_key": api_key,
                    "file_type": "json",
                },
            )
    except httpx.HTTPError as exc:
        raise RuntimeError(
            sanitize_error_detail(f"FRED request failed for {clean_id}: {exc}")
        ) from None

    if resp.status_code == 429:
        raise RuntimeError(f"FRED API rate limited (429) for {clean_id}")

    if 400 <= resp.status_code < 500:
        detail = None
        try:
            payload = resp.json()
            if isinstance(payload, dict):
                detail = payload.get("error_message")
        except Exception:
            detail = None
        if detail:
            msg = f"FRED API error ({resp.status_code}) for {clean_id}: {detail}"
        else:
            msg = f"FRED API error ({resp.status_code}) for {clean_id}"
        raise FredNonRetryableError(sanitize_error_detail(msg))

    if resp.status_code >= 500:
        raise RuntimeError(f"FRED API server error ({resp.status_code}) for {clean_id}")

    data = resp.json()

    observations = data.get("observations", [])
    if not observations:
        return pd.DataFrame(columns=["ticker", "ts", "close", "volume"])

    df = pd.DataFrame(observations)
    df = df[df["value"] != "."].copy()
    df["ts"] = pd.to_datetime(df["date"])
    df["close"] = pd.to_numeric(df["value"], errors="coerce")
    df["volume"] = 0
    df["ticker"] = series_id
    df = df[["ticker", "ts", "close", "volume"]].copy()

    df["close"] = df["close"].ffill(limit=5)
    df = df.dropna(subset=["close"])

    return df


async def fetch_fred_metadata(series_id: str) -> tuple[str, str] | None:
    """(units, frequency) of a FRED series, or None: prices are useful without them."""
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(
                FRED_SERIES_URL,
                params={
                    "series_id": series_id.removeprefix("FRED:"),
                    "api_key": os.getenv("FRED_API_KEY", "").strip(),
                    "file_type": "json",
                },
            )
        if resp.status_code != 200:
            logger.warning("No FRED metadata for %s (HTTP %d).", series_id, resp.status_code)
            return None
        series = resp.json()["seriess"][0]
        units, frequency = series["units"], series["frequency"]
        if not (isinstance(units, str) and isinstance(frequency, str)):
            raise TypeError("units and frequency must be text")
        return units, frequency
    except Exception as exc:  # its message may hold the URL, and so the API key
        logger.warning("No FRED metadata for %s (%s).", series_id, type(exc).__name__)
        return None


def has_fred_key() -> bool:
    return bool(os.getenv("FRED_API_KEY", "").strip())


def _popularity(series: dict) -> int:
    value = series.get("popularity")
    return value if isinstance(value, int) else 0


class FredMatch(NamedTuple):
    id: str
    title: str
    popularity: int  # 0 to 100


async def search_fred_series(query: str) -> tuple[list[FredMatch] | None, bool]:
    """(matches or None if FRED failed, partial_failure)."""

    async def ask(client: httpx.AsyncClient, url: str, **params) -> list[FredMatch] | None:
        key = os.getenv("FRED_API_KEY", "").strip()
        resp = await client.get(url, params={**params, "api_key": key, "file_type": "json"})
        if resp.status_code == 400 and url == FRED_SERIES_URL:
            return None  # no such id, or invalid key (cannot stand alone if text search failed)
        if resp.status_code != 200:
            logger.warning("FRED search answered HTTP %d.", resp.status_code)
            raise RuntimeError("FRED search")
        return [
            FredMatch(item["id"], item["title"], _popularity(item))
            for item in resp.json()["seriess"]
            if isinstance(item.get("id"), str) and isinstance(item.get("title"), str)
        ]

    async with httpx.AsyncClient(timeout=FRED_SEARCH_TIMEOUT_SECONDS) as client:
        requests = [ask(client, FRED_SEARCH_URL, search_text=query, limit=FRED_SEARCH_LIMIT)]
        # FRED's own id search matches any part of an id, in alphabetical order, so the
        # id that was typed can be missing from it. Look that one up instead.
        if re.fullmatch(r"[A-Za-z0-9_]+", query):
            requests.append(ask(client, FRED_SERIES_URL, series_id=query.upper()))
        answers = await asyncio.gather(*requests, return_exceptions=True)

    succeeded: list[list[FredMatch]] = []
    any_failed = False
    for answer in answers:
        if isinstance(answer, Exception):
            any_failed = True
            # Log only the exception type: its message may hold the URL, and so the API key.
            logger.warning("FRED search failed (%s).", type(answer).__name__)
        elif isinstance(answer, BaseException):
            raise answer
        elif answer is not None:
            succeeded.append(answer)

    if not succeeded:
        return None, True
    return list(dict.fromkeys(match for answer in succeeded for match in answer)), any_failed
