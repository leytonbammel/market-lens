"""Currencies: what each ticker is quoted in, and conversion checked against plain pandas."""
import asyncio
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

import routers.assets as assets_router
import services.data_fetch as data_fetch
import workers.tasks as tasks
from conftest import walk
from main import app
from services import correlation, currency, stats
from services.currency import quote_of
from services.fetch_log import FetchLogEntry, plan_load

DAYS = pd.bdate_range("2022-01-03", periods=400, tz="UTC")
FX_DAYS = pd.bdate_range("2021-12-24", "2023-12-29", tz="UTC")
ALL_DAYS = pd.date_range("2022-01-01", "2023-07-31", tz="UTC")
WINDOW = {"start": "2022-01-01", "end": "2023-12-31"}

QUOTED = {
    "SPY": ("USD", "ETF"), "7203.T": ("JPY", "EQUITY"), "VOD.L": ("GBp", "EQUITY"),
    "NPN.JO": ("ZAc", "EQUITY"), "BTC-USD": ("USD", "CRYPTOCURRENCY"),
    "^N225": ("JPY", "INDEX"), "JPY=X": ("JPY", "CURRENCY"),
}


# --- classification ---------------------------------------------------------


@pytest.mark.parametrize("unit, major, divisor", [
    ("USD", "USD", 1), ("JPY", "JPY", 1), ("GBP", "GBP", 1),
    ("GBp", "GBP", 100), ("GBX", "GBP", 100), ("ZAc", "ZAR", 100), ("ILA", "ILS", 100),
    ("USX", "USD", 100), ("KWF", "KWD", 1000),
])
def test_quote_units(unit, major, divisor):
    quote = quote_of("X", {}, (unit, "EQUITY"))
    assert (quote.unit, quote.currency, quote.divisor, quote.reason) == (unit, major, divisor, None)


@pytest.mark.parametrize("ticker, kinds, stored, units, reason, major", [
    ("^GSPC", {}, ("USD", "INDEX"), None, "index", "USD"),
    ("^STOXX50E", {}, (None, "INDEX"), None, "index", None),
    ("^VIX", {}, ("USD", "INDEX"), None, "gauge", None),
    ("^VIX3M", {}, None, None, "gauge", None),
    ("^INDIAVIX", {}, ("INR", "INDEX"), None, "gauge", None),
    ("DX-Y.NYB", {}, ("USD", "INDEX"), None, "gauge", None),
    ("JPY=X", {}, ("JPY", "CURRENCY"), None, "exchange_rate", None),
    ("^TNX", {}, ("USD", "INDEX"), None, "not_a_price", None),
    ("FRED:DGS10", {}, None, "Percent", "not_a_price", None),
    ("FRED:M2SL", {"FRED:M2SL": "index"}, None, "Billions of Dollars", "not_a_price", None),
    ("CSV:x", {"CSV:x": "rate"}, None, None, "not_a_price", None),
    ("CSV:x", {"CSV:x": "price"}, None, None, "unknown", None),
    ("OLD", {}, None, None, "unknown", None),
    ("ODD", {}, (None, "EQUITY"), None, "unknown", None),
    ("ODD", {}, ("points", "EQUITY"), None, "unknown", None),
    ("FRED:DCOILWTICO", {}, None, None, None, "USD"),
    ("FRED:X", {"FRED:X": "price"}, None, "Dollars per Barrel", None, "USD"),
    ("FRED:X", {"FRED:X": "price"}, None, "U.S. Dollars", None, "USD"),
    ("FRED:X", {"FRED:X": "price"}, None, "US Cents per Pound", None, "USD"),
    ("FRED:X", {"FRED:X": "price"}, None, "Euros per Metric Ton", None, "EUR"),
    ("FRED:DEXUSEU", {}, None, None, "exchange_rate", None),
    ("FRED:X", {"FRED:X": "price"}, None, "Japanese Yen to One U.S. Dollar", "exchange_rate", None),
    ("FRED:X", {"FRED:X": "price"}, None, "Canadian Dollars to One U.S. Dollar", "exchange_rate", None),
])
def test_what_has_a_currency(ticker, kinds, stored, units, reason, major):
    quote = quote_of(ticker, kinds, stored, units)
    assert (quote.reason, quote.currency) == (reason, major)


