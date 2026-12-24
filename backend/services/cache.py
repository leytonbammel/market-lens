import json
import logging
import os
import redis as redis_lib

logger = logging.getLogger(__name__)

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
_client: redis_lib.Redis | None = None


def get_redis() -> redis_lib.Redis:
    global _client
    if _client is None:
        _client = redis_lib.from_url(
            REDIS_URL,
            decode_responses=True,
            socket_connect_timeout=1,
            socket_timeout=1,
        )
    return _client


def cache_get(key: str):
    try:
        r = get_redis()
        val = r.get(key)
        if val:
            return json.loads(val)
    except Exception:
        pass
    return None


def cache_set(key: str, value, ttl: int = 3600):
    try:
        r = get_redis()
        r.setex(key, ttl, json.dumps(value, default=str))
    except Exception:
        pass


def bump_ticker_version(ticker: str) -> int | None:
    try:
        r = get_redis()
        return int(r.incr(f"ver:{ticker}"))
    except Exception as exc:  # its message may hold the Redis URL and password
        logger.warning(
            "Cache version of %s not bumped (%s): cached results may be stale for an hour.",
            ticker,
            type(exc).__name__,
        )
        return None


def get_ticker_versions(tickers: list[str]) -> dict[str, int]:
    if not tickers:
        return {}
    try:
        r = get_redis()
        values = r.mget([f"ver:{t}" for t in tickers])
        return {
            t: int(v) if v is not None else 0
            for t, v in zip(tickers, values)
        }
    except Exception:
        return {t: 0 for t in tickers}
