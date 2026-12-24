"""FRED series are classified from their units and frequency, which are stored with the data."""
import asyncio
import logging
from contextlib import asynccontextmanager
from datetime import date, datetime, timezone

import httpx
import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

import services.correlation as correlation
import services.data_fetch as data_fetch
import workers.tasks as tasks
from conftest import walk
from main import app
from services import stats

SECRET = "secret_fred_metadata_key"
DAYS = pd.bdate_range("2022-01-03", periods=400, tz="UTC")


# Units and frequencies as FRED returned them in December 2026.
@pytest.mark.parametrize(
    "units, frequency, expected",
    [
        ("Percent", "Monthly", "rate"),  # UNRATE
        ("Percent", "Daily, Close", "rate"),  # BAMLH0A0HYM2
        ("Percentage Points", "Monthly", "rate"),
        ("Percent of GDP", "Quarterly", "rate"),
        ("Percent Change from Preceding Period", "Quarterly", "rate"),
        ("Growth rate previous period", "Monthly", "rate"),
        ("U.S. Dollars to One Euro", "Daily", "price"),  # DEXUSEU
        ("Japanese Yen to One U.S. Dollar", "Daily", "price"),
        ("Dollars per Barrel", "Daily", "price"),  # DCOILWTICO
        ("Dollars per Million BTU", "Daily", "price"),
    ("U.S. Dollars per Troy Ounce", "Daily", "price"),
    ("US Cents per Pound", "Daily", "price"),
    ("Euros per Metric Ton", "Daily", "price"),
    ("Number per 1,000 Population", "Daily", "index"),
    ("Persons per Household", "Daily", "index"),
    ("Pounds per Acre", "Daily", "index"),
    ("Thousands of Barrels per Day", "Daily", "index"),
        ("U.S. Dollars", "Daily, 7-Day", "price"),  # CBBTCUSD
        ("Billions of Dollars", "Monthly", "index"),  # M2SL
        ("Billions of US Dollars", "Daily", "index"),  # RRPONTSYD
        ("Index 1982-1984=100", "Monthly", "index"),  # CPIAUCSL
        ("Index", "Daily, Close", "index"),  # SP500
        ("Thousands of Persons", "Monthly", "index"),
        ("Dollars", "Quarterly", "index"),  # median house price
        ("Dollars per Hour", "Monthly", "index"),  # wages
        ("Dollars per Barrel", "Monthly", "index"),  # an average nobody could trade at
        ("+1 or 0", "Daily, 7-Day", "index"),
        ("Ratio", "Quarterly", "index"),
    ],
)
def test_classification_by_units_and_frequency(units, frequency, expected):
    assert stats.fred_kind(units, frequency) == expected


def test_fallback_without_metadata():
    for ticker in ("FRED:DGS10", "FRED:T10Y2Y", "FRED:BAMLH0A0HYM2"):
        assert stats.kind_of(ticker) == "rate"
    for ticker in ("FRED:DEXUSEU", "FRED:DCOILWTICO", "SPY", "CSV:x"):
        assert stats.kind_of(ticker) == "price" and stats.is_investable(ticker)
    for ticker in ("FRED:CPIAUCSL", "FRED:M2SL", "FRED:UNRATE"):
        assert stats.kind_of(ticker) == "price" and not stats.is_investable(ticker)


def test_stored_kinds_win_over_the_fallback():
    kinds = {"FRED:UNRATE": "rate", "FRED:DEXJPUS": "price", "FRED:M2SL": "index"}
    assert stats.kind_of("FRED:UNRATE", kinds) == "rate"
    assert stats.is_investable("FRED:DEXJPUS", kinds)
    # "index" is internal: the API knows only prices and rates.
    assert stats.kind_of("FRED:M2SL", kinds) == "price"
    assert not stats.is_investable("FRED:M2SL", kinds)


