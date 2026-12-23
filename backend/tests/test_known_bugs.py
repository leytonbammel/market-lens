"""Regression tests at the service level, one per bug listed in the roadmap."""
import asyncio
from datetime import date

import numpy as np
import pandas as pd
import pytest

from conftest import walk
from services import correlation as service, stats

START, END = date(2020, 1, 1), date(2024, 12, 31)


def matrix(tickers, window=60):
    out = asyncio.run(service.rolling_correlation_matrix(tickers, START, END, window))
    return out.get("matrix", out)


def test_ccf_positive_lag_means_a_leads_b(use_prices):
    days = pd.bdate_range("2022-01-03", periods=300)
    a = walk(days, 1)
    use_prices({"A": a, "B": a.shift(3)})
    out = asyncio.run(service.cross_correlation_function("A", "B", START, END, 10))
    peak = max(out["lags"], key=lambda x: abs(x["corr"]))
    assert peak["lag"] == 3
    assert peak["corr"] == pytest.approx(1, abs=0.02)
    assert [x["lag"] for x in out["lags"]] == list(range(-10, 11))


def test_matrix_ignores_crypto_weekends(use_prices):
    days = pd.date_range("2022-01-03", periods=300)
    crypto = walk(days, 2)
    # Same prices sampled on weekdays: identical once aligned on common dates.
    use_prices({"SPY": crypto[crypto.index.dayofweek < 5], "BTC-USD": crypto})
    assert matrix(["SPY", "BTC-USD"])["SPY"]["BTC-USD"] == pytest.approx(1, abs=1e-4)


def test_ccf_keeps_mondays(use_prices):
    days = pd.date_range("2022-01-03", periods=280)
    crypto = walk(days, 3)
    stock = crypto[crypto.index.dayofweek < 5]
    use_prices({"SPY": stock, "BTC-USD": crypto})
    out = asyncio.run(service.cross_correlation_function("SPY", "BTC-USD", START, END, 5))
    assert out["n"] == len(stock) - 1


def test_rate_crossing_zero_uses_differences(use_prices):
    days = pd.bdate_range("2022-01-03", periods=200)
    steps = np.random.default_rng(4).normal(0, 0.05, 200)
    spread = pd.Series(np.cumsum(steps), index=days)
    assert spread.min() < 0 < spread.max()
    stock = pd.Series(100 * np.exp(np.cumsum(steps / 10)), index=days)
    use_prices({"FRED:T10Y2Y": spread, "SPY": stock})
    assert matrix(["FRED:T10Y2Y", "SPY"])["FRED:T10Y2Y"]["SPY"] == pytest.approx(1, abs=1e-4)


def test_low_frequency_series_is_resampled(use_prices):
    days = pd.date_range("2020-01-01", "2023-12-31")
    stock = walk(days, 5)
    cpi = stock.groupby(stock.index.to_period("M")).last()
    cpi.index = cpi.index.to_timestamp()  # FRED stamps a month with its first day
    use_prices({"SPY": stock[stock.index.dayofweek < 5], "FRED:CPIAUCSL": cpi})
    rho = matrix(["SPY", "FRED:CPIAUCSL"], 36)["SPY"]["FRED:CPIAUCSL"]
    assert rho > 0.9


def test_two_monthly_values_align_with_daily_ones():
    days = pd.bdate_range("2021-05-03", "2021-06-30")
    months = pd.Series([1.0, 2.0], pd.DatetimeIndex(["2021-05-01", "2021-06-01"]))
    levels = stats.align_pair(walk(days, 1), months)  # May 1 was a Saturday
    assert levels.index.tolist() == months.index.tolist()


def test_short_range_still_gives_a_matrix(use_prices):
    days = pd.bdate_range("2022-01-03", periods=20)
    use_prices({"A": walk(days, 6), "B": walk(days, 7)})
    assert matrix(["A", "B"], 90)["A"]["B"] is not None