def _quotes(*tickers, **kinds):
    return {t: quote_of(t, kinds, QUOTED.get(t)) for t in tickers}


def test_mixed_compares_major_currencies():
    assert currency.is_mixed(_quotes("7203.T", "SPY"))
    assert currency.is_mixed(_quotes("^N225", "SPY"))  # returns in yen beside returns in dollars
    assert not currency.is_mixed(_quotes("SPY", "BTC-USD", "FRED:DGS10", "CSV:x"))
    # A fear gauge or an exchange rate has no currency, whatever Yahoo calls it.
    gauges = {t: quote_of(t, {}, ("USD", "INDEX")) for t in ("^VIX", "DX-Y.NYB")}
    assert not currency.is_mixed({**_quotes("7203.T", "JPY=X", "FRED:DEXUSEU"), **gauges})
    pence = {"A": quote_of("A", {}, ("GBp", "EQUITY")), "B": quote_of("B", {}, ("GBP", "ETF"))}
    assert not currency.is_mixed(pence)


def test_only_the_rates_that_are_needed_are_loaded():
    assert currency.fx_tickers(_quotes("SPY", "BTC-USD", "^N225", "JPY=X", "CSV:x"), "USD") == []
    assert currency.fx_tickers(_quotes("SPY", "7203.T", "VOD.L"), "USD") == ["JPYUSD=X", "GBPUSD=X"]
    assert currency.fx_tickers(_quotes("SPY", "7203.T"), "GBP") == ["GBPUSD=X", "JPYUSD=X"]
    assert currency.fx_tickers(_quotes("VOD.L"), "GBP") == []


# --- conversion -------------------------------------------------------------


@pytest.fixture
def market():
    jpy, gbp, zar = (walk(FX_DAYS, s, vol=0.005, start=v)
                     for s, v in ((11, 0.0067), (12, 1.27), (13, 0.055)))
    return {
        "SPY": walk(DAYS, 1, start=400), "7203.T": walk(DAYS, 2, start=3000),
        "VOD.L": walk(DAYS, 3, start=125), "NPN.JO": walk(DAYS, 4, start=67000),
        "BTC-USD": walk(ALL_DAYS, 5, vol=0.03, start=30000), "^N225": walk(DAYS, 6, start=30000),
        "JPY=X": 1 / jpy.reindex(DAYS), "FRED:DGS10": walk(DAYS, 7, start=4),
        "JPYUSD=X": jpy, "GBPUSD=X": gbp, "ZARUSD=X": zar,
    }


def _by_hand(market, base):
    """Independent of services.currency: one column at a time, in plain pandas."""
    def usd(code, index):
        if code == "USD":
            return 1.0
        return market[f"{code}USD=X"].reindex(market[f"{code}USD=X"].index.union(index)).ffill()[index]

    units = {"SPY": ("USD", 1), "7203.T": ("JPY", 1), "VOD.L": ("GBP", 100),
             "NPN.JO": ("ZAR", 100), "BTC-USD": ("USD", 1)}
    out = dict(market)
    for ticker, (code, per) in units.items():
        s = market[ticker]
        out[ticker] = s / per * usd(code, s.index) / usd(base, s.index)
    return out


@pytest.mark.parametrize("base", ["USD", "GBP", "JPY"])
def test_converted_prices_match_pandas(market, base):
    basket = ["SPY", "7203.T", "VOD.L", "NPN.JO", "BTC-USD", "^N225", "JPY=X", "FRED:DGS10"]
    frame, quotes = pd.DataFrame(market), _quotes(*basket)
    rates = frame[currency.fx_tickers(quotes, base)]
    out = currency.convert(frame[basket], quotes, base, rates)
    expected = _by_hand(market, base)
    for ticker in basket:
        got = out[ticker].dropna()
        pd.testing.assert_series_equal(got, expected[ticker], check_names=False, check_freq=False)
    assert out["BTC-USD"].dropna().index.equals(ALL_DAYS)  # weekends keep Friday's rate


def test_what_is_already_in_the_base_is_untouched(market):
    frame = pd.DataFrame(market)[["SPY", "BTC-USD"]]
    out = currency.convert(frame, _quotes("SPY", "BTC-USD"), "USD", pd.DataFrame())
    pd.testing.assert_frame_equal(out, frame)


