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
# Smaller jumps must be taken back almost entirely: real rates also rebound the next day
# (BRLUSD=X fell 9.7% on 2008-10-07, and 15% of that remained).
LARGE_JUMP = 0.12
MAX_UNREVERSED_SMALL = 0.1
MAX_BAD_RUN = 3  # bad quotes can last a few days (IDRUSD=X, 2013-11-29 to 12-09)
# Stricter, since real rates can move for two days and largely recover (AUDUSD=X, October 2008).
MAX_UNREVERSED_RUN = 0.1
LOOKAHEAD_DAYS = 7  # a bad quote is recognised by the rates after it

# Yahoo calls these indices "USD" too, but they measure volatility or an exchange rate.
_GAUGE = re.compile(
    r"\^(?:VIX\w*|VVIX|VX\w{1,4}|RVX|OVX|GVZ|EVZ|SKEW|MOVE|INDIAVIX|XD[ABCENS])|DX-Y\.NYB"
)


@dataclass(frozen=True)
class Quote:
    """What a series is quoted in: `unit` as the provider writes it, `currency` its major one.

    `reason` says why it is not converted: "not_a_price" (rates and economic levels),
    "index", "gauge", "exchange_rate" or "unknown". All but the first can still be held.
    The returns of an index stay in its `currency`; gauges and exchange rates have none.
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
    elif _GAUGE.fullmatch(ticker):
        reason = "gauge"
    elif instrument == "INDEX":
        reason = "index"  # points; a gauge missing above would be ruined by a conversion
    elif instrument == "CURRENCY" or ticker.endswith("=X"):
        reason = "exchange_rate"  # in its own currency it would be a constant
    major, divisor = (None, 1) if reason in ("gauge", "exchange_rate") else _major(unit)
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
    """The rates without bad quotes, which Yahoo has (ZARUSD=X +20% for one day).

    Only a jump that is taken back at once, or within MAX_BAD_RUN values, counts: in a crisis
    real rates also move by more than 5% a day, in both directions. The newest values cannot
    be judged yet.
    """
    s = rates.dropna().sort_index()
    s = s[s > 0]
    move = np.log(s).diff()
    back = move.shift(-1)
    jump = (move.abs() > BAD_RATE) & (back.abs() > BAD_RATE)
    share = np.where(move.abs() < LARGE_JUMP, MAX_UNREVERSED_SMALL, MAX_UNREVERSED)
    s = s[~(jump & ((move + back).abs() < share * move.abs()))]
    return s[~_bad_runs(np.log(s).to_numpy())]


def _bad_runs(logs: np.ndarray) -> np.ndarray:
    """Marks runs of 2 to MAX_BAD_RUN values between a jump and a jump back.

    One after the other, each against the last good value: the good days between two bad
    runs would otherwise look like a bad run themselves.
    """
    bad = np.zeros(len(logs), dtype=bool)
    i = 1
    while i < len(logs):
        good, jump = logs[i - 1], abs(logs[i] - logs[i - 1])
        if jump > BAD_RATE:
            for after in range(i + 2, min(i + MAX_BAD_RUN + 1, len(logs))):
                is_back = abs(logs[after] - good) < MAX_UNREVERSED_RUN * jump
                if is_back and abs(logs[after] - logs[after - 1]) > BAD_RATE:
                    bad[i:after] = True
                    i = after
                    break
        i += 1
    return bad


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
