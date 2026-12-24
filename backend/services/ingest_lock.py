"""Marks a ticker and range as being fetched, so that a repeated load joins the running job.

The lock holds the id of the job. The worker releases it when the job ends; if the worker
crashed, it expires. A lock that is lost early only means that the same prices are fetched
twice, so nothing here may stop a load or a job.
"""
import logging

from services import cache

logger = logging.getLogger(__name__)

# As long as the browser waits for a job (JOB_TIMEOUT_MS), which covers FRED's retries.
LOCK_SECONDS = 300

# Only the job that holds the lock may release it: another may have replaced it since.
RELEASE_SCRIPT = """
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0
"""


def _key(ticker: str, start: str, end: str) -> str:
    return f"ingest:{ticker}:{start}:{end}"


def claim(ticker: str, start: str, end: str, job_id: str, *, replace: bool = False) -> str | None:
    """Take the lock for `job_id`, or return the id of the job that holds it.

    `replace` takes it in any case. Raises when Redis cannot be reached.
    """
    client, key = cache.get_redis(), _key(ticker, start, end)
    if replace:
        client.set(key, job_id, ex=LOCK_SECONDS)
        return None
    for _ in range(2):  # the lock can end between the two commands
        if client.set(key, job_id, nx=True, ex=LOCK_SECONDS):
            return None
        if running := client.get(key):
            return running
    return None


def release(ticker: str, start: str, end: str, job_id: str) -> None:
    try:
        cache.get_redis().eval(RELEASE_SCRIPT, 1, _key(ticker, start, end), job_id)
    except Exception as exc:  # its message may hold the Redis URL and password
        logger.warning(
            "Ingest lock of %s not released (%s): it expires within %d s.",
            ticker,
            type(exc).__name__,
            LOCK_SECONDS,
        )