def test_every_endpoint_treats_a_level_like_cpi_and_a_percentage_like_a_yield(use_prices, monkeypatch):
    monkeypatch.setattr("routers.correlations.cache_get", lambda key: None)
    monkeypatch.setattr("routers.correlations.cache_set", lambda *a, **k: None)
    level = walk(DAYS, 5)
    twins = ("FRED:CPIAUCSL", "FRED:M2SL", "FRED:DGS10", "FRED:UNRATE")
    use_prices({**{t: level for t in twins}, "SPY": walk(DAYS, 1), "GLD": walk(DAYS, 2)},
               {"FRED:M2SL": "index", "FRED:UNRATE": "rate"})
    client = TestClient(app)

    def answers(ticker):
        window = {"start": "2022-01-01", "end": "2023-12-31"}
        basket = {"tickers": f"SPY,{ticker},GLD", **window}
        calls = [(f"/correlations/{p}", basket)
                 for p in ("matrix", "leadlag", "diversification", "stress")]
        calls += [("/correlations/stress", {**basket, "benchmark": ticker}),
                  ("/assets/stats", basket), ("/assets/series", basket),
                  ("/portfolio", {**basket, "weights": "1,1,1"}),
                  ("/portfolio", {**basket, "weights": "1,0,1", "benchmark": ticker}),
                  ("/portfolio/preset", {**basket, "method": "min_variance"})]
        calls += [(f"/pairs/{p}", {"a": ticker, "b": "SPY", **window})
                  for p in ("chart", "ccf", "rolling", "cointegration", "scatter")]
        out = []
        for path, params in calls:
            response = client.get(path, params=params)
            assert response.status_code == 200, path
            body = response.json()
            if isinstance(body, dict):
                body.pop("data_version", None)  # it includes the ticker's name
            out.append((path, str(body).replace(ticker, "X")))
        return out

    cpi, m2, dgs10, unrate = map(answers, twins)
    assert m2 == cpi
    assert unrate == dgs10
    assert m2 != unrate


# --- data_version -----------------------------------------------------------


def _versions(frame, kinds, weights):
    tickers = list(frame)
    preset = stats.preset_weights(frame, tickers, "min_variance", kinds)
    portfolio = stats.portfolio(frame, tickers, [weights.get(t, 0) for t in tickers], kinds)
    assert preset["data_version"] == portfolio["data_version"]
    return preset["data_version"]


@pytest.mark.parametrize("ticker, kinds", [
    ("FRED:DGS10", {}), ("CSV:x", {"CSV:x": "rate"}),
    ("FRED:CPIAUCSL", {}), ("FRED:M2SL", {"FRED:M2SL": "index"}),
])
def test_values_of_a_series_nobody_can_hold_do_not_change_data_version(ticker, kinds):
    frame = pd.DataFrame({"SPY": walk(DAYS, 1), "GLD": walk(DAYS, 2), ticker: walk(DAYS, 3)})
    weights = {"SPY": 1, "GLD": 1}
    before = _versions(frame, kinds, weights)
    assert _versions(frame.assign(**{ticker: frame[ticker] * 1.1}), kinds, weights) == before
    assert _versions(frame.drop(columns=ticker), kinds, weights) != before  # another basket


def test_data_version_tells_the_three_kinds_apart():
    frame = pd.DataFrame({"SPY": walk(DAYS, 1), "FRED:X": walk(DAYS, 3)})
    versions = {_versions(frame, {"FRED:X": k}, {"SPY": 1}) for k in ("price", "rate", "index")}
    assert len(versions) == 3


def test_an_asset_with_no_minimum_variance_weight_still_counts_in_data_version():
    """Its prices are why the weight is zero, so new ones can change the fit."""
    calm = walk(DAYS, 1, vol=0.002)
    noise = walk(DAYS, 2, vol=0.02) / 100
    wild = calm * noise  # moves with `calm`, plus its own large moves
    wild = wild * (calm / calm.iloc[0])
    frame = pd.DataFrame({"CALM": calm, "WILD": wild})
    weights = stats.preset_weights(frame, list(frame), "min_variance")["weights"]
    assert weights["WILD"] == 0 and weights["CALM"] == 1
    before = _versions(frame, None, weights)
    changed = frame.copy()
    changed.iloc[-1, 1] *= 1.05
    assert _versions(changed, None, weights) != before


