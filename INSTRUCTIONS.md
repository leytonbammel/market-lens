# MarketLens — Implementation Spec

A cross-market trend and association analysis web app for investigating correlations, lead-lag relationships, and regime changes across stocks, ETFs, crypto, commodities, forex, and macro indicators.

---

## Stack (locked in — do not deviate)

| Layer | Choice | Reason |
|---|---|---|
| Frontend | React + TypeScript | Component model fits the multi-panel dashboard |
| Charts | Plotly.js | Financial chart conventions, heatmap support |
| Frontend state | Zustand | Lightweight, no boilerplate |
| Data fetching | React Query (TanStack Query) | Caching + background refresh |
| API | FastAPI (Python) | Async, fast, auto OpenAPI docs |
| Compute | pandas + statsmodels + numpy | Rolling correlations, CCF, cointegration |
| Task queue | Celery + Redis | Async ingestion, scheduled precompute |
| Database | TimescaleDB (PostgreSQL extension) | Time-series performance, SQL joins |
| Cache | Redis | Computed correlation matrix cache |
| Data sources | `yfinance` + FRED API | Free, sufficient for MVP |
| Containerization | Docker Compose | Local dev parity |

---

## Target Users

Retail traders, independent quant researchers, and portfolio managers who want to explore cross-market correlations without paying for Bloomberg.

---

## File Structure

```
marketlens/
├── docker-compose.yml
├── .env.example
├── backend/
│   ├── Dockerfile
│   ├── requirements.txt
│   ├── main.py                  # FastAPI app entrypoint
│   ├── routers/
│   │   ├── assets.py            # GET /assets/search
│   │   ├── correlations.py      # GET /correlations/matrix
│   │   ├── pairs.py             # GET /pairs/chart, GET /pairs/ccf
│   │   └── macro.py             # GET /macro/series
│   ├── services/
│   │   ├── data_fetch.py        # yfinance + FRED fetch logic
│   │   ├── correlation.py       # Rolling correlation, CCF, cointegration
│   │   └── cache.py             # Redis get/set helpers
│   ├── workers/
│   │   ├── celery_app.py        # Celery config
│   │   └── tasks.py             # Ingestion + precompute tasks
│   └── db/
│       ├── models.py            # SQLAlchemy models
│       └── timescale.py         # DB connection + hypertable setup
├── frontend/
│   ├── Dockerfile
│   ├── package.json
│   ├── vite.config.ts
│   └── src/
│       ├── main.tsx
│       ├── App.tsx
│       ├── store/
│       │   └── useMarketStore.ts     # Zustand: selected assets, date range, window
│       ├── api/
│       │   └── marketApi.ts          # React Query hooks wrapping fetch calls
│       ├── components/
│       │   ├── AssetSearch.tsx       # Combobox to add assets to workspace
│       │   ├── CorrelationHeatmap.tsx # Plotly heatmap of rolling correlation matrix
│       │   ├── PairChart.tsx         # Dual-axis normalized price overlay
│       │   ├── CCFChart.tsx          # Cross-correlation function bar chart
│       │   ├── DateRangePicker.tsx   # Start/end date selector
│       │   └── WindowSelector.tsx    # Rolling window: 30/90/180/365d
│       └── pages/
│           └── Dashboard.tsx         # Main layout composing all components
```

---

## Implementation Phases

### Phase 1 — Foundation (do this first)

1. Create `marketlens/` root directory and initialize git.
2. Write `docker-compose.yml` with services: `db` (TimescaleDB), `redis`, `backend`, `worker`, `frontend`.
3. Write `.env.example` with: `DATABASE_URL`, `REDIS_URL`, `FRED_API_KEY` (get free key at fred.stlouisfed.org).
4. Backend: Set up `requirements.txt` — include `fastapi`, `uvicorn`, `sqlalchemy`, `asyncpg`, `pandas`, `numpy`, `statsmodels`, `yfinance`, `celery`, `redis`, `httpx`, `python-dotenv`.
5. Backend: Write `db/timescale.py` — connect via SQLAlchemy async engine, create `price_data` hypertable with columns: `(ticker TEXT, ts TIMESTAMPTZ, close FLOAT, volume BIGINT)`. Call `SELECT create_hypertable(...)` on first run.
6. Frontend: Scaffold with `npm create vite@latest frontend -- --template react-ts`. Install: `plotly.js`, `react-plotly.js`, `@tanstack/react-query`, `zustand`, `date-fns`.
7. Verify Docker Compose boots cleanly with no errors before continuing.

### Phase 2 — Data Ingestion

8. Write `services/data_fetch.py`:
   - `fetch_prices(ticker: str, start: date, end: date) -> pd.DataFrame` using `yfinance.download()`. Return df with `ts`, `close`, `volume`.
   - `fetch_fred_series(series_id: str, start: date, end: date) -> pd.DataFrame` using FRED REST API (`https://api.stlouisfed.org/fred/series/observations`). Treat FRED series like tickers.
   - Both functions must handle missing data by forward-filling up to 5 days, then dropping.
9. Write `workers/tasks.py`:
   - `ingest_ticker(ticker, start, end)`: Celery task that calls `fetch_prices`, upserts into TimescaleDB.
   - `ingest_fred(series_id, start, end)`: Same for FRED data.
10. Write `routers/assets.py`:
    - `GET /assets/search?q={query}` — search `yfinance`'s info API by symbol prefix. Return `[{ticker, name, type}]`. Cache results in Redis for 24h.
    - `POST /assets/load` — body: `{tickers: [...], start, end}`. Enqueues Celery ingestion tasks, returns job IDs.

### Phase 3 — Correlation Compute

