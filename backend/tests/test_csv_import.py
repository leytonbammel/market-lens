"""CSV import: untrusted input, so most of these are rejections."""
import asyncio
import json
from datetime import date, timedelta

import numpy as np
import pandas as pd
import pytest
from fastapi import HTTPException, Request
from fastapi.testclient import TestClient

import routers.assets as assets_router
import routers.uploads as uploads_router
import workers.tasks as tasks
from conftest import walk
from main import app
from routers.params import is_valid_ticker
from services import stats
from services.csv_import import MAX_ERRORS, MAX_ROWS, CsvImportError, is_csv_ticker, parse_csv

HEADER = {"X-Requested-With": "marketlens"}
GOOD = b"date,value\n2024-01-02,10\n2024-01-03,11.5\n"


def errors(data: bytes) -> CsvImportError:
    with pytest.raises(CsvImportError) as caught:
        parse_csv(data)
    return caught.value


# --- parsing ---


def test_parses_sorts_and_summarises():
    out = parse_csv(b"\xef\xbb\xbfDate, Value\r\n2024-01-03,-1.5e1\r\n\r\n 2024-01-02 ,+10.\r\n")
    assert out.rows == [(date(2024, 1, 2), 10.0), (date(2024, 1, 3), -15.0)]
    assert any("zero or below" in w for w in out.price_warnings)
    assert not any("zero or below" in w for w in out.warnings)  # fine for a rate
    assert parse_csv(b'"date","value"\n"2024-01-02","1"\n2024-01-03,.5').rows[1][1] == 0.5


def test_suggests_a_rate_only_when_a_value_is_not_positive():
    def kind(*values):
        rows = "".join(f"2024-01-{i + 1:02},{v}\n" for i, v in enumerate(values))
        return parse_csv(f"date,value\n{rows}".encode()).suggested_kind

    assert kind(4.2, 4.3) == "price"
    assert kind(4.2, 0) == kind(-0.1, 4) == kind(*[1] * 9, -1, *[1] * 9) == "rate"


def test_warns_about_extreme_steps():
    def warnings(*values):
        rows = "".join(f"2024-01-{i + 1:02},{v}\n" for i, v in enumerate(values))
        return " ".join(parse_csv(f"date,value\n{rows}".encode()).price_warnings)

    assert "10 times" not in warnings(1, 10, 1, -500, 3)
    text = warnings(100, 101, 10150, 102)
    assert "2 steps" in text and "2024-01-02" in text and "2024-01-03" in text
    assert "1 step " in warnings(100, 2)


@pytest.mark.parametrize(
    "data, text",
    [
        (b"", "empty"),
        (b"\n\n", "empty"),
        (b"\xff\xfe\x00\x01", "UTF-8"),
        (b"date,value\n2024-01-02,1\x00\n", "NUL"),
        (b"2024-01-02,1\n2024-01-03,2\n", "header"),
        (b"date,close\n2024-01-02,1\n", "header"),
        (b"date,value,extra\n2024-01-02,1,2\n", "header"),
        (b"value,date\n1,2024-01-02\n", "header"),
        (b"date;value\n2024-01-02;1\n", "comma"),
        (b"date,value\n", "at least 2"),
        (b"date,value\n2024-01-02,1\n", "at least 2"),
        (b'date,value\n2024-01-02,"1"x\n2024-01-03,2\n', "CSV"),
        (b'date,value\n2024-01-02,"1\n', "CSV"),
        (b"date,value\n2024-01-02," + b"9" * 200_000 + b"\n", "CSV"),
    ],
)
def test_rejects_unreadable_files(data, text):
    assert text in str(errors(data))


@pytest.mark.parametrize(
    "cell",
    [b"nan", b"inf", b"-Infinity", b"1_000", b"0x10", b"", b"=1+1", b"abc", b"1e400", b"1e16",
     b"1e-300", b"$5", "\u0661\u0662".encode(), b'"1,000"', b"1" * 60],
)
def test_rejects_bad_values_by_row(cell):
    exc = errors(b"date,value\n2024-01-02,1\n2024-01-03," + cell + b"\n2024-01-04,2\n")
    assert [e["row"] for e in exc.errors] == [3] and exc.error_count == 1
    assert len(exc.errors[0]["message"]) < 160