def test_without_rates_an_asset_is_missing_not_native(market):
    frame, quotes = pd.DataFrame(market)[["SPY", "7203.T"]], _quotes("SPY", "7203.T")
    assert list(currency.convert(frame, quotes, "USD", pd.DataFrame())) == ["SPY"]
    assert list(currency.convert(frame, quotes, "EUR", pd.DataFrame())) == []


def test_an_old_rate_is_not_carried_for_long(market):
    rates = pd.DataFrame({"JPYUSD=X": market["JPYUSD=X"][:"2022-03-31"]})
    frame = pd.DataFrame({"7203.T": market["7203.T"]})
    out = currency.convert(frame, _quotes("7203.T"), "USD", rates)["7203.T"].dropna()
    assert out.index[-1] == pd.Timestamp("2022-04-07", tz="UTC")


def test_isolated_bad_rates_are_dropped_but_steps_are_kept():
    days = pd.bdate_range("2024-11-01", periods=20, tz="UTC")
    flat = pd.Series(0.055, index=days)
    spike = flat.copy()
    spike.iloc[10] = 0.0673  # ZARUSD=X on 2024-11-15: +20%, and back the next day
    assert currency.clean_rates(spike).index.equals(days.delete(10))
    step = flat.copy()
    step.iloc[10:] = 0.040  # a devaluation
    pd.testing.assert_series_equal(currency.clean_rates(step), step, check_freq=False)
    newest = flat.copy()
    newest.iloc[-1] = 0.040  # nothing after it to judge by
    pd.testing.assert_series_equal(currency.clean_rates(newest), newest, check_freq=False)


@pytest.mark.parametrize("values, dropped", [
    ([0.0695, 0.0675, 0.06385, 0.06021, 0.07421, 0.08149], []),  # TRYUSD=X, December 2021
    ([0.1884, 0.1801, 0.1467, 0.1438, 0.1569, 0.1679], []),  # and August 2018
    ([0.09643, 0.09277, 0.1293, 0.08503, 0.08713], [2]),  # NOKUSD=X, 2020-03-20
    ([0.05238, 0.05267, 0.06061, 0.05331, 0.06481, 0.05339, 0.05407], [2, 4]),  # ZARUSD=X
    ([0.47183, 0.45897, 0.41667, 0.46544, 0.44474, 0.47032], []),  # BRLUSD=X, 2008-10-07: -9.7%
    ([0.11607, 0.11723, 0.13072, 0.11698, 0.11691], [2]),  # NOKUSD=X, 2021-01-01: +10.9%
    ([1.2774, 1.2717, 1.4918, 1.2926, 1.3014], [2]),  # EURUSD=X, 2008-12-08: 10.2% of it is left
])
def test_real_moves_of_exchange_rates_are_kept(values, dropped):
    rates = pd.Series(values, index=pd.bdate_range("2024-01-01", periods=len(values), tz="UTC"))
    assert currency.clean_rates(rates).index.equals(rates.index.delete(dropped))


@pytest.mark.parametrize("values, dropped", [
    ([0.055, 0.055, 0.0594, 0.05505, 0.055], [2]),  # +7.7% and fully taken back
    ([0.055, 0.055, 0.0594, 0.0558, 0.0558], []),  # 81% taken back: may be a real move
])
def test_small_bad_rate_is_dropped_only_if_nearly_all_of_it_is_reversed(values, dropped):
    rates = pd.Series(values, index=pd.bdate_range("2024-01-01", periods=len(values), tz="UTC"))
    assert currency.clean_rates(rates).index.equals(rates.index.delete(dropped))


AUD_2008 = [0.7214, 0.7115, 0.67, 0.683, 0.6438, 0.7044, 0.7015, 0.6568, 0.6849]


