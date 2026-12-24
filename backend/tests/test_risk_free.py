"""Sharpe ratios over the 3-month T-bill (FRED:DTB3), checked against plain numpy."""
import json
from datetime import date, timedelta

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from conftest import walk
from main import app
from services import data_fetch, stats
from workers import tasks

BILL = "FRED:DTB3"
DAYS = pd.bdate_range("2021-01-04", periods=500)
ALL_DAYS = pd.date_range(DAYS[0], DAYS[-1])


def flat(rate, index=DAYS):
    return pd.Series(float(rate), index=index)


def yearly(discount):
    """The effective annual yield of a bill quoted at a bank discount, in percent."""
    return (1 - discount / 100 * 91 / 360) ** (-365.25 / 91) - 1


def by_hand(bills, first, last):
    """The bill rolled over every calendar day, at the last rate quoted by then."""
    log_growth, day = 0.0, first
    while day < last:
        discount = bills[bills.index <= day].iloc[-1]
        log_growth += np.log(1 + yearly(discount)) / 365.25
        day += timedelta(days=1)
    return np.exp(log_growth / ((last - first).days / 365.25)) - 1


def rows(columns, bills, kinds=None):
    out = stats.asset_stats(pd.DataFrame(columns), list(columns), kinds, bills)
    json.dumps(out, allow_nan=False)
    return {row["ticker"]: row for row in out}


def mix(columns, bills):
    out = stats.portfolio(
        pd.DataFrame(columns), list(columns), [1] * len(columns), bills=bills
    )
    json.dumps(out, allow_nan=False)
    return out


def assert_sharpe(got, rate):
    assert got["sharpe"] == pytest.approx((got["ann_return"] - rate) / got["ann_vol"], abs=2e-4)


# --- the rate --------------------------------------------------------------


def test_the_quoted_discount_becomes_a_yearly_yield():
    row = rows({"A": walk(DAYS, 1)}, flat(5))["A"]
    assert row["risk_free"] == {"ticker": BILL, "currency": "USD", "rate": round(yearly(5), 6)}
    assert row["risk_free"]["rate"] > 0.05  # the discount understates the yield
    assert_sharpe(row, yearly(5))


@pytest.mark.parametrize("rate", [0, -0.05])
def test_zero_and_negative_rates_count(rate):
    row = rows({"A": walk(DAYS, 1)}, flat(rate))["A"]
    assert row["risk_free"]["rate"] == pytest.approx(yearly(rate), abs=1e-6)
    assert_sharpe(row, yearly(rate))


def test_each_asset_has_the_rate_of_its_own_dates():
    bills = pd.Series(np.linspace(0.1, 5, len(DAYS)), DAYS)
    late = DAYS[300:]
    got = rows({"A": walk(DAYS, 1), "B": walk(late, 2)}, bills)
    for ticker, index in (("A", DAYS), ("B", late)):
        want = by_hand(bills, index[0], index[-1])
        assert got[ticker]["risk_free"]["rate"] == pytest.approx(want, abs=1e-6)
        assert_sharpe(got[ticker], want)
    assert got["B"]["risk_free"]["rate"] > got["A"]["risk_free"]["rate"] + 0.01


def test_weekends_use_the_last_rate_before_them():
    bills = pd.Series(np.linspace(0.1, 5, len(DAYS)), DAYS)
    first = pd.Timestamp("2021-06-05")  # a Saturday
    crypto = pd.date_range(first, "2021-10-03")
    row = rows({"BTC-USD": walk(crypto, 3)}, bills)["BTC-USD"]
    assert row["risk_free"]["rate"] == pytest.approx(by_hand(bills, first, crypto[-1]), abs=1e-6)


def test_a_missing_rate_never_counts_as_zero():
    columns = {"A": walk(DAYS, 1)}
    empty = pd.Series(dtype=float)
    for bills in (empty, flat(5, DAYS[:200]), flat(5, DAYS[200:]), flat(5).drop(DAYS[200:230])):
        row, out = rows(columns, bills)["A"], mix(columns, bills)
        for got in (row, out):
            assert got["risk_free"] == {"ticker": BILL, "currency": "USD", "rate": None}
            assert got["sharpe"] is None and got["ann_return"] is not None