11. Write `services/correlation.py`:
    - `rolling_correlation_matrix(tickers: list[str], start: date, end: date, window: int) -> dict`:
      - Load price series from TimescaleDB for all tickers.
      - Compute daily log returns.
      - Compute rolling Pearson correlation with `pd.DataFrame.rolling(window).corr()`.
      - Return the most recent window's matrix as `{ticker_a: {ticker_b: float}}`.
    - `cross_correlation_function(ticker_a: str, ticker_b: str, start: date, end: date, max_lag: int = 30) -> list[{lag: int, corr: float}]`:
      - Compute CCF using `statsmodels.tsa.stattools.ccf`. Return lags -max_lag to +max_lag.
    - `cointegration_test(ticker_a, ticker_b, start, end) -> {is_cointegrated: bool, p_value: float, interpretation: str}`:
      - Use `statsmodels.tsa.stattools.coint`. Interpret result in plain English in the `interpretation` field.
12. Write `routers/correlations.py`:
    - `GET /correlations/matrix?tickers=A,B,C&start=...&end=...&window=90` — call `rolling_correlation_matrix`, cache result in Redis with TTL 1h. Return matrix JSON.
13. Write `routers/pairs.py`:
    - `GET /pairs/chart?a=SPY&b=GLD&start=...&end=...` — return two normalized (base 100) price series as `{dates: [...], a: [...], b: [...]}`.
    - `GET /pairs/ccf?a=...&b=...&start=...&end=...&max_lag=30` — return CCF array.
    - `GET /pairs/cointegration?a=...&b=...&start=...&end=...` — return cointegration result.

### Phase 4 — Frontend Dashboard

14. Write `store/useMarketStore.ts` — Zustand store with:
    - `selectedTickers: string[]`, `addTicker`, `removeTicker`
    - `dateRange: {start, end}`, `setDateRange`
    - `window: number` (rolling window days), `setWindow`
    - `focusPair: {a, b} | null`, `setFocusPair`
15. Write `api/marketApi.ts` — React Query hooks:
    - `useCorrelationMatrix(tickers, start, end, window)`
    - `usePairChart(a, b, start, end)`
    - `useCCF(a, b, start, end, maxLag)`
    - `useCointegration(a, b, start, end)`
    - `useAssetSearch(query)`
16. Write `components/AssetSearch.tsx`:
    - Debounced text input calling `useAssetSearch`.
    - Dropdown shows ticker + company name + type badge (stock/ETF/crypto/macro).
    - On select: calls `POST /assets/load` then adds to store.
17. Write `components/CorrelationHeatmap.tsx`:
    - Plotly heatmap (`type: 'heatmap'`) with colorscale `RdBu` (red = -1, white = 0, blue = 1).
    - Cells are clickable: clicking a cell sets `focusPair` in the store to that (row, col) pair.
    - Show actual correlation value as text annotation in each cell.
18. Write `components/PairChart.tsx`:
    - Dual y-axis Plotly chart showing two normalized price series.
    - Triggered when `focusPair` is set.
    - Show asset names in legend. Show correlation coefficient in chart title.
19. Write `components/CCFChart.tsx`:
    - Plotly bar chart of CCF values by lag.
    - Color bars green if positive, red if negative.
    - Add dashed horizontal lines at ±1.96/√n (95% significance bounds).
    - Add a text annotation: "positive lags = A leads B".
20. Write `pages/Dashboard.tsx` — layout:
    - Top bar: `AssetSearch` + `DateRangePicker` + `WindowSelector`.
    - Main panel (left 60%): `CorrelationHeatmap`.
    - Side panel (right 40%): `PairChart` + `CCFChart` + cointegration result card (shown when `focusPair` is set).
21. Add a "Built-in presets" button that loads a default watchlist: `["SPY", "GLD", "TLT", "BTC-USD", "DX-Y.NYB", "CL=F"]` covering equities, bonds, gold, crypto, dollar index, and crude oil. This gives new users an instant demo.

### Phase 5 — Polish & Validation

22. Add loading skeletons to heatmap and charts while data fetches.
23. Add error boundary with a "Retry" button on data fetch failures.
24. Ensure the app is usable at 1280×800 minimum viewport. No horizontal scroll on dashboard.
25. Write a `README.md` with: setup steps (`docker compose up`), how to get a FRED API key, and a one-paragraph description of what the app does.
26. Smoke test the full flow: add the default preset, confirm heatmap renders, click a cell, confirm pair chart and CCF render, check cointegration result appears.

---

## Key Constraints

- **No implied trading signals.** Do not add language like "buy", "sell", or "opportunity" anywhere in the UI. This is an analysis tool, not a recommendation engine.
- **Free data only for MVP.** Do not add Polygon.io or any paid data source until the MVP is validated.
- **Cache aggressively.** Every correlation matrix result must be cached in Redis. TimescaleDB reads are fast but correlation compute over long windows is not.
- **No authentication in MVP.** Single-user local deployment. Do not add auth until explicitly requested.
- **Cointegration results must include a plain-English interpretation string.** Users are not statisticians.

---

## FRED Macro Series to Support (hardcode these as searchable "tickers")

| Series ID | Description |
|---|---|
| `FRED:DGS10` | 10-Year Treasury Yield |
| `FRED:T10Y2Y` | Yield Curve (10Y-2Y spread) |
| `FRED:CPIAUCSL` | CPI (inflation) |
| `FRED:DEXUSEU` | USD/EUR exchange rate |
| `FRED:DCOILWTICO` | WTI Crude Oil |
| `FRED:BAMLH0A0HYM2` | High Yield Credit Spread |

Prefix FRED series with `FRED:` in the asset search to distinguish from equity tickers.