@pytest.mark.parametrize("values, dropped", [
    # IDRUSD=X, 2013-11-26 to 12-12: two bad runs around two good days.
    ([8.5e-5, 8.511e-5, 8.418e-5, 10.4e-5, 10.4e-5, 10.4e-5, 8.414e-5, 8.353e-5, 10.4e-5,
      10.41e-5, 8.465e-5, 8.45e-5], [3, 4, 5, 8, 9]),
    (AUD_2008, []),  # AUDUSD=X, October 2008: the Federal Reserve's rates moved the same way
    ([0.0815, 0.08145, 0.07423, 0.0768, 0.08228, 0.08058], []),  # and MXNUSD=X
    ([1.0, 1.0, 1.2, 1.2, 1.2, 1.2, 1.0, 1.0], []),  # four days are not a glitch
    ([1.0, 1.0, 1.2, 1.2], []),  # nothing after them to judge by
])
def test_short_runs_of_bad_rates_are_dropped(values, dropped):
    rates = pd.Series(values, index=pd.bdate_range("2024-01-01", periods=len(values), tz="UTC"))
    assert currency.clean_rates(rates).index.equals(rates.index.delete(dropped))


@pytest.fixture
def yen_until_friday(monkeypatch):
    """Returns the value in dollars on Friday 2024-11-15, given the rates from that day on."""
    days = pd.bdate_range("2024-11-01", "2024-12-31", tz="UTC")

    def value(*from_friday, end=date(2024, 11, 15)):
        rates = pd.Series(0.0067, index=days)
        rates.iloc[10:10 + len(from_friday)] = from_friday
        frame = pd.DataFrame({"7203.T": 3000.0, "JPYUSD=X": rates})

        async def load(tickers, start, end):
            inside = [start <= day <= end for day in frame.index.date]
            return frame.loc[inside, tickers], {}

        async def quotes(tickers):
            return _quotes(*tickers)

        monkeypatch.setattr(correlation, "_load_prices", load)
        monkeypatch.setattr(correlation, "load_quotes", quotes)
        prices, _ = asyncio.run(
            correlation._shared_prices(["7203.T"], date(2024, 11, 1), end, "USD"))
        assert prices.index[-1].date() <= end
        return prices["7203.T"][pd.Timestamp("2024-11-15", tz="UTC")]

    return value


@pytest.mark.parametrize("bad_days", [1, 2, 3])
def test_a_bad_rate_on_the_last_day_is_judged_by_the_days_after_it(yen_until_friday, bad_days):
    assert yen_until_friday(*[0.0081] * bad_days) == pytest.approx(3000 * 0.0067)


def test_rates_after_the_range_never_become_its_values(yen_until_friday):
    assert yen_until_friday(0.0067, 0.0070, 0.0071) == pytest.approx(3000 * 0.0067)
    # A real step on the last day is kept.
    assert yen_until_friday(*[0.0081] * 30) == pytest.approx(3000 * 0.0081)
    assert yen_until_friday(0.0067, end=date.max) == pytest.approx(3000 * 0.0067)


# --- endpoints --------------------------------------------------------------


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr("routers.correlations.cache_get", lambda key: None)
    monkeypatch.setattr("routers.correlations.cache_set", lambda *a, **k: None)
    return TestClient(app)


def _calls(basket, a, b, benchmark):
    many = {"tickers": ",".join(basket), **WINDOW}
    calls = [(f"/correlations/{p}", many) for p in ("matrix", "leadlag", "diversification")]
    calls += [("/correlations/stress", {**many, "benchmark": benchmark}),
              ("/assets/stats", many), ("/assets/series", many),
              ("/portfolio", {**many, "weights": ",".join("1" * len(basket)),
                              "benchmark": benchmark}),
              ("/portfolio/preset", {**many, "method": "min_variance"})]
    return calls + [(f"/pairs/{p}", {"a": a, "b": b, **WINDOW})
                    for p in ("chart", "ccf", "rolling", "cointegration", "scatter")]


@pytest.mark.parametrize("base", ["USD", "GBP"])
def test_every_endpoint_equals_the_same_one_on_prices_converted_by_hand(
    market, base, client, use_prices
):
    calls = _calls(["SPY", "7203.T", "VOD.L", "NPN.JO", "FRED:DGS10"], "7203.T", "VOD.L", "BTC-USD")

    def answers(**extra):
        out = []
        for path, params in calls:
            response = client.get(path, params={**params, **extra})
            assert response.status_code == 200, path
            body = response.json()
            if path == "/assets/stats":
                for row in body:
                    row.pop("currency")
            else:
                body.pop("data_version", None)  # a hash of every bit; the order of steps differs
            out.append(body)
        return out

    use_prices(market, currencies=QUOTED)
    converted, native = answers(base=base), answers()
    use_prices(_by_hand(market, base), currencies=QUOTED)
    assert converted == answers()
    assert all(c != n for c, n in zip(converted, native))


