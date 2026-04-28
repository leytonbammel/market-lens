# MarketLens

Cross-market trend and correlation analysis for stocks, ETFs, crypto, commodities, forex, and macro indicators. Explore rolling correlations, lead-lag relationships, and cointegration across assets — without paying for Bloomberg.

---

## Setup

### 1. Get a FRED API key

Register for free at [fred.stlouisfed.org](https://fred.stlouisfed.org/docs/api/api_key.html). You'll get a key instantly.

### 2. Configure environment

```bash
cp .env.example .env
# Edit .env and set FRED_API_KEY=your_key_here
```

### 3. Start everything

```bash
docker compose up --build
```

This starts:
- **TimescaleDB** on port 5432 — time-series price storage
- **Redis** on port 6379 — cache and Celery broker
- **Backend** on [localhost:8000](http://localhost:8000) — FastAPI + auto docs at `/docs`
- **Worker** — Celery worker for async data ingestion
- **Frontend** on [localhost:5173](http://localhost:5173) — React dashboard

First boot takes ~2 minutes while images download and Python packages install.

### 4. Load data

Click **Load Preset** in the top bar to ingest the default watchlist (SPY, GLD, TLT, BTC-USD, DXY, crude oil). Ingestion runs in the background via Celery. The heatmap populates as data arrives — refresh after ~30 seconds.

---

## Usage

1. **Search** for any ticker or FRED macro series (prefix `FRED:`) in the search box.
2. Select a **date range** and **rolling window** (30/90/180/365 days).
3. The **correlation heatmap** shows the most recent rolling Pearson correlation across all selected assets. Red = negative, white = zero, blue = positive.
4. **Click any cell** to open the pair detail panel:
   - Normalized price overlay (base 100)
   - Cross-correlation function (CCF) — shows lead/lag structure
   - Cointegration test result with plain-English interpretation

---

## Supported FRED Macro Series

| ID | Series |
|---|---|
| `FRED:DGS10` | 10-Year Treasury Yield |
| `FRED:T10Y2Y` | Yield Curve (10Y–2Y spread) |
| `FRED:CPIAUCSL` | CPI (inflation) |
| `FRED:DEXUSEU` | USD/EUR exchange rate |
| `FRED:DCOILWTICO` | WTI Crude Oil |
| `FRED:BAMLH0A0HYM2` | High Yield Credit Spread |

---

## API

FastAPI auto-generates interactive docs at [localhost:8000/docs](http://localhost:8000/docs).

Key endpoints:
- `GET /assets/search?q=spy` — search tickers
- `POST /assets/load` — enqueue ingestion jobs
- `GET /correlations/matrix?tickers=SPY,GLD&start=2022-01-01&end=2024-12-31&window=90`
- `GET /pairs/chart?a=SPY&b=GLD&start=...&end=...`
- `GET /pairs/ccf?a=SPY&b=GLD&start=...&end=...`
- `GET /pairs/cointegration?a=SPY&b=GLD&start=...&end=...`

---

## Notes

- This is an analysis tool only. No content in this app constitutes investment advice or a recommendation to buy or sell any asset.
- Data is sourced from Yahoo Finance (`yfinance`) and the FRED API — both free for personal use.
- Correlation matrix results are cached in Redis for 1 hour. Asset search results are cached for 24 hours.
