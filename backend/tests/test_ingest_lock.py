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

    def eval(self, script, numkeys, key, value, *args):
        assert numkeys == 1
        if self.get(key) != value:
            return 0
        if script == ingest_lock.RELEASE_SCRIPT:
            del self.values[key]
        elif script == ingest_lock.EXTEND_SCRIPT:
            self.expiry[key] = self.now + args[0]
        else:
            assert script == ingest_lock.TAKE_OVER_SCRIPT
            self.set(key, args[0], ex=args[1])
        return 1


@pytest.fixture
def redis(monkeypatch):
    fake = FakeRedis()
    monkeypatch.setattr(cache_mod, "get_redis", lambda: fake)
    return fake


@pytest.fixture
def states(monkeypatch):
    """Celery's state per job id; an exception is raised instead."""
    known = {}

    class Result:
        def __init__(self, job_id, app):
            self.job_id = job_id

        @property
        def state(self):
            state = known.get(self.job_id, "PENDING")
            if isinstance(state, Exception):
                raise state
            return state

    monkeypatch.setattr(assets_router, "AsyncResult", Result)
    return known


@pytest.fixture
def queued(monkeypatch, states):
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
    working = tasks_mod.ingest_ticker
    monkeypatch.setattr(tasks_mod, "ingest_ticker", SimpleNamespace(apply_async=refuse))
    resp = TestClient(app).post("/assets/load", json=BODY)
    assert resp.status_code == 503
    monkeypatch.setattr(tasks_mod, "ingest_ticker", working)
    load()
    assert len(queued) == 1


@pytest.mark.parametrize("state", ["SUCCESS", "FAILURE", "REVOKED"])
def test_the_lock_of_a_job_that_has_ended_is_taken_over(redis, queued, states, state):
    first = load()
    states[first[0]] = state  # its worker could not release the lock
    second = load()
    assert second != first and len(queued) == 2
    assert load() == second
    ingest_lock.release(*ARGS, first[0])
    assert load() == second


@pytest.mark.parametrize("state", ["PENDING", "STARTED", "RETRY"])
def test_a_job_that_has_not_ended_is_joined(redis, queued, states, state):
    first = load()
    states[first[0]] = state
    assert load() == first


def test_a_job_whose_state_is_unknown_is_joined(redis, queued, states, caplog):
    first = load(tickers=["SPY", "GLD"])
    for job_id in first:
        states[job_id] = ConnectionError("redis://:secret_pw@redis refused")
    assert load(tickers=["SPY", "GLD"]) == first
    assert caplog.text.count("ConnectionError") == 1  # each check could wait for the timeout
    assert "secret_pw" not in caplog.text


def test_only_one_load_takes_over_an_ended_job(redis, queued, states, monkeypatch):
    first = load()
    states[first[0]] = "SUCCESS"
    real = ingest_lock.take_over

    def beaten(*args):
        assert real(*ARGS, first[0], "other")
        return real(*args)

    monkeypatch.setattr(ingest_lock, "take_over", beaten)
    assert load() == ["other"]
    assert len(queued) == 1


def test_a_lock_that_ends_during_the_take_over_is_taken(redis, queued, states, monkeypatch):
    first = load()
    states[first[0]] = "SUCCESS"
    real = ingest_lock.take_over

    def released(*args):
        ingest_lock.release(*ARGS, first[0])
        return real(*args)

    monkeypatch.setattr(ingest_lock, "take_over", released)
    second = load()
    assert second != first and redis.get(ingest_lock._key(*ARGS)) == second[0]


def refuse(args, task_id):
    raise ConnectionError("broker down")


@pytest.mark.parametrize("changes", [{}, {"force": True}])
def test_a_lock_whose_reply_was_lost_is_released_if_nothing_is_queued(
    redis, queued, monkeypatch, changes
):
    real_set = redis.set

    def lost(*args, **kwargs):
        real_set(*args, **kwargs)
        raise TimeoutError("no reply")

    monkeypatch.setattr(redis, "set", lost)
    monkeypatch.setattr(tasks_mod, "ingest_ticker", SimpleNamespace(apply_async=refuse))
    resp = TestClient(app).post("/assets/load", json={**BODY, **changes})
    assert resp.status_code == 503
    assert redis.get(ingest_lock._key(*ARGS)) is None


def test_a_claim_that_finds_its_own_id_holds_the_lock(redis):
    assert ingest_lock.claim(*ARGS, "job") is None
    assert ingest_lock.claim(*ARGS, "job") is None  # sent again after a lost reply


@pytest.mark.parametrize("changes", [{}, {"force": True}])
def test_a_lock_lasts_only_briefly_until_its_job_is_queued(redis, queued, monkeypatch, changes):
    key, left = ingest_lock._key(*ARGS), []
    working = tasks_mod.ingest_ticker.apply_async

    def apply_async(args, task_id):
        left.append(redis.expiry[key] - redis.now)
        return working(args, task_id)

    monkeypatch.setattr(tasks_mod, "ingest_ticker", SimpleNamespace(apply_async=apply_async))
    load(**changes)
    assert left == [ingest_lock.CLAIM_SECONDS]
    assert redis.expiry[key] - redis.now == ingest_lock.LOCK_SECONDS


def test_extending_leaves_the_lock_of_another_job_alone(redis):
    ingest_lock.claim(*ARGS, "new")
    ingest_lock.extend(*ARGS, "old")
    assert redis.expiry[ingest_lock._key(*ARGS)] == ingest_lock.CLAIM_SECONDS


def test_a_load_goes_on_when_the_lock_cannot_be_extended(redis, queued, monkeypatch, caplog):
    tried = []

    def down(*args):
        tried.append(1)
        raise ConnectionError("redis://:secret_pw@redis refused")

    monkeypatch.setattr(redis, "eval", down)
    assert len(load(tickers=["SPY", "GLD"])) == 2 and len(queued) == 2
    assert len(tried) == 1
    assert "secret_pw" not in caplog.text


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