@pytest.mark.parametrize(
    "cell",
    [b"20240103", b"2024-W01-3", b"03/01/2024", b"2024-02-30", b"2024-1-3", b"1899-12-31",
     b"9999-01-01", b"", b"2024-01-03T00:00", "\u0662\u0660\u0662\u0664-01-03".encode(), b"0000-01-01"],
)
def test_rejects_bad_dates_by_row(cell):
    exc = errors(b"date,value\n2024-01-02,1\n" + cell + b",2\n2024-01-04,2\n")
    assert [e["row"] for e in exc.errors] == [3]


def test_reports_duplicates_wrong_columns_and_physical_lines():
    exc = errors(b'date,value\n\n2024-01-02,1\n2024-01-02,2\n2024-01-05\n2024-01-06,"3\n"x,4\n')
    assert "CSV" in str(exc)  # a stray quote ends parsing
    exc = errors(b"date,value\n\n2024-01-02,1\n2024-01-02,2\n2024-01-05\n2024-01-06,3,4\n")
    assert [e["row"] for e in exc.errors] == [4, 5, 6]
    assert "row 3" in exc.errors[0]["message"]


def test_caps_reported_errors_and_rows():
    exc = errors(b"date,value\n" + b"x,y\n" * 500)
    assert len(exc.errors) == MAX_ERRORS and exc.error_count == 500
    start = date(1950, 1, 1)
    lines = [f"{start + timedelta(days=i)},{i + 1}" for i in range(MAX_ROWS + 1)]
    assert len(parse_csv("\n".join(["date,value", *lines[:-1]]).encode()).rows) == MAX_ROWS
    assert "10,000" in str(errors("\n".join(["date,value", *lines]).encode()))


# --- endpoints ---


kinds: dict[str, str] = {}  # what the fake storage below was last given


@pytest.fixture
def db(monkeypatch):
    kinds.clear()
    stored, bumped = {}, []

    async def replace(ticker, rows, kind):
        replaced = ticker in stored
        stored[ticker] = rows
        kinds[ticker] = kind
        return replaced

    async def delete(ticker):
        return stored.pop(ticker, None) is not None

    async def listing():
        return [{"ticker": t, "rows": len(r)} for t, r in stored.items()]

    monkeypatch.setattr(uploads_router, "replace_series", replace)
    monkeypatch.setattr(uploads_router, "delete_series", delete)
    monkeypatch.setattr(uploads_router, "list_series", listing)
    monkeypatch.setattr(uploads_router, "bump_ticker_version", bumped.append)
    return stored, bumped


client = TestClient(app)


def upload(data=GOOD, name="fund", headers=HEADER, path="/assets/upload", kind=None):
    fields = {k: v for k, v in {"name": name, "kind": kind}.items() if v is not None}
    return client.post(path, data=fields, files={"file": ("=evil.csv", data)}, headers=headers)


def test_upload_replace_list_delete(db):
    stored, bumped = db
    out = upload().json()
    assert out == {"ticker": "CSV:fund", "rows": 2, "first": "2024-01-02", "last": "2024-01-03", "kind": "price",
                   "warnings": out["warnings"], "replaced": False}
    assert upload().json()["replaced"] is True
    assert client.get("/assets/upload").json() == [{"ticker": "CSV:fund", "rows": 2}]
    assert client.delete("/assets/upload/fund", headers=HEADER).status_code == 200
    assert client.delete("/assets/upload/fund", headers=HEADER).status_code == 404
    assert stored == {} and bumped == ["CSV:fund"] * 3


