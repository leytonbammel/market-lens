import re
from typing import Annotated

from fastapi import HTTPException, Query
from pydantic import AfterValidator

MAX_TICKERS = 25

# Characters Yahoo uses (M&M.NS, NIFTY_FIN_SERVICE.NS, ^GSPC, CL=F). yfinance puts the
# symbol into a URL path unescaped, so never allow "/", "?", "#", "%" or a comma.
# Keep in sync with TICKER_RE in frontend/src/utils/presets.ts.
TICKER_RE = re.compile(r"(FRED:)?[A-Za-z0-9.\-=^&_]{1,20}")


def is_valid_ticker(ticker: str) -> bool:
    return TICKER_RE.fullmatch(ticker) is not None


def check_ticker(raw: str) -> str:
    """The stripped ticker, or ValueError (a 422 when used in a request model)."""
    ticker = raw.strip()
    if not is_valid_ticker(ticker):
        raise ValueError(f"Invalid ticker symbol: {raw!r}")
    return ticker


Ticker = Annotated[str, AfterValidator(check_ticker), Query()]


def parse_tickers(raw: str) -> list[str]:
    """Split a comma-separated list, dropping blanks and repeats, keeping order."""
    try:
        tickers = list(dict.fromkeys(check_ticker(t) for t in raw.split(",") if t.strip()))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    if len(tickers) > MAX_TICKERS:
        raise HTTPException(status_code=422, detail=f"At most {MAX_TICKERS} tickers are allowed.")
    return tickers
