import os
import httpx
import pandas as pd
import yfinance as yf
from datetime import date

FRED_API_KEY = os.getenv("FRED_API_KEY", "")
FRED_BASE_URL = "https://api.stlouisfed.org/fred/series/observations"


def fetch_prices(ticker: str, start: date, end: date) -> pd.DataFrame:
    df = yf.download(ticker, start=start, end=end, auto_adjust=True, progress=False)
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
    clean_id = series_id.removeprefix("FRED:")

    async with httpx.AsyncClient(timeout=30) as client:
        resp = await client.get(
            FRED_BASE_URL,
            params={
                "series_id": clean_id,
                "observation_start": start.isoformat(),
                "observation_end": end.isoformat(),
                "api_key": FRED_API_KEY,
                "file_type": "json",
            },
        )
        resp.raise_for_status()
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