# --- metadata request -------------------------------------------------------


def _fred(monkeypatch, handler):
    monkeypatch.setenv("FRED_API_KEY", SECRET)
    real = httpx.AsyncClient
    monkeypatch.setattr(
        data_fetch.httpx, "AsyncClient",
        lambda **kwargs: real(**kwargs, transport=httpx.MockTransport(handler)),
    )
    return lambda: asyncio.run(data_fetch.fetch_fred_metadata("FRED:M2SL"))


def test_metadata_request(monkeypatch, caplog):
    seen = []

    def handler(request):
        seen.append(request.url)
        return httpx.Response(200, json={"seriess": [
            {"id": "M2SL", "units": "Billions of Dollars", "frequency": "Monthly", "title": "M2"}]})

    fetch = _fred(monkeypatch, handler)
    with caplog.at_level(logging.DEBUG, logger="services"):
        assert fetch() == ("Billions of Dollars", "Monthly")
    assert seen[0].path == "/fred/series" and seen[0].params["series_id"] == "M2SL"
    assert SECRET not in caplog.text


def _refuse(request):
    raise httpx.ConnectError(f"cannot reach {request.url}")


@pytest.mark.parametrize("handler", [
    _refuse,
    lambda r: httpx.Response(500),
    lambda r: httpx.Response(400, json={"error_message": f"bad {r.url}"}),
    lambda r: httpx.Response(200, text="<html>"),
    lambda r: httpx.Response(200, json={"seriess": []}),
    lambda r: httpx.Response(200, json=[]),
    lambda r: httpx.Response(200, json={"seriess": [{"units": None, "frequency": "Daily"}]}),
])
def test_missing_metadata_is_not_an_error_and_never_logs_the_key(monkeypatch, caplog, handler):
    fetch = _fred(monkeypatch, handler)
    with caplog.at_level(logging.INFO):
        assert fetch() is None
    assert "FRED:M2SL" in caplog.text
    assert SECRET not in caplog.text and "api_key" not in caplog.text


# --- worker and storage -----------------------------------------------------


def _run_worker(monkeypatch, answers, *, known=False, store_error=None, lookup_error=None):
    """Run ingest_fred; `answers` are what successive metadata requests return."""
    events, answers = [], list(answers)

    async def observations(*_):
        return pd.DataFrame({"ticker": ["FRED:UNRATE"], "ts": [pd.Timestamp("2024-01-01")],
                             "close": [3.7], "volume": [0]})

    async def fetch_metadata(_):
        events.append("request")
        return answers.pop(0)

    def store(ticker, units, frequency):
        if store_error:
            raise store_error
        events.append((ticker, units, frequency))

    def lookup(ticker):
        if lookup_error:
            raise lookup_error
        return known

    monkeypatch.setattr(data_fetch, "fetch_fred_series", observations)
    monkeypatch.setattr(data_fetch, "fetch_fred_metadata", fetch_metadata)
    monkeypatch.setattr(tasks, "_store_fred_metadata", store)
    monkeypatch.setattr(tasks, "_has_fred_metadata", lookup)
    monkeypatch.setattr(tasks, "_upsert_rows", lambda rows: events.append("upsert"))
    monkeypatch.setattr(tasks, "bump_ticker_version", lambda t: events.append("bump"))
    monkeypatch.setattr(tasks, "_record_fetch_log", lambda *a: events.append("log"))
    assert tasks.ingest_fred.run("FRED:UNRATE", "2024-01-01", "2024-01-31")["status"] == "ok"
    return events


META = ("Percent", "Monthly")
STORED = ("FRED:UNRATE", *META)


def test_worker_stores_metadata_before_the_version_changes(monkeypatch):
    assert _run_worker(monkeypatch, [META]) == ["request", STORED, "upsert", "bump", "log"]


def test_worker_retries_the_metadata_request_once(monkeypatch):
    events = _run_worker(monkeypatch, [None, META])
    assert events == ["request", "request", STORED, "upsert", "bump", "log"]


def test_an_unclassified_series_is_not_logged_so_the_next_load_retries(monkeypatch):
    events = _run_worker(monkeypatch, [None, None])
    assert events == ["request", "request", "upsert", "bump"]


