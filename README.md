# MarketLens

Cross-market trend and correlation analysis for stocks, ETFs, crypto, commodities, forex, and macro indicators. Explore rolling correlations, lead-lag relationships, cointegration, and asset statistics across markets.

---

## Features

- **Focused Tabbed Views**: Sticky tab bar splits the workspace into six dedicated views — **Overview** (plain-English Summary card with clickable pairs, correlation heatmap with stress/calm regime toggle, insights, performance), **Pair** (series, rolling correlation & beta, scatter, CCF, cointegration, with inline pair switcher), **Scanner** (lead/lag scanner), **Stats** (sortable asset summary table), and **Portfolio** (custom-weighted portfolio simulation benchmark comparison, weight presets, and variance risk contributions), **Backtest** (strategies from blocks or a script, with checks of how well a result holds up). Selecting a pair anywhere switches straight to **Pair**; inactive views stay unmounted and do not fetch.
- **Correlation Heatmap**: Rolling Pearson correlation matrix across up to 25 assets with hierarchical clustering toggle, correlation vs. Δ-prior-window view, **All / Stress / Calm / Stress−Calm** benchmark regime split (showing the benchmark's adverse move direction, threshold, per-pair observations, the dates its data covers, exclusions, and selection-bias method note; the benchmark is loaded on demand, and regime and benchmark are kept in the link), keyboard-navigable cells with live readout (`role="grid"` arrow keys + Enter), **Chart / Table** view toggle, CSV export, and PNG export.
- **Pair Analytics**: Click any matrix cell, insight highlight, or scanner row to inspect:
  - **Normalized Price / Rate Overlay** (rebased to 100 for price series; raw levels for yield/spread rate series).
  - **Rolling Correlation & Beta** over the active rolling window.
  - **Return Scatter & OLS Regression** plotting changes of A against changes of B with fitted slope (β), intercept (α), and R².
  - **Cross-Correlation Function (CCF)** with 95% significance bounds and plain-English lead/lag summary (positive lag = asset A leads asset B).
  - **Engle-Granger Cointegration** with p-value, hedge ratio, mean-reversion half-life, and standardized spread z-score chart.
- **Portfolio & Cross-Market Views**:
  - **Custom-Weight Portfolio Simulation**: Debounced per-asset weight inputs with Equal weight reset, URL-shareable (`w_p=`) and persisted weights, excluded asset explanations, actual start date and `limited_by` history notice, Growth of 100 / Drawdown toggle chart, annualised return/volatility/Sharpe/max drawdown stats, and horizontal grouped Risk Contribution vs. Weight bars.
  - **Benchmark Comparison**: The portfolio's growth against a selectable benchmark (default SPY, loaded on demand, kept in the link as `bench_p=`), with beta, annualised tracking difference and annualised tracking error, all on common dates. The benchmark is drawn on both the Growth and the Drawdown chart.
  - **Calendar Returns**: Monthly and yearly returns of the portfolio beside the benchmark and their difference. Tables longer than 12 rows show the latest 12 with an explicit count and **Show all** toggle (and expand automatically when printed). Months and years that the data covers only in part are marked, and a benchmark that does not cover the same dates shows a dash.
  - **Printable Portfolio Report**: **Print report** formats the Portfolio view for paper or PDF in light colors, hides navigation chrome, expands all calendar rows and **How this is calculated** disclosures, and keeps every active data-coverage notice, in-sample warning, and holdout caveat visible.
  - **Weight Presets**: Equal weight, inverse volatility, and long-only minimum variance. The last two are fitted in-sample to the past returns of the selected range, so they flatter results over that range (labelled **Partly in-sample** when the displayed portfolio's dates or frequency differ from the fit sample, and flagged to reapply if underlying ticker data changes). Preset status survives view switches. Historical calculations, not advice; rates and macro indices get no weight.
  - **Holdout Check**: With a preset applied, the same method is refitted to the first 70% of the common returns and compared with equal weight on the remaining 30% (return, volatility, Sharpe, max drawdown). It says so when there is too little data. It is one historical split, not a forecast.
  - **Normalized Performance & Drawdown** comparing all selected price assets rebased to 100 or as peak-to-trough drawdowns.
  - **Lead/Lag Scanner** across all selected pairs showing tested pair count, Bonferroni-significance filter, and click-to-inspect rows (historical, not predictive).
  - **Asset Statistics & Automated Insights**: Sortable per-asset summary table (return, annualized volatility, Sharpe ratio, max drawdown, CSV export) and highlights (strongest positive, most negative, largest regime shift, and effective-bets diversification tile).
- **Risk-Free Rate**: Sharpe ratios in Stats, Portfolio and the holdout check assume a rate of 0, or use the 3-month US Treasury bill (`FRED:DTB3`, needs `FRED_API_KEY`) when **Risk-free rate** is set to it (kept in the link as `rf=tbill`). Every label and the CSV export name the rate used. It is a US dollar rate: a notice names returns in other currencies.
- **Mixed Currencies**: Each ticker's currency is stored when it is loaded. When the basket or its benchmark mixes currencies, a notice above every view says so, and **Show in** converts all prices to one currency (12 to choose from, kept in the link as `cur=`) with Yahoo's daily exchange rates. Pence and cents are handled. Interest rates, index points, exchange rates and imported series are not converted; the notice and the printed report name those that a portfolio can hold, and an index such as `^N225` keeps its returns in its own currency. The notice also names a series whose currency is not known (`^STOXX50E`, CSV imports) when it is compared with others.
- **CSV Import**: Bring your own series from a `date,value` file (at most 1 MB and 10,000 rows, ISO dates, plain numbers). The dialog checks the file on the server, lists bad rows by line number, and previews the data before storing it as `CSV:<name>`. Mark each series as a **price** (percentage returns) or as a **rate or spread** (changes in level, not rebased, left out of Performance and Portfolio); a file with a value at or below zero is pre-selected as a rate. Imported series work in every view, stay on your own server, and are never fetched or refreshed from a data provider.
- **Workflow & Accessibility**: Themed presets (Cross-Asset, US Sectors, Crypto, Macro, Global Equities), saved watchlists (`localStorage`, including custom portfolio weights), URL-shareable state (including `view=` and `w_p=`), command palette (`Ctrl/Cmd+K` to add assets, apply presets, switch views, toggle theme, or copy link), keyboard shortcuts (`1`–`6` views, `/` search, `t` theme, `s` swap, `?` help), WAI-ARIA tablist arrow-key navigation, keyboard-accessible heatmap grid cells, accessible text summaries and expandable data table alternatives for every chart, automated `@axe-core/playwright` checks across all views in both themes, section jump links on long views (Portfolio, Pair, and narrow Overview), collapsible **How this is calculated** disclosures for secondary methodology (keeping all active warnings visible), background Celery ingestion with per-ticker job status and automatic capped-backoff retries during transient backend outages, compact responsive layout at 390px, light/dark theme, and lazy-loaded Plotly charts.
- **Backtest**: Test a strategy on the selected assets: build it from blocks or write it in a small Python-like script language, change its parameters with sliders, and see its value, falls, trades and months next to simply holding the same assets. Includes costs, slippage, stops, short positions, monthly deposits and an out-of-sample part, plus checks of whether a result holds up. Scripts are interpreted by a whitelist, never executed, and cannot look ahead. See [docs/BACKTESTING.md](docs/BACKTESTING.md)

---

## Setup

### 1. Configure environment

```bash
cp .env.example .env
```

`.env.example` provides the default Docker Compose `DATABASE_URL`, `REDIS_URL`, and `CORS_ORIGINS` (`http://localhost:5173`, comma-separated for multiple origins). To ingest `FRED:*` macro series, register for a free API key at [fred.stlouisfed.org](https://fred.stlouisfed.org/docs/api/api_key.html) and set `FRED_API_KEY` in `.env`. (Yahoo Finance tickers work without a FRED key.)

### 2. Start the stack

```bash
docker compose up --build
```

To upgrade after pulling a new version, rebuild and replace the containers. `-V` renews the frontend's `node_modules`, which would otherwise keep the old packages; the database is kept:

```bash
docker compose up -d --build -V
```

This starts:
- **TimescaleDB** on port `5432` — time-series price storage
- **Redis** on port `6379` — response cache and Celery broker
- **Backend** on [localhost:8000](http://localhost:8000) — FastAPI service
- **Worker** — Celery worker for Yahoo downloads, four at a time (`YAHOO_CONCURRENCY` in `.env` changes this; lower it if Yahoo answers 429)
- **Worker-fred** — Celery worker for FRED series, so they never wait for Yahoo
- **Beat** — Celery Beat scheduler for daily full-range refresh of tickers requested in the last 30 days (staggered per ticker)
- **Frontend** on [localhost:5173](http://localhost:5173) — React + Vite app

### Production deployment

To run the production stack (static Vite build served by nginx with `/api` proxying to FastAPI, no exposed DB/Redis ports, no `--reload`, no bind mounts, and a single Beat instance):

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

By default nginx listens on port `80` (override with `FRONTEND_PORT=8080`). Set `CORS_ORIGINS` in `.env` to your public origin if calling the API directly from another origin (`*` is ignored). Like the development stack, it is reachable from this computer only until you follow the next section.

> **Note**: `docker-compose.prod.yml` uses its own Compose project name (`market-lens-prod`) and isolated `pgdata` volume, so it starts with an empty database. Load assets from the UI or seed synthetic demo data with `docker compose -f docker-compose.prod.yml exec backend python seed_demo.py`.

### Access from other computers

Both stacks publish their ports on `127.0.0.1`, and the API refuses requests whose `Host` header it does not know, which blocks DNS rebinding attacks from websites. **There is no login**, so anyone who can open the app can also load data and change imported series. To allow a network you trust, set these in `.env` and run `up -d` again:

```bash
BIND_ADDRESS=0.0.0.0                     # publish the web app on every interface
ALLOWED_HOSTS=192.168.1.20,lens.example  # names or addresses typed in the browser
```

- The production nginx passes the browser's host on to the API, so `ALLOWED_HOSTS` must contain it. Otherwise the page loads but every request is refused, and the app says which name to add. Entries that cannot be used (such as `lens.*`) are skipped with a warning in the backend log; `*.example.com` allows subdomains. A `*.` entry needs a domain you control: `*.com` is refused, but shared suffixes with several labels (`*.co.uk`, `*.github.io`) are not recognised, and would let any website under them reach the API. Only `*.local`, `*.lan`, `*.internal` and `*.home.arpa` may stand without a domain.
- The development server checks hosts itself: IP addresses work with `BIND_ADDRESS` alone, other names also need Vite's `server.allowedHosts`.
- The database, Redis and the development API port stay on `127.0.0.1`. Behind a reverse proxy on the same computer, leave `BIND_ADDRESS` alone and set only `ALLOWED_HOSTS`.

### 3. Load data (live or synthetic demo)

- **Live data**: Open [localhost:5173](http://localhost:5173) and choose a preset (or search for tickers / `FRED:` series). Ingestion runs asynchronously via Celery and updates the UI as jobs complete.
- **Offline / deterministic synthetic demo data**: Seed 3 years of deterministic synthetic series (`SPY`, `GLD`, `TLT`, `BTC-USD`, `DX-Y.NYB`, `CL=F`, `FRED:DGS10`) without external API calls:

```bash
docker compose exec backend python seed_demo.py
```

> **Note**: Selecting tickers in the UI automatically triggers live background ingestion for the requested date range. When online, fetched rows overwrite or mix with any seeded synthetic rows; when offline, already-seeded series still render, while the background ingestion jobs report errors in the ticker chips.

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

These always appear in search. With `FRED_API_KEY` set, search also finds every other FRED series by title or id (`unemployment`, `UNRATE`); start with `fred:` to search FRED only. If FRED does not answer, search offers just these six. Series with ids over 20 characters are not supported.

---

## API

FastAPI serves interactive OpenAPI docs at [localhost:8000/docs](http://localhost:8000/docs).

| Method & Path | Description |
|---|---|
| `GET /health` | Health check |
| `GET /assets/search?q=spy` | Search Yahoo Finance tickers and, with `FRED_API_KEY` set, all FRED series. `fred=false` answers without waiting for FRED, with its six built-in series only |
| `POST /assets/load` | Enqueue background ingestion jobs for 1–25 tickers (`force=true` bypasses the 12-hour fresh-data skip; fresh tickers are returned under `fresh`). A ticker and range already being fetched returns the running job, unless `force=true` |
| `GET /assets/jobs?ids=a,b` | Poll Celery ingestion job states (`pending`, `running`, `retrying`, `ok`, `no_data`, `error`) |
| `GET /assets/stats?tickers=...&start=...&end=...` | Per-asset return, volatility, Sharpe ratio, and max drawdown stats |
| `GET /assets/series?tickers=...&start=...&end=...` | Per-asset series rebased to 100 with drawdown (raw level for rates) |
| `GET /assets/coverage?tickers=...` | Stored date range and row count (`first`, `last`, `rows`) per ticker |
| `GET /assets/currencies?tickers=...&base=USD` | What each ticker is quoted in (`unit`, such as `GBp`, and `currency`, null when not known and for volatility or dollar indices and exchange rates), whether the known currencies are `mixed`, why a series is never converted (`reason`: `not_a_price`, `index`, `gauge`, `exchange_rate` or `unknown`), and the exchange rates to load for `base` (`fx_tickers`) |
| `GET /assets/upload` | List imported series with their date range, row count and kind |
| `POST /assets/upload` | Store a CSV (multipart `file`, `name`, and optional `kind`: `price`, the default, or `rate`) as `CSV:<name>`, replacing any earlier series of that name |
| `POST /assets/upload/preview` | Check a CSV (multipart `file`) and return its summary, suggested kind, and first and last rows, storing nothing |
| `DELETE /assets/upload/{name}` | Delete an imported series |
| `GET /correlations/leadlag?tickers=...&start=...&end=...&max_lag=10` | Strongest lagged correlation per pair, with a Bonferroni-corrected significance flag and a `significant_total` over all pairs |
| `GET /correlations/diversification?tickers=...&start=...&end=...&window=90` | Average correlation and effective number of independent bets across investable assets (`reason` explains a null `effective_bets`) |
| `GET /correlations/stress?tickers=...&start=...&end=...&benchmark=SPY` | Correlations on the benchmark's worst decile of days against all other days, with a `note` on the bias of such splits (`reason` explains null matrices; `benchmark_first`/`benchmark_last` are the dates its data covers) |
| `GET /portfolio?tickers=...&weights=...&start=...&end=...&benchmark=SPY` | Growth of 100, drawdown, annualised statistics and risk contributions of a mix of investable assets, rebalanced every period. The period (`frequency`) is a day, or that of the slowest held asset (`frequency_limited_by`); `limited_by` and `end_limited_by` name an asset that cuts the start or end by over a week. `benchmark` holds beta, tracking difference and tracking error on common dates (its `reason` explains null values), and its own `drawdown`; `calendar_returns` (here and in `benchmark`) lists `monthly` and `yearly` returns with their dates and a `partial` flag, and the benchmark's rows also give the `portfolio_return` between their dates; `data_version` is a short hash of the basket's in-range data and series kinds |
| `GET /portfolio/preset?tickers=...&method=min_variance&start=...&end=...` | In-sample weights from past returns on common dates; `method` is `inverse_volatility` or `min_variance` (long-only). `excluded` lists assets left out, `reason` explains empty weights, `holdout` holds the result of the method on the last 30% of returns after fitting it to the first 70%, beside equal weight (its own `reason` says why there is none), `holdout.walk_forward` repeats that test over up to five later periods and counts how often the preset beat equal weight, and `data_version` matches `/portfolio` while the basket's stored data is unchanged |
| `GET /correlations/matrix?tickers=...&start=...&end=...&window=90` | Rolling correlation matrix, prior-window changes, observation counts, and clustered order |
| `GET /pairs/chart?a=...&b=...&start=...&end=...` | Aligned pair series (base-100 for prices, raw level for rates) |
| `GET /pairs/ccf?a=...&b=...&start=...&end=...&max_lag=30` | Cross-correlation function with significance bound and peak lag |
| `GET /pairs/rolling?a=...&b=...&start=...&end=...&window=90` | Rolling Pearson correlation and beta time series |
| `GET /pairs/scatter?a=...&b=...&start=...&end=...` | Changes of A against changes of B with regression beta, alpha, and R² |
| `GET /pairs/cointegration?a=...&b=...&start=...&end=...` | Engle-Granger test, hedge ratio, half-life, and spread z-score |
| `GET /macro/series?series_id=...&start=...&end=...` | Fetch a FRED macro series directly |
| `POST /backtest` | Run a strategy script over past prices: value, weights, trades, statistics, comparison with holding, out-of-sample split and diagnostics. Body: `tickers`, `script`, `params`, `start`, `end`, `settings`, `benchmark`, `base`, `rf`. A test that cannot run answers 200 with a `reason` |
| `POST /backtest/check` | Check a script without data: its first mistake with line and column, or its parameters and the series it needs |
| `POST /backtest/blocks` | A script as blocks of the strategy builder, or why blocks cannot express it; scripts with equal `mark` ask for the same |
| `POST /backtest/sweep` | As `/backtest` with `grid`: every combination of up to two parameters (144 at most), how likely the best is overfitted, and a walk-forward test |
| `POST /backtest/stress` | The same strategy with other costs, delays and periods, and without each asset |

`/assets/stats`, `/portfolio` and `/portfolio/preset` take an optional `rf=tbill`: Sharpe ratios are then over the 3-month US T-bill. Load `FRED:DTB3` for the same range first. `risk_free` beside each ratio holds the yearly `rate` used, null (as is the ratio) when it is not known; without `rf`, `risk_free` is null and the rate is 0.

The `stats`, `series`, `correlations`, `pairs` and `portfolio` endpoints take an optional `base` (such as `base=USD`) that converts prices to that currency. Load the `fx_tickers` from `/assets/currencies` first: an asset without exchange rates is treated as having no data.

Uploads and deletes need an `X-Requested-With` header (any value), which stops other websites from posting forms to a local server:

```bash
curl -H 'X-Requested-With: curl' -F name=my_fund -F file=@fund.csv localhost:8000/assets/upload
```

---

## Development & Testing

### Backend (Python 3.12)

Backend tests require no database, Redis, or network access:

```bash
python3 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt -r backend/requirements-dev.txt
.venv/bin/python -m pytest backend/tests -q
```

### Frontend (React 18 + TypeScript + Vite 5 + Vitest + Playwright)

```bash
cd frontend
npm ci
npm test        # Run Vitest unit tests once
npm run build   # Type-check and build production bundle
npm run test:e2e # Run Playwright browser & axe accessibility tests against vite preview and the dev server (mocked /api)
npm run dev     # Start local Vite dev server
```

---

## Notes

- This is an analysis tool only. Nothing in this application constitutes investment advice or a recommendation regarding any asset.
- Live market data is sourced from Yahoo Finance (`yfinance`) and the FRED API.
- Matrix, lead/lag, diversification, stress and portfolio responses are cached in Redis for an hour with per-ticker version keys invalidated on ingestion; responses with missing tickers are not cached.
- Provider fetches are tracked in `fetch_log`: reloads within 12 hours whose requested range is already covered return under `fresh` without re-querying providers (chip Retry buttons send `force: true`), and the daily refresh only refetches tickers requested in the last 30 days. After an upgrade from an earlier database, the daily refresh starts covering a ticker once it has been loaded once.
- In Calendar Returns, the last month or year is marked partial while its last weekday has no value. Only US market holidays are allowed for (Good Friday and Memorial Day), so a holiday on another country's exchange can leave a finished period marked partial until the next period has data.
- Converted prices use the latest daily exchange rate on or before each date, at most 7 days old, and jumps over 5% in Yahoo's rates that return almost exactly to the old level within three days, or for jumps over 12% mostly reverse the next day, are dropped as bad quotes. Rates from up to a week after the range are read only to recognise them. Exchanges close at other hours than the currency market, so converted daily moves can be off by part of a day. A converted history cannot start before Yahoo's exchange rates do.
- An imported CSV series marked as a price skips returns at values at or below zero, and portfolios exclude it if it has any. To change the type of a stored series, import its file again under the same name. The API has no user accounts, so anyone who can reach it can read, replace or delete imported series.
- Sharpe is (annualised return − risk-free rate) / annualised volatility. The T-bill rate is rolled over every calendar day between the first and last date of the return, at the latest quote on or before each day (at most 10 days old), converted from FRED's bank discount (360-day year) to an effective yearly yield. So each row, portfolio and holdout part has the rate of its own dates. The rate is never converted to another currency.
- FRED series are classified by the units and frequency FRED reports, stored when a series is fetched. Percentages (yields, spreads, `FRED:UNRATE`) are rates and use first differences, as do `^TNX`, `^FVX`, `^TYX` and `^IRX`. Daily quotes for one unit of something (`FRED:DEXUSEU`, `FRED:DCOILWTICO`) are prices. Everything else (`FRED:CPIAUCSL`, `FRED:M2SL`, `FRED:SP500`, monthly average prices) is an index or level nobody can hold: it is included in correlations but not in Sharpe ratios, performance, diversification or portfolios. Until its metadata is stored, a series other than the six listed above counts as such a level.