def test_rates_published_some_days_late_still_cover_the_range():
    columns = {"A": walk(DAYS, 1)}
    assert rows(columns, flat(5, DAYS[2:-4]))["A"]["risk_free"]["rate"] == round(yearly(5), 6)


def test_without_the_choice_the_rate_is_zero():
    row, out = rows({"A": walk(DAYS, 1)}, None)["A"], mix({"A": walk(DAYS, 1)}, None)
    for got in (row, out):
        assert got["risk_free"] is None
        assert_sharpe(got, 0)


def test_what_cannot_be_held_has_no_rate():
    row = rows({"FRED:DGS10": walk(DAYS, 1)}, flat(5), {"FRED:DGS10": "rate"})["FRED:DGS10"]
    assert row["risk_free"] is None and row["sharpe"] is None


# --- portfolio and presets --------------------------------------------------


def test_the_rate_changes_nothing_but_the_portfolio_sharpe():
    columns = {"A": walk(DAYS, 1), "B": walk(DAYS, 2)}
    bills = flat(4, DAYS[::2])  # other dates than the assets'
    plain, out = mix(columns, None), mix(columns, bills)
    assert_sharpe(out, yearly(4))
    changed = {k for k in out if out[k] != plain[k]}
    assert changed == {"sharpe", "risk_free"}


def test_a_monthly_portfolio_uses_the_days_its_values_were_measured():
    months = pd.date_range("2021-01-01", "2022-11-01", freq="MS")
    bills = pd.Series(np.linspace(0.1, 5, len(DAYS)), DAYS)
    out = mix({"CSV:M": walk(months, 1, vol=0.04), "A": walk(DAYS, 2)}, bills)
    assert out["frequency"] == "monthly"
    last = DAYS[-1] if DAYS[-1].strftime("%Y-%m") == "2022-11" else pd.Timestamp("2022-11-30")
    want = by_hand(bills, pd.Timestamp("2021-01-29"), min(last, DAYS[-1]))
    assert out["risk_free"]["rate"] == pytest.approx(want, abs=1e-6)
    assert_sharpe(out, want)


@pytest.mark.parametrize("method", ["inverse_volatility", "min_variance"])
def test_every_holdout_part_has_the_rate_of_its_own_dates(method):
    prices = pd.DataFrame({"A": walk(DAYS, 1), "B": walk(DAYS, 2, vol=0.02)})
    bills = pd.Series(np.linspace(0.1, 5, len(DAYS)), DAYS)
    plain = stats.preset_weights(prices, ["A", "B"], method)
    out = stats.preset_weights(prices, ["A", "B"], method, None, bills)
    json.dumps(out, allow_nan=False)
    assert out["weights"] == plain["weights"] and out["data_version"] == plain["data_version"]
    holdout, before = out["holdout"], plain["holdout"]
    parts = [holdout, *holdout["walk_forward"]["splits"]]
    assert len(parts) == 6
    rates = []
    for part, old in zip(parts, [before, *before["walk_forward"]["splits"]]):
        base = pd.Timestamp(part["fit"]["end"])  # the first return is measured from here
        want = by_hand(bills, base, pd.Timestamp(part["test"]["end"]))
        assert part["risk_free"]["rate"] == pytest.approx(want, abs=1e-6)
        assert old["risk_free"] is None
        for name in ("preset", "equal_weight"):
            assert_sharpe(part[name], want)
            assert_sharpe(old[name], 0)
        rates.append(want)
    assert rates[1:] == sorted(rates[1:])


# --- API --------------------------------------------------------------------

WINDOW = {"start": "2021-01-04", "end": "2022-12-02"}
CALLS = [
    ("/assets/stats", {}),
    ("/portfolio", {"weights": "1,1"}),
    ("/portfolio/preset", {"method": "min_variance"}),
]


def _used(path, body):
    if path == "/assets/stats":
        return body[0]["risk_free"]
    return (body["holdout"] if path == "/portfolio/preset" else body)["risk_free"]