def test_upload_stores_the_kind_and_warns_for_it(db):
    negative = b"date,value\n2024-01-02,-1\n2024-01-03,1\n"
    out = upload(negative, kind="rate").json()
    assert out["kind"] == kinds["CSV:fund"] == "rate"
    assert not any("price" in w for w in out["warnings"])
    out = upload(negative).json()  # price unless told otherwise, and changing only the kind counts
    assert out["kind"] == kinds["CSV:fund"] == "price" and out["replaced"] is True
    assert any("treated as a price" in w for w in out["warnings"])
    assert db[1] == ["CSV:fund"] * 2


@pytest.mark.parametrize("kind", ["", "RATE", "yield", "rate\n"])
def test_rejects_unknown_kinds(db, kind):
    assert upload(kind=kind).status_code == 422
    assert db == ({}, [])


def test_rejects_a_kind_sent_as_a_file(db):
    files = {"file": ("a.csv", GOOD), "kind": ("rate", b"rate")}
    response = client.post("/assets/upload", data={"name": "fund"}, files=files, headers=HEADER)
    assert response.status_code in (400, 422) and db == ({}, [])


def test_preview_suggests_a_kind(db):
    preview = lambda data: upload(data, name=None, path="/assets/upload/preview").json()
    assert preview(GOOD)["suggested_kind"] == "price" and preview(GOOD)["price_warnings"] == []
    out = preview(b"date,value\n2024-01-02,-1\n2024-01-03,1\n")
    assert out["suggested_kind"] == "rate" and "zero or below" in out["price_warnings"][0]
    assert not any("zero or below" in w for w in out["warnings"])


def test_preview_stores_nothing(db):
    response = upload(name=None, path="/assets/upload/preview")
    assert response.status_code == 200
    out = response.json()
    assert out["rows"] == 2 and out["head"] == [
        {"date": "2024-01-02", "value": 10.0}, {"date": "2024-01-03", "value": 11.5}]
    assert db == ({}, [])


@pytest.mark.parametrize("name", ["", "a" * 17, "a b", "a.b", "../x", "é", "a\n", "a,b", "CSV:a", None])
def test_rejects_bad_names(db, name):
    assert upload(name=name).status_code == 422
    assert db == ({}, [])


@pytest.mark.parametrize("name", ["SPY.X", "a%2Fb", "CSV:fund", "a%0A", "a" * 17])
def test_delete_rejects_bad_names(db, name):
    db[0]["CSV:fund"] = []
    assert client.delete(f"/assets/upload/{name}", headers=HEADER).status_code in (404, 422)
    assert "CSV:fund" in db[0]


def test_row_errors_are_structured(db):
    response = upload(b"date,value\n2024-01-02,x\n2024-01-03,1\n")
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["errors"][0]["row"] == 2 and detail["error_count"] == 1 and detail["message"]


def test_cross_site_forms_are_refused(db):
    """A multipart form needs no CORS preflight, so a custom header must force one."""
    assert upload(headers={}).status_code == 403
    assert client.delete("/assets/upload/fund").status_code == 403
    assert db == ({}, [])
    preflight = {"Access-Control-Request-Method": "POST",
                 "Access-Control-Request-Headers": "x-requested-with"}
    evil = client.options("/assets/upload", headers={"Origin": "https://evil.example", **preflight})
    assert evil.status_code == 400 and "access-control-allow-origin" not in evil.headers


def test_oversized_uploads_are_refused(db):
    def body():  # no Content-Length: sent chunked
        yield b'--b\r\nContent-Disposition: form-data; name="file"; filename="x"\r\n\r\n'
        for _ in range(100):
            yield b"x" * 65536

    headers = {**HEADER, "Content-Type": "multipart/form-data; boundary=b"}
    assert client.post("/assets/upload", content=body(), headers=headers).status_code == 413
    lying = {**headers, "Content-Length": "999999999"}
    assert client.post("/assets/upload", content=b"x", headers=lying).status_code == 413
    # Within the allowance for form overhead, but the file itself is too large.
    assert upload(b"x" * (1024 * 1024 + 1)).status_code == 413


