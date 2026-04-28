import os
import json
import redis as redis_lib

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
_client: redis_lib.Redis | None = None


def get_redis() -> redis_lib.Redis:
    global _client
    if _client is None:
        _client = redis_lib.from_url(REDIS_URL, decode_responses=True)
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