@pytest.mark.parametrize("path, extra", CALLS)
def test_endpoints_take_the_rate(use_prices, path, extra):
    use_prices({"SPY": walk(DAYS, 1), "GLD": walk(DAYS, 2), BILL: flat(5)})
    client = TestClient(app)
    params = {"tickers": "SPY,GLD", **WINDOW, **extra}
    assert _used(path, client.get(path, params=params).json()) is None
    body = client.get(path, params={**params, "rf": "tbill"}).json()
    assert _used(path, body)["rate"] == pytest.approx(yearly(5), abs=1e-6)
    assert client.get(path, params={**params, "rf": "5"}).status_code == 422


def test_the_rate_is_read_from_before_the_range(use_prices, monkeypatch):
    from services import correlation

    use_prices({"SPY": walk(DAYS, 1), BILL: flat(5)})
    load, seen = correlation._load_prices, []

    async def spy(tickers, start, end):
        seen.append((tickers, start.isoformat(), end.isoformat()))
        return await load(tickers, start, end)

    monkeypatch.setattr(correlation, "_load_prices", spy)
    params = {"tickers": "SPY", **WINDOW, "rf": "tbill"}
    assert TestClient(app).get("/assets/stats", params=params).status_code == 200
    assert ([BILL], "2020-12-25", "2022-12-02") in seen
    early = {**params, "start": "0001-01-01"}
    assert TestClient(app).get("/assets/stats", params=early).status_code == 200


@pytest.mark.parametrize("series, first", [(BILL, "2023-12-27"), ("FRED:DGS10", "2024-01-06")])
def test_the_rate_is_fetched_from_before_the_range(monkeypatch, series, first):
    """A range can start at a weekend, whose rate is Friday's; the log keeps the range."""
    fetched, logged = [], []

    async def fetch(series_id, start, end):
        fetched.append((start.isoformat(), end.isoformat()))
        return pd.DataFrame({"ticker": [series_id], "ts": [pd.Timestamp("2024-01-08")], "close": [5.0]})

    async def metadata(series_id):
        return "Percent", "Daily"

    monkeypatch.setattr(data_fetch, "fetch_fred_series", fetch)
    monkeypatch.setattr(data_fetch, "fetch_fred_metadata", metadata)
    monkeypatch.setattr(tasks, "_store_fred_metadata", lambda *a: None)
    monkeypatch.setattr(tasks, "_upsert_rows", lambda rows: None)
    monkeypatch.setattr(tasks, "bump_ticker_version", lambda t: None)
    monkeypatch.setattr(tasks, "_record_fetch_log", lambda *a, **k: logged.append(a[:3]))
    tasks.ingest_fred.run(series, "2024-01-06", "2024-02-01")
    assert fetched == [(first, "2024-02-01")]
    assert logged == [(series, date(2024, 1, 6), date(2024, 2, 1))]


def test_cache_keys_cover_the_choice_and_the_version_of_the_rate(use_prices, monkeypatch):
    prices = {"SPY": walk(DAYS, 1), "GLD": walk(DAYS, 2)}
    use_prices({**prices, BILL: flat(5)})
    versions, keys, stored = {}, [], []
    monkeypatch.setattr("routers.correlations.get_ticker_versions", lambda ts: versions)
    monkeypatch.setattr("routers.correlations.cache_get", lambda key: keys.append(key))
    monkeypatch.setattr("routers.correlations.cache_set", lambda key, *a, **k: stored.append(key))
    client = TestClient(app)
    for path, extra in CALLS[1:]:
        def key(**more):
            params = {"tickers": "SPY,GLD", **WINDOW, **extra, **more}
            assert client.get(path, params=params).status_code == 200
            return keys[-1]

        versions.clear()
        plain, bill = key(), key(rf="tbill")
        versions[BILL] = 1
        assert len({plain, bill, key(rf="tbill")}) == 3 and key() == plain
        assert keys[-1] in stored and bill in stored
    use_prices(prices)  # the rate may still be loading
    stored.clear()
    for path, extra in CALLS[1:]:
        params = {"tickers": "SPY,GLD", **WINDOW, **extra, "rf": "tbill"}
        assert client.get(path, params=params).status_code == 200
    assert stored == []