def test_reading_stops_at_the_size_limit():
    calls = 0

    async def receive():
        nonlocal calls
        calls += 1
        start = b'--b\r\nContent-Disposition: form-data; name="file"; filename="x"\r\n\r\n'
        body = start if calls == 1 else b"x" * 65536
        return {"type": "http.request", "body": body, "more_body": calls < 100}

    scope = {"type": "http", "method": "POST",
             "headers": [(b"content-type", b"multipart/form-data; boundary=b")]}
    with pytest.raises(HTTPException) as caught:
        asyncio.run(uploads_router._read_form(Request(scope, receive)))
    assert caught.value.status_code == 413 and calls <= 18


@pytest.mark.parametrize(
    "content, content_type",
    [(b"garbage", "multipart/form-data; boundary=b"), (b"garbage", "multipart/form-data"),
     (b"{}", "application/json"), (b"file=x&name=a", "application/x-www-form-urlencoded"),
     (b"", "multipart/form-data; boundary=b"), (b"x", "multipart/form-data; boundary=" + "b" * 500)],
)
def test_malformed_requests_are_client_errors(db, content, content_type):
    response = client.post(
        "/assets/upload", content=content, headers={**HEADER, "Content-Type": content_type})
    assert response.status_code in (400, 422), response.text


# --- CSV: tickers elsewhere ---


def test_ticker_rule():
    for good in ("CSV:a", "CSV:My_fund-2", "CSV:" + "a" * 16):
        assert is_valid_ticker(good) and is_csv_ticker(good)
    for bad in ("CSV:", "CSV:" + "a" * 17, "CSV:a.b", "CSV:^x", "csv:a", "FRED:CSV:a", "CSV:a\n"):
        assert not is_valid_ticker(bad)


def test_never_sent_to_providers(monkeypatch):
    monkeypatch.setattr(tasks.ingest_ticker, "apply_async", lambda *a, **k: pytest.fail("queued"))
    assert client.post("/assets/load", json={"tickers": ["SPY", "CSV:fund"]}).status_code == 422
    params = {"series_id": "CSV:fund", "start": "2024-01-01", "end": "2024-02-01"}
    assert client.get("/macro/series", params=params).status_code == 422
    monkeypatch.setattr("services.data_fetch.fetch_prices", lambda *a: pytest.fail("fetched"))
    for task in (tasks.ingest_ticker, tasks.ingest_fred):
        assert task.run("CSV:fund", "2024-01-01", "2024-02-01")["status"] == "error"


def test_daily_refresh_skips_uploads(monkeypatch):
    day, queued = date(2024, 1, 2), []
    monkeypatch.setattr(
        tasks, "_get_refresh_ticker_ranges", lambda: [("CSV:fund", day, day), ("SPY", day, day)])
    monkeypatch.setattr(tasks.ingest_ticker, "apply_async", lambda args, countdown: queued.append((args[0], countdown)))
    assert tasks.refresh_all_tickers.run()["tickers"] == ["SPY"]
    assert queued == [("SPY", 0)]


def test_yahoo_cannot_supply_a_csv_ticker(monkeypatch):
    class Response:
        def raise_for_status(self): ...
        def json(self):
            return {"quotes": [{"symbol": "CSV:fund"}, {"symbol": "SPY"}]}

    class Client:
        def __init__(self, **_): ...
        async def __aenter__(self):
            return self
        async def __aexit__(self, *_): ...
        async def get(self, *_, **__):
            return Response()

    monkeypatch.setattr(assets_router.httpx, "AsyncClient", Client)
    monkeypatch.setattr(assets_router, "cache_get", lambda key: None)
    monkeypatch.setattr(assets_router, "cache_set", lambda *a, **k: None)
    assert [r["ticker"] for r in client.get("/assets/search?q=zz").json()] == ["SPY"]