def test_nothing_changes_for_assets_already_in_the_base(market, client, use_prices):
    use_prices(market, currencies=QUOTED)
    for path, params in _calls(["SPY", "FRED:DGS10"], "SPY", "BTC-USD", "BTC-USD"):
        plain, based = (client.get(path, params={**params, **extra}) for extra in ({}, {"base": "USD"}))
        assert plain.status_code == 200 and plain.content == based.content, path


def test_pence_and_cents_show_in_the_level_not_only_in_returns(market, client, use_prices):
    use_prices(market, currencies=QUOTED)
    params = {"tickers": "VOD.L,NPN.JO,^N225,FRED:DGS10", **WINDOW}
    raw = {r["ticker"]: r for r in client.get("/assets/stats", params=params).json()}
    gbp = {r["ticker"]: r for r in client.get("/assets/stats", params={**params, "base": "GBP"}).json()}
    assert [raw[t]["currency"] for t in raw] == ["GBp", "ZAc", None, None]
    assert [gbp[t]["currency"] for t in raw] == ["GBP", "GBP", None, None]
    assert gbp["VOD.L"]["last"] == pytest.approx(raw["VOD.L"]["last"] / 100, rel=1e-7)
    assert gbp["VOD.L"]["change"] == pytest.approx(raw["VOD.L"]["change"] / 100, rel=1e-6)
    assert gbp["VOD.L"]["total_return"] == raw["VOD.L"]["total_return"]
    zar, pound = market["ZARUSD=X"][DAYS[-1]], market["GBPUSD=X"][DAYS[-1]]
    assert gbp["NPN.JO"]["last"] == pytest.approx(raw["NPN.JO"]["last"] / 100 * zar / pound, rel=1e-6)
    assert gbp["^N225"] == raw["^N225"]


@pytest.mark.parametrize("base", ["usd", "US", "GBX", "ILA", "USD=X"])
def test_a_base_must_be_a_major_currency(client, base):
    params = {"tickers": "SPY,GLD", **WINDOW, "base": base}
    assert client.get("/correlations/matrix", params=params).status_code == 422


def test_currencies_endpoint(client, use_prices, market):
    use_prices(market, currencies=QUOTED)
    names = "SPY,VOD.L,^N225,CSV:x,FRED:DGS10"
    body = client.get("/assets/currencies", params={"tickers": names}).json()
    assert body["mixed"] and body["base"] is None and body["fx_tickers"] == []
    assert body["assets"] == [
        {"ticker": "SPY", "unit": "USD", "currency": "USD", "reason": None, "fx": []},
        {"ticker": "VOD.L", "unit": "GBp", "currency": "GBP", "reason": None, "fx": []},
        {"ticker": "^N225", "unit": "JPY", "currency": "JPY", "reason": "index", "fx": []},
        {"ticker": "CSV:x", "unit": None, "currency": None, "reason": "unknown", "fx": []},
        {"ticker": "FRED:DGS10", "unit": None, "currency": None, "reason": "not_a_price", "fx": []},
    ]
    body = client.get("/assets/currencies", params={"tickers": names, "base": "EUR"}).json()
    assert body["fx_tickers"] == ["EURUSD=X", "GBPUSD=X"]
    assert [a["fx"] for a in body["assets"]] == [["EURUSD=X"], ["EURUSD=X", "GBPUSD=X"], [], [], []]
    # A full basket and both benchmarks fit in one request.
    many = ",".join(f"T{i}" for i in range(27))
    assert client.get("/assets/currencies", params={"tickers": many}).status_code == 200


# --- cache keys -------------------------------------------------------------