def test_stored_metadata_keeps_the_fetch_logged_when_the_request_fails(monkeypatch):
    events = _run_worker(monkeypatch, [None, None], known=True)
    assert events == ["request", "request", "upsert", "bump", "log"]


@pytest.mark.parametrize("known", [False, True])
def test_a_failed_metadata_write_does_not_block_prices(monkeypatch, caplog, known):
    error = RuntimeError(f"https://x.test/?api_key={SECRET}")
    with caplog.at_level(logging.INFO):
        events = _run_worker(monkeypatch, [META], known=known, store_error=error)
    assert events == ["request", "upsert", "bump", *(["log"] if known else [])]
    assert "RuntimeError" in caplog.text
    assert SECRET not in caplog.text and "api_key" not in caplog.text


def test_an_unreachable_metadata_table_does_not_block_prices(monkeypatch, caplog):
    """As when fred_series is missing: the write and the lookup both fail."""
    error = RuntimeError(f"https://x.test/?api_key={SECRET}")
    with caplog.at_level(logging.INFO):
        events = _run_worker(monkeypatch, [META], store_error=error, lookup_error=error)
    assert events == ["request", "upsert", "bump"]  # not logged, so the next load retries
    assert "not looked up (RuntimeError)" in caplog.text
    assert SECRET not in caplog.text and "api_key" not in caplog.text


@pytest.mark.parametrize("task, fetch", [
    (tasks.ingest_ticker, "fetch_prices"), (tasks.ingest_fred, "fetch_fred_series")])
def test_new_prices_are_served_even_if_the_fetch_log_fails(monkeypatch, task, fetch):
    frame = pd.DataFrame({"ticker": ["X"], "ts": [pd.Timestamp("2024-01-01")],
                          "close": [1.0], "volume": [0]})

    async def later(*_):
        return frame

    async def no_metadata(_):
        return None

    def fail(*_):
        raise RuntimeError("db down")

    def retry(self, exc=None, countdown=None):
        raise RuntimeError("retried")

    bumped = []
    monkeypatch.setattr(data_fetch, fetch, later if fetch == "fetch_fred_series" else lambda *_: frame)
    monkeypatch.setattr(data_fetch, "fetch_fred_metadata", no_metadata)
    monkeypatch.setattr(tasks, "_has_fred_metadata", lambda ticker: True)
    monkeypatch.setattr(tasks, "_upsert_rows", lambda rows: None)
    monkeypatch.setattr(tasks, "_record_fetch_log", fail)
    monkeypatch.setattr(tasks, "bump_ticker_version", bumped.append)
    monkeypatch.setattr(task, "retry", retry.__get__(task))
    with pytest.raises(RuntimeError, match="retried"):
        task.run("X", "2024-01-01", "2024-01-31")
    assert bumped == ["X"]


def test_load_prices_classifies_stored_metadata(monkeypatch):
    queries, isolation = [], []

    class Result:
        def __init__(self, rows):
            self.rows = rows

        def fetchall(self):
            return self.rows

    class Session:
        async def connection(self, execution_options):
            isolation.append(execution_options["isolation_level"])

        async def execute(self, statement, params):
            sql = str(statement)
            queries.append((sql, params))
            if "FROM fred_series" in sql:
                return Result([("FRED:UNRATE", "Percent", "Monthly"),
                               ("FRED:M2SL", "Billions of Dollars", "Monthly")])
            if "close <= 0" in sql:
                return Result([])
            return Result([("FRED:M2SL", datetime(2024, 1, 1, tzinfo=timezone.utc), 1.0)])

    @asynccontextmanager
    async def session():
        yield Session()

    monkeypatch.setattr(correlation, "AsyncSessionLocal", session)
    tickers = ["SPY", "FRED:UNRATE", "FRED:M2SL", "FRED:NEW"]
    prices, kinds = asyncio.run(correlation._load_prices(tickers, date(2024, 1, 1), date(2024, 2, 1)))
    assert kinds == {"FRED:UNRATE": "rate", "FRED:M2SL": "index"}
    assert list(prices) == ["FRED:M2SL"]
    assert isolation == ["REPEATABLE READ"]
    assert queries[0][1] == {"tickers": tickers[1:]}