@pytest.mark.parametrize("kind", ["price", "rate"])
def test_extreme_values_stay_json_safe(use_prices, monkeypatch, kind):
    """The parser's value bounds must keep every statistic finite or null."""
    days = pd.bdate_range("2022-01-03", periods=300, tz="UTC")
    wild = np.where(np.arange(300) % 2, 1e15, 1e-12)
    use_prices({
        "CSV:wild": pd.Series(wild, index=days), "CSV:flat": pd.Series(1.0, index=days),
        "CSV:neg": pd.Series(-wild, index=days), "SPY": pd.Series(np.linspace(1, 2, 300), index=days),
    }, {t: kind for t in ("CSV:wild", "CSV:flat", "CSV:neg")})
    monkeypatch.setattr("routers.correlations.cache_get", lambda key: None)
    monkeypatch.setattr("routers.correlations.cache_set", lambda *a, **k: None)
    window = {"start": "2022-01-01", "end": "2023-12-31"}
    basket = {"tickers": "CSV:wild,CSV:flat,CSV:neg,SPY", **window}
    calls = [(f"/correlations/{p}", basket) for p in ("matrix", "leadlag", "diversification")]
    calls += [("/assets/stats", basket), ("/assets/series", basket),
              ("/correlations/stress", {**basket, "benchmark": "CSV:wild"}),
              ("/portfolio", {**basket, "weights": "1,1,1,1"}),
              ("/portfolio", {**basket, "weights": "1,1,1,1", "benchmark": "CSV:wild"}),
              ("/portfolio", {**basket, "weights": "0,0,0,1", "benchmark": "CSV:wild"}),
              ("/portfolio/preset", {**basket, "method": "inverse_volatility"}),
              ("/portfolio/preset", {**basket, "method": "min_variance"})]
    calls += [(f"/pairs/{p}", {"a": "CSV:wild", "b": b, **window})
              for p in ("chart", "ccf", "rolling", "cointegration", "scatter")
              for b in ("SPY", "CSV:neg", "CSV:flat")]
    for path, params in calls:
        response = client.get(path, params=params)
        assert response.status_code == 200, path
        assert "NaN" not in response.text and "Infinity" not in response.text, path


def test_an_imported_rate_is_treated_like_a_built_in_one(use_prices, monkeypatch):
    """Same values, so every endpoint must answer for CSV:spread as it does for FRED:T10Y2Y."""
    days = pd.bdate_range("2022-01-03", periods=400, tz="UTC")
    level = np.cumsum(np.random.default_rng(5).normal(0, 0.05, 400))
    assert level.min() < 0 < level.max()
    twins = {t: pd.Series(level, index=days) for t in ("FRED:T10Y2Y", "CSV:spread", "CSV:price")}
    use_prices({**twins, "SPY": walk(days, 1), "GLD": walk(days, 2)},
               {"CSV:spread": "rate", "CSV:price": "price"})
    monkeypatch.setattr("routers.correlations.cache_get", lambda key: None)
    monkeypatch.setattr("routers.correlations.cache_set", lambda *a, **k: None)

    def answers(ticker, start="2022-01-01"):
        window = {"start": start, "end": "2023-12-31"}
        basket = {"tickers": f"SPY,{ticker},GLD", **window}
        calls = [(f"/correlations/{p}", basket) for p in ("matrix", "leadlag", "diversification")]
        calls += [("/assets/stats", basket), ("/assets/series", basket),
                  ("/correlations/stress", {**basket, "benchmark": "SPY"}),
                  ("/correlations/stress", {**basket, "benchmark": ticker}),
                  ("/portfolio", {**basket, "weights": "1,1,1"}),
                  ("/portfolio", {**basket, "weights": "1,0,1", "benchmark": ticker}),
                  ("/portfolio/preset", {**basket, "method": "inverse_volatility"}),
                  ("/portfolio/preset", {**basket, "method": "min_variance"})]
        calls += [(f"/pairs/{p}", {"a": a, "b": b, **window})
                  for p in ("chart", "ccf", "rolling", "cointegration", "scatter")
                  for a, b in ((ticker, "SPY"), ("SPY", ticker))]
        out = []
        for path, params in calls:
            response = client.get(path, params=params)
            assert response.status_code == 200, path
            body = response.json()
            if isinstance(body, dict) and "data_version" in body:
                assert isinstance(body["data_version"], str) and body["data_version"]
                body = {**body, "data_version": "<ver>"}
            out.append((path, json.dumps(body, sort_keys=True).replace(ticker, "X")))
        return out

    expected, imported, priced = map(answers, ("FRED:T10Y2Y", "CSV:spread", "CSV:price"))
    for want, got, other in zip(expected, imported, priced, strict=True):
        assert got == want, want[0]
        if want[0] != "/correlations/diversification":  # a rate is out, a broken price is measured
            assert other != want, want[0]


