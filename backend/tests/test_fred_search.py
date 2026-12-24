"""Asset search asks FRED as well as Yahoo, and neither may break the other."""
import json
import logging

import httpx
import pytest
from fastapi.testclient import TestClient

import routers.assets as assets_router
from main import app

SECRET = "secret_fred_search_key"
UNRATE = {"id": "UNRATE", "title": "Unemployment Rate"}
CPI = {"id": "CPIAUCSL", "title": "Consumer Price Index for All Urban Consumers"}


@pytest.fixture
def search(monkeypatch):
    """search(query, yahoo=symbols or a failure, fred=series or a failure) -> response."""
    monkeypatch.setenv("FRED_API_KEY", SECRET)
    real, store = httpx.AsyncClient, {}
    monkeypatch.setattr(assets_router, "cache_get", lambda key: store.get(key, (None,))[0])
    monkeypatch.setattr(
        assets_router, "cache_set", lambda key, value, ttl: store.update({key: (value, ttl)}))

    def run(query, yahoo=(), fred=(), ids=()):
        run.requests = []

        def handler(request):
            run.requests.append(request.url)
            is_fred = request.url.host == "api.stlouisfed.org"
            answer = fred if is_fred else yahoo
            if is_fred and request.url.path == "/fred/series" and isinstance(fred, (list, tuple)):
                # FRED answers 400 for an id that does not exist.
                answer = ids or httpx.Response(400, json={"error_message": "does not exist"})
            elif is_fred and request.url.path == "/fred/series" and ids is not None and ids != ():
                answer = ids
            if isinstance(answer, Exception):
                raise type(answer)(f"cannot reach {request.url}")
            if isinstance(answer, httpx.Response):
                return answer
            if is_fred:
                return httpx.Response(200, json={"seriess": list(answer)})
            return httpx.Response(
                200, json={"quotes": [{"symbol": s, "shortname": s} for s in answer]})

        monkeypatch.setattr(
            httpx, "AsyncClient",
            lambda **kwargs: real(**{**kwargs, "transport": httpx.MockTransport(handler)}))
        return TestClient(app).get("/assets/search", params={"q": query})

    run.store = store
    return run


def _tickers(response):
    assert response.status_code == 200
    return [item["ticker"] for item in response.json()]


def _fred_requests(search):
    return [url for url in search.requests if url.host == "api.stlouisfed.org"]


def test_fred_series_are_found_and_come_after_yahoo_tickers(search):
    response = search("unemployment", yahoo=["UNEM"], fred=[UNRATE])
    assert response.json() == [
        {"ticker": "UNEM", "name": "UNEM", "type": "stock"},
        {"ticker": "FRED:UNRATE", "name": "Unemployment Rate", "type": "macro"},
    ]
    (request,) = [u for u in _fred_requests(search) if u.path == "/fred/series/search"]
    assert request.params["search_text"] == "unemployment"


def test_tickers_typed_in_full_come_before_loose_matches(search):
    # "CPI" is a ticker, and also part of a built-in series' id.
    assert _tickers(search("cpi", yahoo=["CPIX", "CPI"], fred=[CPI, UNRATE])) == [
        "CPI", "FRED:CPIAUCSL", "CPIX", "FRED:UNRATE"]
    assert _tickers(search("unrate", yahoo=["UNR"], fred=[CPI], ids=[UNRATE])) == [
        "FRED:UNRATE", "UNR", "FRED:CPIAUCSL"]


def test_a_built_in_series_is_listed_once_with_its_short_name(search):
    response = search("cpiaucsl", ids=[CPI], fred=[CPI])
    assert response.json() == [
        {"ticker": "FRED:CPIAUCSL", "name": "CPI (Inflation)", "type": "macro"}]


def test_the_fred_prefix_searches_fred_only(search):
    assert _tickers(search("fred:unrate", yahoo=["JUNK"], ids=[UNRATE])) == ["FRED:UNRATE"]
    assert {u.host for u in search.requests} == {"api.stlouisfed.org"}
    assert {(u.path, u.params.get("search_text") or u.params["series_id"])
            for u in search.requests} == {
        ("/fred/series", "UNRATE"), ("/fred/series/search", "unrate")}


def test_series_that_could_not_be_loaded_are_left_out(search):
    series = [{"id": "A" * 21, "title": "Too long"}, {"id": None, "title": "x"}, {}, UNRATE]
    assert _tickers(search("rate x", fred=series)) == ["FRED:UNRATE"]


