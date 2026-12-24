import re
from typing import Annotated, Literal

from fastapi import HTTPException, Query
from pydantic import AfterValidator

from services.csv_import import CSV_PREFIX, NAME_PATTERN, is_csv_ticker
from services.currency import SUBUNITS

MAX_TICKERS = 25

# Characters Yahoo uses (M&M.NS, NIFTY_FIN_SERVICE.NS, ^GSPC, CL=F). yfinance puts the
# symbol into a URL path unescaped, so never allow "/", "?", "#", "%" or a comma.
# Keep in sync with TICKER_RE in frontend/src/utils/presets.ts.
TICKER_RE = re.compile(rf"(?:FRED:)?[A-Za-z0-9.\-=^&_]{{1,20}}|{CSV_PREFIX}{NAME_PATTERN}")


def is_valid_ticker(ticker: str) -> bool:
    return TICKER_RE.fullmatch(ticker) is not None


def check_ticker(raw: str) -> str:
    """The stripped ticker, or ValueError (a 422 when used in a request model)."""
    ticker = raw.strip()
    if not is_valid_ticker(ticker):
        raise ValueError(f"Invalid ticker symbol: {raw!r}")
    return ticker


def check_provider_ticker(raw: str) -> str:
    """As above, for tickers that will be fetched: imported series have no provider."""
    ticker = check_ticker(raw)
    if is_csv_ticker(ticker):
        raise ValueError(f"{ticker} is an imported series, so it cannot be fetched.")
    return ticker


Ticker = Annotated[str, AfterValidator(check_ticker), Query()]
ProviderTicker = Annotated[str, AfterValidator(check_provider_ticker), Query()]


def check_base(code: str | None) -> str | None:
    if code is not None and (not re.fullmatch(r"[A-Z]{3}", code) or code in SUBUNITS):
        raise ValueError(f"Not a currency code: {code!r}")
    return code


Base = Annotated[
    str | None,
    AfterValidator(check_base),
    Query(description="Convert prices to this currency (e.g. USD); as quoted without it"),
]


# The name of the choice, not a number: the rate depends on the dates of each result.
RiskFreeRate = Annotated[
    Literal["tbill"] | None,
    Query(description="Sharpe ratios over the 3-month US Treasury bill (FRED:DTB3); 0 without it"),
]


def parse_tickers(raw: str, limit: int = MAX_TICKERS) -> list[str]:
    """Split a comma-separated list, dropping blanks and repeats, keeping order."""
    try:
        tickers = list(dict.fromkeys(check_ticker(t) for t in raw.split(",") if t.strip()))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    if len(tickers) > limit:
        raise HTTPException(status_code=422, detail=f"At most {limit} tickers are allowed.")
    return tickers
