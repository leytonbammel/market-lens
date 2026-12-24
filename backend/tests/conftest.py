import os
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

os.environ["ALLOWED_HOSTS"] = "testserver"  # TestClient's Host header; read when main is imported
os.environ.pop("FRED_API_KEY", None)  # no test may reach FRED with a real key
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def walk(index, seed, vol=0.01, start=100.0):
    """Seeded geometric random walk."""
    steps = np.random.default_rng(seed).normal(0, vol, len(index))
    return pd.Series(start * np.exp(np.cumsum(steps)), index=index)


@pytest.fixture
def use_prices(monkeypatch):
    """Serve a synthetic price frame in place of the database."""
    import services.correlation as service

    def install(columns: dict, kinds: dict | None = None):
        frame = pd.DataFrame(columns)

        async def fake_load(tickers, start, end):
            return frame[[t for t in dict.fromkeys(tickers) if t in frame.columns]], kinds or {}

        monkeypatch.setattr(service, "_load_prices", fake_load)

    return install


@pytest.fixture(autouse=True)
def no_redis(monkeypatch):
    """Keep tests away from a Redis that may be running on this computer."""
    import services.cache as cache_mod

    class NoRedis:
        def __getattr__(self, name):
            raise ConnectionError("no Redis in tests")

    monkeypatch.setattr(cache_mod, "_client", NoRedis())
