"""Seed deterministic SYNTHETIC demo market data into price_data."""
from __future__ import annotations

import sys
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd

# Allow running directly as `python backend/seed_demo.py` from repo root.
_BACKEND_DIR = str(Path(__file__).resolve().parent)
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

DEMO_TICKERS = [
    "SPY",
    "GLD",
    "TLT",
    "BTC-USD",
    "DX-Y.NYB",
    "CL=F",
    "FRED:DGS10",
]


def _geometric_walk(
    rng: np.random.Generator,
    n: int,
    start_price: float,
    ann_drift: float,
    ann_vol: float,
    periods_per_year: float,
    factor: np.ndarray | None = None,
    factor_loading: float = 0.0,
) -> np.ndarray:
    dt = 1.0 / periods_per_year
    idio = rng.normal(0.0, 1.0, n)
    if factor is not None and factor_loading != 0.0:
        shock = factor_loading * factor + np.sqrt(max(1.0 - factor_loading**2, 0.0)) * idio
    else:
        shock = idio
    log_returns = (ann_drift - 0.5 * ann_vol**2) * dt + ann_vol * np.sqrt(dt) * shock
    log_returns[0] = 0.0
    return start_price * np.exp(np.cumsum(log_returns))


def generate_demo_rows(end_date: date | None = None, seed: int = 42) -> list[dict]:
    """Return deterministic SYNTHETIC price rows for the last 3 years."""
    end = end_date or date.today()
    start = (pd.Timestamp(end) - pd.DateOffset(years=3)).date()

    rng = np.random.default_rng(seed)

    bdays = pd.bdate_range(start=start, end=end, tz="UTC")
    cdays = pd.date_range(start=start, end=end, freq="D", tz="UTC")
    n_b = len(bdays)
    n_c = len(cdays)

    # Shared latent factors on business days so correlations are realistic
    risk_factor = rng.normal(0.0, 1.0, n_b)
    rate_factor = rng.normal(0.0, 1.0, n_b)
    usd_factor = rng.normal(0.0, 1.0, n_b)

    spy = _geometric_walk(rng, n_b, 420.0, 0.09, 0.16, 252, risk_factor, 0.85)
    gld = _geometric_walk(rng, n_b, 185.0, 0.06, 0.14, 252, usd_factor, -0.60)
    tlt = _geometric_walk(rng, n_b, 98.0, 0.01, 0.16, 252, rate_factor, -0.88)
    dxy = _geometric_walk(rng, n_b, 103.0, 0.00, 0.07, 252, usd_factor, 0.85)
    oil = _geometric_walk(rng, n_b, 76.0, 0.02, 0.30, 252, risk_factor, 0.45)

    # 10Y Treasury yield: mean-reverting rate series driven by rate_factor
    dgs10 = np.empty(n_b, dtype=float)
    dgs10[0] = 3.90
    rate_idio = rng.normal(0.0, 1.0, n_b)
    for i in range(1, n_b):
        shock = 0.85 * rate_factor[i] + np.sqrt(1.0 - 0.85**2) * rate_idio[i]
        dgs10[i] = float(
            np.clip(dgs10[i - 1] + 0.015 * (4.15 - dgs10[i - 1]) + 0.06 * shock, 0.5, 8.0)
        )

    # BTC-USD trades 7 days/week; align risk_factor onto calendar days where present
    btc_factor = np.zeros(n_c, dtype=float)
    bday_map = {ts: idx for idx, ts in enumerate(bdays)}
    for i, ts in enumerate(cdays):
        if ts in bday_map:
            btc_factor[i] = risk_factor[bday_map[ts]]
        else:
            btc_factor[i] = rng.normal(0.0, 1.0)
    btc = _geometric_walk(rng, n_c, 30000.0, 0.25, 0.55, 365, btc_factor, 0.45)

    series_specs: list[tuple[str, pd.DatetimeIndex, np.ndarray, int]] = [
        ("SPY", bdays, spy, 70_000_000),
        ("GLD", bdays, gld, 7_000_000),
        ("TLT", bdays, tlt, 25_000_000),
        ("BTC-USD", cdays, btc, 20_000_000_000),
        ("DX-Y.NYB", bdays, dxy, 0),
        ("CL=F", bdays, oil, 300_000),
        ("FRED:DGS10", bdays, dgs10, 0),
    ]

    rows: list[dict] = []
    for ticker, index, values, base_vol in series_specs:
        if base_vol > 0:
            vols = (base_vol * rng.uniform(0.7, 1.3, len(index))).astype(int)
        else:
            vols = np.zeros(len(index), dtype=int)
        for ts, close, vol in zip(index, values, vols):
            rows.append(
                {
                    "ticker": ticker,
                    "ts": ts.to_pydatetime(),
                    "close": round(float(close), 4),
                    "volume": int(vol),
                }
            )

    return rows


def seed_demo(end_date: date | None = None, seed: int = 42) -> int:
    from services.cache import bump_ticker_version
    from workers.tasks import _upsert_rows

    print("WARNING: Seeding SYNTHETIC demo data (not real market prices).")
    rows = generate_demo_rows(end_date=end_date, seed=seed)
    _upsert_rows(rows)
    for ticker in DEMO_TICKERS:
        bump_ticker_version(ticker)
    print(
        f"Upserted {len(rows)} SYNTHETIC rows across {len(DEMO_TICKERS)} tickers "
        f"({', '.join(DEMO_TICKERS)})."
    )
    return len(rows)


if __name__ == "__main__":
    seed_demo()