# --- levels that reach zero or below ----------------------------------------


@pytest.mark.parametrize("kinds", [{"FRED:STLFSI4": "index"}, {}])  # stored, and not yet
def test_a_level_that_reaches_zero_is_measured_by_differences(use_prices, monkeypatch, kinds):
    monkeypatch.setattr("routers.correlations.cache_get", lambda key: None)
    monkeypatch.setattr("routers.correlations.cache_set", lambda *a, **k: None)
    stress = walk(DAYS, 5) - 100  # around zero, both signs
    assert (stress > 0).any() and (stress < 0).any()
    other = walk(DAYS, 1)
    use_prices({"FRED:STLFSI4": stress, "SPY": other}, kinds)
    client = TestClient(app)
    window = {"start": "2022-01-01", "end": "2023-12-31"}

    def get(path, **params):
        response = client.get(path, params={**window, **params})
        assert response.status_code == 200, path
        return response.json()

    matrix = get("/correlations/matrix", tickers="FRED:STLFSI4,SPY", window=365)
    expected = np.corrcoef(stress.diff().iloc[-365:], np.log(other).diff().iloc[-365:])[0, 1]
    assert matrix["matrix"]["FRED:STLFSI4"]["SPY"] == pytest.approx(expected, abs=1e-4)
    row = get("/assets/stats", tickers="FRED:STLFSI4")[0]
    assert row["kind"] == "rate" and not row["investable"] and row["ann_vol"] > 0
    scatter = get("/pairs/scatter", a="FRED:STLFSI4", b="SPY")
    assert scatter["n"] == len(DAYS) - 1 and scatter["y_label"] == "FRED:STLFSI4 change"


def test_only_levels_that_are_not_prices_change_their_measure():
    frame = pd.DataFrame({
        "FRED:DCOILWTICO": [20.0, -37.0], "CSV:x": [1.0, 0.0], "SPY": [1.0, -1.0],
        "FRED:BOPGSTB": [-60.0, -70.0], "FRED:ZERO": [1.0, 0.0],
        "FRED:CPIAUCSL": [300.0, np.nan], "FRED:DGS10": [-0.1, 0.2],
    })
    kinds = stats.measured_kinds(frame, {"CSV:x": "price"})
    assert kinds == {"CSV:x": "price", "FRED:BOPGSTB": "rate", "FRED:ZERO": "rate"}


def test_a_value_at_or_below_zero_outside_the_range_still_counts(monkeypatch):
    """The kind belongs to the series, so it cannot change with the date picker."""
    queries = []

    class Result:
        def __init__(self, rows):
            self.rows = rows

        def fetchall(self):
            return self.rows

    class Session:
        async def connection(self, execution_options):
            pass

        async def execute(self, statement, params):
            sql = str(statement)
            queries.append((sql, params))
            if "FROM fred_series" in sql:
                return Result([("FRED:DGS10", "Percent", "Daily"),
                               ("FRED:DCOILWTICO", "Dollars per Barrel", "Daily")])
            if "close <= 0" in sql:  # ever, whatever the range
                return Result([(t,) for t in params["tickers"]])
            return Result([("FRED:STLFSI4", datetime(2024, 1, 5, tzinfo=timezone.utc), 0.5)])

    @asynccontextmanager
    async def session():
        yield Session()

    monkeypatch.setattr(correlation, "AsyncSessionLocal", session)
    tickers = ["SPY", "FRED:STLFSI4", "FRED:DGS10", "FRED:DCOILWTICO"]
    _, kinds = asyncio.run(correlation._load_prices(tickers, date(2024, 1, 1), date(2024, 2, 1)))
    assert kinds == {"FRED:STLFSI4": "rate", "FRED:DGS10": "rate", "FRED:DCOILWTICO": "price"}
    (sql, params), = [q for q in queries if "close <= 0" in q[0]]
    assert ":start" not in sql and params == {"tickers": tickers[1:]}
