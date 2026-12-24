"""Pure rules for what a series is quoted in, and conversion of prices to one currency.

A price is converted as price / divisor * CURUSD / BASEUSD, with Yahoo's daily rates
("JPYUSD=X"). Every rate goes through the dollar, so one series per currency is enough.
Index points, exchange rates and series without a known currency are never converted.
"""
import re
from collections.abc import Mapping
from dataclasses import dataclass

import numpy as np
import pandas as pd

from services import stats

# Units that are a fraction of a currency. Yahoo tells pence ("GBp") from pounds by case only.
SUBUNITS = {
    "GBp": ("GBP", 100),
    "GBX": ("GBP", 100),
    "ZAc": ("ZAR", 100),
    "ZAC": ("ZAR", 100),
    "ILA": ("ILS", 100),
    "USX": ("USD", 100),
    "KWF": ("KWD", 1000),
}
_CODE = re.compile(r"[A-Z]{3}")

# FRED's units of a price: "Dollars per Barrel", "U.S. Dollars", or "... to One Euro".
_FRED_UNIT = re.compile(r"(.+?)(?: per .+|( to one .+))?", re.IGNORECASE)
_FRED_CURRENCIES = {
    "u.s. dollars": "USD", "us dollars": "USD", "dollars": "USD",
    "u.s. cents": "USX", "us cents": "USX", "cents": "USX",
    "euros": "EUR", "euro": "EUR", "yen": "JPY", "japanese yen": "JPY",
    "british pounds": "GBP", "pounds sterling": "GBP",
    "swiss francs": "CHF", "chinese yuan": "CNY",
}
# Used until their metadata is stored; the FRED prices that services.stats knows by name.
_FRED_DEFAULT_UNITS = {
    "FRED:DEXUSEU": "U.S. Dollars to One Euro",
    "FRED:DCOILWTICO": "Dollars per Barrel",
}

MAX_RATE_AGE_DAYS = 7  # weekends and holidays; an older rate is no rate
LEAD_DAYS = 10  # rates are needed from before a range that starts at a weekend or holiday
BAD_RATE = 0.05  # log moves larger than this, to a value and back, mark it as a bad quote
MAX_UNREVERSED = 0.3  # the share of the first move that may remain afterwards


@dataclass(frozen=True)
class Quote:
    """What a series is quoted in: `unit` as the provider writes it, `currency` its major one.

    `reason` says why it is not converted: "not_a_price" (rates and economic levels),
    "index", "exchange_rate" or "unknown". The last two and "index" can still be held.
    """

    ticker: str
    unit: str | None = None
    currency: str | None = None
    divisor: int = 1
    reason: str | None = None


def _major(unit: str | None) -> tuple[str | None, int]:
    if unit in SUBUNITS:
        return SUBUNITS[unit]
    return (unit, 1) if unit and _CODE.fullmatch(unit) else (None, 1)


def quote_of(
    ticker: str,
    kinds: stats.Kinds,
    stored: tuple[str | None, str | None] | None = None,
    fred_units: str | None = None,
) -> Quote:
    """`stored` is Yahoo's (currency, instrument type), None before the first fetch."""
    if not stats.is_investable(ticker, kinds):
        return Quote(ticker, reason="not_a_price")
    unit, instrument = stored or (None, None)
    reason = None
    if ticker.startswith("FRED:"):
        text = fred_units or _FRED_DEFAULT_UNITS.get(ticker, "")
        match = _FRED_UNIT.fullmatch(text)
        unit = _FRED_CURRENCIES.get(match[1].lower()) if match else None
        reason = "exchange_rate" if match and match[2] else None
    elif instrument == "INDEX":
        reason = "index"  # points: ^VIX and the dollar index are "USD" to Yahoo too
    elif instrument == "CURRENCY" or ticker.endswith("=X"):
        reason = "exchange_rate"  # in its own currency it would be a constant
    major, divisor = _major(unit)
    return Quote(ticker, unit, major, divisor, reason or (None if major else "unknown"))


def is_mixed(quotes: Mapping[str, Quote]) -> bool:
    """Whether returns in different currencies are compared; pence and pounds are one."""
    return len({q.currency for q in quotes.values() if q.currency}) > 1


def fx_for(quote: Quote, base: str) -> list[str]:
    """The rates needed to convert one series."""
    if quote.reason or quote.currency == base:
        return []
    return [f"{code}USD=X" for code in (base, quote.currency) if code != "USD"]


def fx_tickers(quotes: Mapping[str, Quote], base: str) -> list[str]:
    return list(dict.fromkeys(t for q in quotes.values() for t in fx_for(q, base)))


def clean_rates(rates: pd.Series) -> pd.Series:
    """The rates without isolated bad quotes, which Yahoo has (ZARUSD=X +20% for one day).

    Only a jump that the next value takes back counts: in a crisis real rates also move by
    more than 5% a day, in both directions. The newest value cannot be judged yet.
    """
    s = rates.dropna().sort_index()
    s = s[s > 0]
    move = np.log(s).diff()
    back = move.shift(-1)
    jump = (move.abs() > BAD_RATE) & (back.abs() > BAD_RATE)
    return s[~(jump & ((move + back).abs() < MAX_UNREVERSED * move.abs()))]


def convert(
    prices: pd.DataFrame, quotes: Mapping[str, Quote], base: str, rates: pd.DataFrame
) -> pd.DataFrame:
    """`prices` in `base`, on each asset's own dates, with the latest rate on or before each.

    A date without a rate from the week before has no value, and an asset without any is left
    out: its native prices would pass for converted ones.
    """
    known = {t: clean_rates(rates[t]) for t in rates.columns}

    def in_dollars(code: str, index: pd.DatetimeIndex) -> pd.Series | float:
        if code == "USD":
            return 1.0
        series = known.get(f"{code}USD=X")
        if series is None or series.empty:
            return np.nan
        limit = pd.Timedelta(days=MAX_RATE_AGE_DAYS)
        return series.reindex(index, method="ffill", tolerance=limit)

    out = prices.copy()
    for ticker in prices.columns:
        quote = quotes[ticker]
        if quote.reason or (quote.currency == base and quote.divisor == 1):
            continue
        s = prices[ticker].dropna() / quote.divisor
        if quote.currency != base:
            s = s * in_dollars(quote.currency, s.index) / in_dollars(base, s.index)
        if s.notna().any():
            out[ticker] = s
        else:
            del out[ticker]
    return out