@pytest.mark.parametrize("failure", [
    httpx.ConnectError(""),
    httpx.ReadTimeout(""),
    httpx.Response(400, json={"error_message": f"bad api_key={SECRET}"}),
    httpx.Response(429),
    httpx.Response(500),
    httpx.Response(200, text="<html>"),
    httpx.Response(200, json=[]),
    httpx.Response(200, json={"seriess": None}),
], ids=repr)
def test_any_fred_failure_falls_back_to_the_built_in_series(search, caplog, failure):
    with caplog.at_level(logging.DEBUG):
        response = search("treasury", yahoo=["TLT"], fred=failure)
    assert _tickers(response) == ["FRED:DGS10", "TLT"]
    assert "FRED search failed" in caplog.text
    # Kept briefly: one failure must not hide FRED for a day.
    ((key, (value, ttl)),) = search.store.items()
    assert ttl <= 300
    for text in (caplog.text, response.text, key, json.dumps(value)):
        assert SECRET not in text and "api_key" not in text


def test_an_outage_of_fred_is_not_reported_as_no_results(search):
    response = search("unemployment", fred=httpx.Response(500))
    assert response.status_code == 503 and SECRET not in response.text
    assert search.store == {}


def test_complete_results_are_kept_for_a_day(search):
    assert _tickers(search("unemployment", fred=[UNRATE])) == ["FRED:UNRATE"]
    ((key, (_, ttl)),) = search.store.items()
    assert ttl == 86400 and SECRET not in key
    assert _tickers(search("Unemployment")) == ["FRED:UNRATE"]
    assert search.requests == []


def test_fred_matches_survive_a_yahoo_outage(search):
    assert _tickers(search("unemployment", yahoo=httpx.Response(502), fred=[UNRATE])) == [
        "FRED:UNRATE"]
    assert search.store == {}
    assert search("toyota", yahoo=httpx.Response(502)).status_code == 503


def test_without_a_key_fred_is_not_asked(search, monkeypatch, caplog):
    monkeypatch.setenv("FRED_API_KEY", " ")
    assert _tickers(search("treasury", yahoo=["TLT"])) == ["FRED:DGS10", "TLT"]
    assert _fred_requests(search) == [] and "FRED search failed" not in caplog.text
    ((_, (_, ttl)),) = search.store.items()
    assert ttl == 86400
    # Adding a key takes effect at once.
    monkeypatch.setenv("FRED_API_KEY", SECRET)
    assert "FRED:UNRATE" in _tickers(search("treasury", fred=[UNRATE]))


def test_one_letter_is_not_sent_to_fred(search):
    assert _tickers(search("f", yahoo=["F"], fred=[UNRATE]))[0] == "F"
    assert _fred_requests(search) == []


def test_yahoo_400_search_result_is_cached_for_120s_only(search):
    response = search("日本", yahoo=httpx.Response(400), fred=[])
    assert response.status_code == 200
    assert response.json() == []
    ((_, (value, ttl)),) = search.store.items()
    assert value == []
    assert ttl == 120


def test_fred_search_keeps_successful_half_when_one_call_fails(search, caplog):
    # 1) Text search fails, exact id lookup succeeds -> keeps exact id match (cached briefly)
    with caplog.at_level(logging.WARNING):
        response = search("unrate", yahoo=[], fred=httpx.Response(500), ids=[UNRATE])
    assert _tickers(response) == ["FRED:UNRATE"]
    assert SECRET not in caplog.text
    ((_, (_, ttl)),) = search.store.items()
    assert ttl == 120

    # 2) Exact id lookup fails, text search succeeds -> keeps text search match (cached briefly)
    search.store.clear()
    caplog.clear()
    with caplog.at_level(logging.WARNING):
        response = search("inflation", yahoo=[], fred=[CPI], ids=httpx.ReadTimeout(""))
    assert _tickers(response) == ["FRED:CPIAUCSL"]
    assert SECRET not in caplog.text
    ((_, (_, ttl)),) = search.store.items()
    assert ttl == 120

    # 3) Text search fails and id lookup returns 400 (not found / bad key) -> treated as failure (503)
    search.store.clear()
    response = search(
        "unemployment",
        yahoo=[],
        fred=httpx.Response(500),
        ids=httpx.Response(400, json={"error_message": "does not exist"}),
    )
    assert response.status_code == 503
    assert search.store == {}


def test_search_query_max_length_and_blank_query(search):
    # Over 100 chars -> 422 without calling providers
    assert search("a" * 101).status_code == 422
    assert search.requests == []

    # 100 chars is accepted
    assert search("a" * 100, yahoo=[], fred=[]).status_code == 200

    # Blank / whitespace-only query returns [] without calling providers or caching
    search.store.clear()
    resp = search("   ")
    assert resp.status_code == 200
    assert resp.json() == []
    assert search.requests == []
    assert search.store == {}
