import logging
import os
import re
from datetime import date, timedelta

import httpx
import pandas as pd
import yfinance as yf

# Suppress httpx/httpcore INFO logs so FRED request URLs (containing api_key) are never logged.
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)

FRED_BASE_URL = "https://api.stlouisfed.org/fred/series/observations"

_URL_WITH_KEY_RE = re.compile(r"https?://[^\s'\"]*api_key=[^\s'\"]*", re.IGNORECASE)
_API_KEY_PARAM_RE = re.compile(r"(api_key=)[^\s&'\"\)]+", re.IGNORECASE)


class FredNonRetryableError(Exception):
    """Raised when a FRED request cannot succeed on retry (missing key or 4xx)."""


def sanitize_error_detail(message: str) -> str:
    """Remove any FRED api_key or URLs containing it from an error message."""
    cleaned = _URL_WITH_KEY_RE.sub("[redacted-url]", message)
    cleaned = _API_KEY_PARAM_RE.sub(r"\1[REDACTED]", cleaned)
    api_key = os.getenv("FRED_API_KEY", "").strip()
    if api_key:
        cleaned = cleaned.replace(api_key, "[REDACTED]")
    return cleaned


def fetch_prices(ticker: str, start: date, end: date) -> pd.DataFrame:
    # yfinance `end` is exclusive; add 1 day so the requested end date is included.
    df = yf.download(
        ticker,
        start=start,
        end=end + timedelta(days=1),
        auto_adjust=True,
        progress=False,
    )
    if df.empty:
        return pd.DataFrame(columns=["ticker", "ts", "close", "volume"])

    # Newer yfinance returns MultiIndex columns even for single ticker
    if isinstance(df.columns, pd.MultiIndex):
        df.columns = df.columns.droplevel(1)

    df = df.reset_index()

    # Column names vary by yfinance version
    date_col = "Date" if "Date" in df.columns else df.columns[0]
    close_col = "Close" if "Close" in df.columns else "Adj Close"
    vol_col = "Volume" if "Volume" in df.columns else None

    df = df.rename(columns={date_col: "ts", close_col: "close"})
    if vol_col:
        df = df.rename(columns={vol_col: "volume"})
    else:
        df["volume"] = 0

    df["ticker"] = ticker
    df = df[["ticker", "ts", "close", "volume"]].copy()

    df["close"] = pd.to_numeric(df["close"], errors="coerce").ffill(limit=5)
    df["volume"] = pd.to_numeric(df["volume"], errors="coerce").fillna(0).astype(int)
    df = df.dropna(subset=["close"])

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