def test_cache_keys_cover_the_base_and_the_versions_of_its_rates(market, use_prices, monkeypatch):
    use_prices(market, currencies=QUOTED)
    versions, keys = {}, []
    monkeypatch.setattr("routers.correlations.get_ticker_versions", lambda ts: versions)
    monkeypatch.setattr("routers.correlations.cache_get", lambda key: keys.append(key))
    stored = []
    monkeypatch.setattr("routers.correlations.cache_set", lambda key, *a, **k: stored.append(key))
    client = TestClient(app)
    many = {"tickers": "SPY,7203.T", **WINDOW}
    for path, params in [("/correlations/matrix", many), ("/correlations/leadlag", many),
                         ("/correlations/diversification", many), ("/correlations/stress", many),
                         ("/portfolio", {**many, "weights": "1,1"}),
                         ("/portfolio/preset", {**many, "method": "min_variance"})]:
        def key(**extra):
            assert client.get(path, params={**params, **extra}).status_code == 200
            return keys[-1]

        versions.clear()
        plain, usd, gbp = key(), key(base="USD"), key(base="GBP")
        versions["JPYUSD=X"] = 1
        assert len({plain, usd, gbp, key(base="USD")}) == 4, path
        assert key() == plain
        stored.clear()
        key(base="CHF")  # no rates for it: 7203.T and SPY are missing, perhaps still loading
        assert stored == [], path


# --- ingestion --------------------------------------------------------------


def _yahoo(monkeypatch, meta, seen=None):
    index = pd.DatetimeIndex(["2024-01-02"], tz="Asia/Tokyo")

    class Ticker:
        def __init__(self, _):
            self.history_metadata = meta

        def history(self, start, end, auto_adjust):
            if seen is not None:
                seen.append((start, end - timedelta(days=1)))  # Yahoo's end is exclusive
            return pd.DataFrame({"Close": [3000.0], "Volume": [1]}, index=index)

    monkeypatch.setattr(data_fetch.yf, "Ticker", Ticker)


@pytest.mark.parametrize("meta, expected", [
    ({"currency": "GBp", "instrumentType": "EQUITY"}, ("GBp", "EQUITY")),
    ({"currency": None, "instrumentType": "INDEX"}, (None, "INDEX")),
    (None, (None, None)),
])
def test_fetch_prices_reports_the_currency(monkeypatch, meta, expected):
    _yahoo(monkeypatch, meta)
    df = data_fetch.fetch_prices("X", date(2024, 1, 1), date(2024, 1, 5))
    assert df.attrs["quote"] == expected


JPY_EQUITY = {"currency": "JPY", "instrumentType": "EQUITY"}


def _worker(monkeypatch, ticker, store, meta=JPY_EQUITY, end="2024-01-05"):
    events, seen = [], []
    _yahoo(monkeypatch, meta, seen)
    monkeypatch.setattr(tasks, "_store_asset_quote", store(events))
    monkeypatch.setattr(tasks, "_upsert_rows", lambda rows: events.append("upsert"))
    monkeypatch.setattr(tasks, "bump_ticker_version", lambda t: events.append("bump"))
    monkeypatch.setattr(tasks, "_record_fetch_log", lambda t, s, e: events.append(("log", s, e)))
    assert tasks.ingest_ticker.run(ticker, "2024-01-01", end)["status"] == "ok"
    return events, seen


def test_the_worker_stores_the_currency_before_the_version_changes(monkeypatch):
    events, seen = _worker(monkeypatch, "7203.T", lambda ev: lambda *a: ev.append(a))
    log = ("log", date(2024, 1, 1), date(2024, 1, 5))
    assert events == [("7203.T", "JPY", "EQUITY"), "upsert", "bump", log]
    assert seen == [(date(2024, 1, 1), date(2024, 1, 5))]


@pytest.mark.parametrize("meta, stored", [
    (None, []),  # so that the next load asks again
    ({"currency": None, "instrumentType": "INDEX"}, [("X", None, "INDEX")]),
])
def test_an_answer_without_any_metadata_is_not_stored(monkeypatch, meta, stored):
    events, _ = _worker(monkeypatch, "X", lambda ev: lambda *a: ev.append(a), meta)
    assert events[:-1] == [*stored, "upsert", "bump"]


def test_a_currency_that_is_not_stored_does_not_lose_the_prices(monkeypatch, caplog):
    def store(events):
        def fail(*_):
            raise RuntimeError("postgresql://user:secret@db")
        return fail

    events, _ = _worker(monkeypatch, "7203.T", store)
    assert events[:2] == ["upsert", "bump"] and "secret" not in caplog.text


