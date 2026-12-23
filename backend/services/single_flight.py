"""Lets identical requests that overlap share one computation."""
import asyncio
from collections.abc import Awaitable, Callable, Hashable
from typing import Any

_running: dict[Hashable, asyncio.Task] = {}


async def share(key: Hashable, work: Callable[[], Awaitable[Any]]) -> Any:
    """The result of `work`, or of the run of the same key that is already in progress.

    Callers get the same object, so they must not change it. The key must include the
    versions of the tickers, or a request could join a run that read older prices.
    """
    task = _running.get(key)
    if task is None or task.done():
        task = asyncio.ensure_future(work())
        _running[key] = task

        def forget(done: asyncio.Task) -> None:
            if _running.get(key) is done:
                del _running[key]
            if not done.cancelled():
                done.exception()  # callers may all have left; do not log it as never retrieved

        task.add_done_callback(forget)
    return await asyncio.shield(task)  # one caller leaving must not cancel the others' work