def test_an_imported_rate_without_data_in_range_keeps_its_kind(use_prices, monkeypatch):
    days = pd.bdate_range("2022-01-03", periods=60, tz="UTC")
    use_prices({"SPY": walk(days, 1)}, {"CSV:spread": "rate"})
    monkeypatch.setattr("routers.correlations.cache_get", lambda key: None)
    window = {"start": "2022-01-01", "end": "2022-12-31"}
    get = lambda path, **params: client.get(path, params={**params, **window}).json()
    assert get("/pairs/chart", a="CSV:spread", b="SPY")["a_kind"] == "rate"
    stress = get("/correlations/stress", tickers="SPY,CSV:spread", benchmark="CSV:spread")
    assert stress["benchmark_kind"] == "rate" and stress["reason"] == "benchmark_no_data"
    portfolio = get("/portfolio", tickers="SPY,CSV:spread", weights="1,1")
    assert portfolio["excluded"] == [{"ticker": "CSV:spread", "reason": "not_investable"}]


def test_decimal_rates_keep_their_precision():
    """0.0425 for 4.25%: rounding to 4 places would erase most daily changes."""
    days = pd.bdate_range("2022-01-03", periods=200, tz="UTC")
    percent = 4 + pd.Series(np.random.default_rng(3).normal(0, 0.03, 200), index=days).cumsum()
    decimal, spy = percent / 100, walk(days, 1)
    chart = stats.pair_chart(decimal, spy, "rate", "price")
    assert chart["a"] == pytest.approx(decimal.tolist(), rel=1e-7)
    rows = stats.asset_stats(pd.DataFrame({"CSV:d": decimal, "CSV:p": percent}),
                             ["CSV:d", "CSV:p"], {"CSV:d": "rate", "CSV:p": "rate"})
    assert rows[0]["ann_vol"] * 100 == pytest.approx(rows[1]["ann_vol"], rel=1e-6)
    small, large = (stats.rolling_pair(s, spy, "rate", "price", 60)["beta"] for s in (decimal, percent))
    assert [v * 100 for v in small] == pytest.approx(large, rel=1e-6)


def test_warns_about_outlying_steps_of_a_rate():
    def warnings(values):
        rows = "".join(f"{date(2024, 1, 1) + timedelta(days=i)},{v}\n" for i, v in enumerate(values))
        return " ".join(parse_csv(f"date,value\n{rows}".encode()).rate_warnings)

    spread = [round(0.1 * np.sin(i), 3) for i in range(40)]  # crosses zero all the time
    assert warnings(spread) == ""
    assert warnings([5.0] * 20 + [5.25] * 20 + [4.75] * 20) == ""  # a policy rate, mostly flat
    typo = [*spread[:20], 42.5, *spread[21:]]
    assert "2 steps" in warnings(typo) and "2024-01-21" in warnings(typo)
    flat = [5.0 + 0.25 * (i // 5) for i in range(60)]
    flat[30] = 650
    assert "2 steps" in warnings(flat)
    assert warnings([1, 1.1, 500]) == ""  # too few steps to know what is usual


def test_rate_outliers_are_reported_only_for_a_rate(db):
    values = [round(3 + 0.1 * np.sin(i), 3) for i in range(40)]
    values[20] = 20
    rows = "".join(f"{date(2024, 1, 1) + timedelta(days=i)},{v}\n" for i, v in enumerate(values))
    data = f"date,value\n{rows}".encode()
    warned = upload(data, kind="rate").json()["warnings"]
    assert len(warned) == 1 and "usual" in warned[0]
    assert upload(data, kind="price").json()["warnings"] == []
    assert upload(data, name=None, path="/assets/upload/preview").json()["rate_warnings"] == warned