def test_exchange_rates_are_fetched_around_the_range(monkeypatch):
    """It may start at a weekend, whose rate is Friday's, or end with a bad quote."""
    events, seen = _worker(monkeypatch, "JPYUSD=X", lambda ev: lambda *a: None)
    assert seen == [(date(2023, 12, 22), date(2024, 1, 12))]
    assert events[-1] == ("log", date(2024, 1, 1), date(2024, 1, 5))
    today = datetime.now(timezone.utc).date()
    _, seen = _worker(monkeypatch, "JPYUSD=X", lambda ev: lambda *a: None, end=today.isoformat())
    assert seen[0][1] == today


def test_a_database_from_before_currencies_fetches_each_ticker_once_more():
    now = datetime(2025, 6, 15, 12, tzinfo=timezone.utc)
    then = now - timedelta(minutes=61)
    entries = {t: FetchLogEntry(t, date(2020, 1, 1), now.date(), then, now) for t in ("SPY", "GLD")}
    args = (["SPY", "GLD"], date(2024, 1, 1), now.date(), entries)
    assert plan_load(*args, now=now) == ([], ["SPY", "GLD"])
    to_fetch, fresh = plan_load(*args, now=now, incomplete={"SPY"})
    assert to_fetch == [("SPY", date(2020, 1, 1), now.date())] and fresh == ["GLD"]


def test_a_missing_currency_is_not_asked_for_again_within_an_hour():
    now = datetime(2025, 6, 15, 12, tzinfo=timezone.utc)
    then = now - timedelta(minutes=59)
    entries = {"X": FetchLogEntry("X", date(2020, 1, 1), now.date(), then, now)}
    args = (["X"], date(2024, 1, 1), now.date(), entries)
    assert plan_load(*args, now=now, incomplete={"X"}) == ([], ["X"])
    assert plan_load(*args, now=now, incomplete={"X"}, force=True)[1] == []
    earlier = (["X"], date(2019, 1, 1), now.date(), entries)  # not covered by the last fetch
    assert plan_load(*earlier, now=now, incomplete={"X"})[1] == []


def test_load_asks_which_currencies_are_missing(monkeypatch):
    now = datetime.now(timezone.utc)
    asked, queued = [], []
    monkeypatch.setattr("services.fetch_log.QUOTE_RETRY", timedelta(0))  # the log is from now

    async def touch(tickers):
        return {t: FetchLogEntry(t, date(2020, 1, 1), now.date(), now, now) for t in tickers}

    async def without(tickers):
        asked.append(tickers)
        return {"SPY"}

    monkeypatch.setattr(assets_router, "touch_and_get_fetch_logs", touch)
    monkeypatch.setattr(assets_router, "tickers_without_quote", without)
    monkeypatch.setattr(tasks, "ingest_ticker", SimpleNamespace(
        apply_async=lambda args, task_id: queued.append(args[0]) or SimpleNamespace(id=task_id)))
    body = {"tickers": ["SPY", "GLD", "FRED:DGS10"], "start": "2024-01-01", "end": now.date().isoformat()}
    response = TestClient(app).post("/assets/load", json=body).json()
    assert asked == [["SPY", "GLD"]] and queued == ["SPY"]
    assert response["fresh"] == ["GLD", "FRED:DGS10"]

    async def broken(tickers):
        raise RuntimeError("no table")

    monkeypatch.setattr(assets_router, "tickers_without_quote", broken)
    assert TestClient(app).post("/assets/load", json=body).json()["jobs"] == []


def test_overlapping_requests_with_another_base_do_not_share_prices(market, use_prices):
    use_prices(market, currencies=QUOTED)

    async def main():
        return await asyncio.gather(*(
            correlation._shared_prices(["7203.T"], date(2022, 1, 1), date(2023, 12, 31), base)
            for base in (None, "USD", "GBP")))

    lasts = [prices["7203.T"].dropna().iloc[-1] for prices, _ in asyncio.run(main())]
    assert len(set(lasts)) == 3
    assert np.isfinite(lasts).all() and stats.kind_of("7203.T") == "price"
