import asyncio

import pandas as pd
import pytest

from services import correlation
from services.single_flight import share


def test_identical_concurrent_work_runs_once_and_later_work_runs_again():
    runs = []

    async def work():
        runs.append(1)
        await asyncio.sleep(0.01)
        return len(runs)

    async def main():
        assert await asyncio.gather(share("k", work), share("k", work), share("other", work)) == [2, 2, 2]
        assert await share("k", work) == 3

    asyncio.run(main())


def test_one_caller_leaving_does_not_stop_the_others_and_errors_reach_all():
    async def slow():
        await asyncio.sleep(0.02)
        return "done"

    async def broken():
        await asyncio.sleep(0)
        raise ValueError("no")

    async def main():
        first = asyncio.create_task(share("k", slow))
        second = asyncio.create_task(share("k", slow))
        await asyncio.sleep(0)
        first.cancel()
        assert await second == "done"
        results = await asyncio.gather(share("b", broken), share("b", broken), return_exceptions=True)
        assert [type(r) for r in results] == [ValueError, ValueError]
        with pytest.raises(ValueError):
            await share("b", broken)

    asyncio.run(main())


def test_a_reingested_ticker_never_joins_an_older_load(monkeypatch):
    versions, loads = {"A": 1}, []

    async def load(tickers, start, end):
        seen = dict(versions)
        loads.append(seen)
        await asyncio.sleep(0.01)
        return pd.DataFrame(), seen  # the versions stand in for the kinds

    monkeypatch.setattr(correlation, "_load_prices", load)
    monkeypatch.setattr(correlation, "get_ticker_versions", lambda tickers: dict(versions))

    async def main():
        old = asyncio.create_task(correlation._shared_prices(["A"], 1, 2))
        same = asyncio.create_task(correlation._shared_prices(["A"], 1, 2))
        await asyncio.sleep(0.002)  # the first load has started
        versions["A"] = 2
        new = asyncio.create_task(correlation._shared_prices(["A"], 1, 2))
        results = await asyncio.gather(old, same, new)
        assert [kinds for _, kinds in results] == [{"A": 1}, {"A": 1}, {"A": 2}]

    asyncio.run(main())
    assert len(loads) == 2
