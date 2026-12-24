"""Loads of a ticker and range that are already being fetched share the running job."""
from types import SimpleNamespace

import pandas as pd
import pytest
from fastapi.testclient import TestClient

import routers.assets as assets_router
import services.cache as cache_mod
import services.data_fetch as data_fetch_mod
import services.ingest_lock as ingest_lock
import workers.tasks as tasks_mod
from main import app

ARGS = ("SPY", "2024-01-01", "2024-12-31")
BODY = {"tickers": ["SPY"], "start": "2024-01-01", "end": "2024-12-31"}


class FakeRedis:
    """The commands the lock uses; `advance` lets time pass."""

    def __init__(self):
        self.values, self.expiry, self.now = {}, {}, 0

    def advance(self, seconds):
        self.now += seconds

    def get(self, key):
        if self.now >= self.expiry.get(key, 0):
            self.values.pop(key, None)
        return self.values.get(key)

    def set(self, key, value, ex, nx=False):
        if nx and self.get(key) is not None:
            return None
        self.values[key], self.expiry[key] = value, self.now + ex
        return True

    def eval(self, script, numkeys, key, value):
        assert script == ingest_lock.RELEASE_SCRIPT and numkeys == 1
        if self.get(key) != value:
            return 0
        del self.values[key]
        return 1


@pytest.fixture
def redis(monkeypatch):
    fake = FakeRedis()
    monkeypatch.setattr(cache_mod, "get_redis", lambda: fake)
    return fake


@pytest.fixture
def queued(monkeypatch):
    jobs = []

    def apply_async(args, task_id):
        jobs.append((args, task_id))
        return SimpleNamespace(id=task_id)

    async def no_logs(tickers):
        return {}

    task = SimpleNamespace(apply_async=apply_async)
    monkeypatch.setattr(assets_router, "touch_and_get_fetch_logs", no_logs)
    monkeypatch.setattr(tasks_mod, "ingest_ticker", task)
    monkeypatch.setattr(tasks_mod, "ingest_fred", task)
    return jobs


def load(**changes):
    resp = TestClient(app, raise_server_exceptions=False).post(
        "/assets/load", json={**BODY, **changes}
    )
    assert resp.status_code == 200, resp.text
    return [job["job_id"] for job in resp.json()["jobs"]]


def test_a_repeated_load_returns_the_job_in_flight(redis, queued):
    first = load()
    assert load() == first
    assert load(tickers=["GLD", "SPY"])[1:] == first
    assert [args[0] for args, _ in queued] == ["SPY", "GLD"]


def test_another_range_gets_its_own_job(redis, queued):
    assert load() != load(start="2023-01-01")
    assert len(queued) == 2


def test_a_lock_left_by_a_crashed_worker_expires(redis, queued):
    first = load()
    redis.advance(ingest_lock.LOCK_SECONDS - 1)
    assert load() == first
    redis.advance(1)
    assert load() != first


def test_force_replaces_the_job_in_flight(redis, queued):
    first = load()
    second = load(force=True)
    assert second != first and len(queued) == 2
    assert load() == second  # later loads join the newer job
    ingest_lock.release(*ARGS, first[0])  # the older job ends
    assert load() == second


def test_a_job_that_was_not_queued_leaves_no_lock(redis, queued, monkeypatch):
    def refuse(args, task_id):
        raise ConnectionError("broker down")

    working = tasks_mod.ingest_ticker
    monkeypatch.setattr(tasks_mod, "ingest_ticker", SimpleNamespace(apply_async=refuse))
    resp = TestClient(app).post("/assets/load", json=BODY)
    assert resp.status_code == 503
    monkeypatch.setattr(tasks_mod, "ingest_ticker", working)
    load()
    assert len(queued) == 1


def test_loads_go_on_without_redis(queued, monkeypatch, caplog):
    tried = []

    def down():
        tried.append(1)
        raise ConnectionError("redis://:secret_pw@redis refused")

    monkeypatch.setattr(cache_mod, "get_redis", down)
    ids = load(tickers=["SPY", "GLD", "TLT"])
    assert ids == [job_id for _, job_id in queued] and len(set(ids)) == 3
    assert len(tried) == 1  # waiting for it once per ticker could time out the request
    assert "secret_pw" not in caplog.text


def test_a_lock_that_ends_while_it_is_read_is_taken(redis, monkeypatch):
    redis.set(ingest_lock._key(*ARGS), "old", ex=60)
    real_get = redis.get

    def ends(key):
        redis.values.pop(key, None)
        return None

    monkeypatch.setattr(redis, "get", ends)
    assert ingest_lock.claim(*ARGS, "new") is None
    assert real_get(ingest_lock._key(*ARGS)) == "new"


# --- release by the worker ---------------------------------------------------


@pytest.fixture
def held(redis, monkeypatch):
    """Whether the lock of job "job" is held; storing prices always succeeds."""
    for name in ("_upsert_rows", "bump_ticker_version", "_record_fetch_log"):
        monkeypatch.setattr(tasks_mod, name, lambda *args: None)
    assert ingest_lock.claim(*ARGS, "job") is None
    return lambda: redis.get(ingest_lock._key(*ARGS)) == "job"


def prices(*args):
    day = pd.Timestamp("2024-01-02", tz="UTC")
    return pd.DataFrame([{"ticker": "SPY", "ts": day, "close": 1.0, "volume": 1}])


@pytest.mark.parametrize("found, status", [(prices, "ok"), (lambda *a: pd.DataFrame(), "no_data")])
def test_a_finished_job_releases_its_lock(held, monkeypatch, found, status):
    during = []
    monkeypatch.setattr(data_fetch_mod, "fetch_prices", lambda *a: during.append(held()) or found())
    result = tasks_mod.ingest_ticker.apply(args=ARGS, task_id="job")
    assert result.get()["status"] == status
    assert during == [True] and not held()


def test_the_lock_is_kept_between_retries_and_released_after_the_last(held, monkeypatch):
    during = []

    def fail(*args):
        during.append(held())
        raise RuntimeError("Yahoo is down")

    monkeypatch.setattr(data_fetch_mod, "fetch_prices", fail)
    result = tasks_mod.ingest_ticker.apply(args=ARGS, task_id="job")
    assert result.state == "FAILURE"
    assert during == [True] * 4
    assert not held()


def test_a_fred_error_that_is_not_retried_releases_the_lock(redis, monkeypatch):
    args = ("FRED:NOPE", *ARGS[1:])
    ingest_lock.claim(*args, "job")

    async def fail(*args):
        raise data_fetch_mod.FredNonRetryableError("unknown series")

    monkeypatch.setattr(data_fetch_mod, "fetch_fred_series", fail)
    assert tasks_mod.ingest_fred.apply(args=args, task_id="job").state == "FAILURE"
    assert redis.get(ingest_lock._key(*args)) is None


def test_a_job_finishes_when_the_lock_cannot_be_released(held, monkeypatch, caplog):
    def down():
        raise ConnectionError("redis://:secret_pw@redis refused")

    monkeypatch.setattr(data_fetch_mod, "fetch_prices", prices)
    monkeypatch.setattr(cache_mod, "get_redis", down)
    assert tasks_mod.ingest_ticker.apply(args=ARGS, task_id="job").get()["status"] == "ok"
    assert "ConnectionError" in caplog.text and "secret_pw" not in caplog.text
