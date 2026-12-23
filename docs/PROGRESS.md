# Progress log

- [ ] Task 1 statistics
- [x] Task 2 ingestion/backend
- [x] Task 3 frontend foundation
- [x] Task 4 frontend analytics
- [x] Task 5 tooling/docs

Note (Task 2): `GET /assets/jobs?ids=...` maps Celery states to `pending|running|ok|no_data|error` with sanitized `detail`; ingestion bumps Redis `ver:{ticker}` for matrix cache invalidation, and `backend/seed_demo.py` seeds deterministic SYNTHETIC data.
Note (Task 3): Frontend tokens live in `frontend/src/styles.css` (`:root[data-theme=dark|light]`) with shared `Card`/`Plot` wrappers, `useMarketStore` (`marketlens-state-v1` + URL `?t=&range=|start=&end=&w=&pair=`), centralized `useIngestion` polling, and pure helpers in `frontend/src/utils/` tested via `node --test --experimental-strip-types frontend/tests/*.test.ts`.
Note (Task 4): Analytics components (`RollingPairCard`, `CointegrationCard` spread z-score, `InsightsCard`, `AssetStatsTable`, `WatchlistsMenu`, and heatmap cluster/Δ-prior/CSV/PNG controls) consume `['rollingPair']` and `['assetStats']` query keys invalidated by `useIngestion`, persist saved watchlists under `marketlens-watchlists-v1`, and keep CSV/insight/stats/watchlist logic in `frontend/src/utils/`.
Note (Task 5): Frontend unit tests now run via Vitest (`cd frontend && npm test`, configured in `frontend/vitest.config.ts`), `Plot.tsx` lazy-loads `PlotlyChart.tsx` / `plotly.js-dist-min` to keep the initial JS bundle small, and `.github/workflows/ci.yml` runs backend pytest and frontend test/build on push and PR.
- [x] Task 6 lead-lag/scatter/diversification backend
- [x] Task 7 scanner/performance/scatter UI
- [x] Task 8 operability

Note (Task 6): `/correlations/leadlag`, `/correlations/diversification`, `/pairs/scatter` and `/assets/series` are pure functions in `services/stats.py`. Lead/lag `tested` counts pairs with enough data (significance is corrected for pairs * 2 * max_lag tests), and `lag` counts common observations, which are months when either series is monthly, so do not label it "days". `effective_bets` is null when any price pair lacks a correlation or has fewer than 2 observations per asset. `significant` needs both the z/sqrt(n) bound and a volatility-robust statistic. `/correlations/leadlag` is cached like the matrix (ticker versions + params, never with a missing ticker). `index`/`drawdown` contain nulls at non-positive prices.
Note (Task 7): Added `PerformanceCard` (price assets rebased to 100 with Drawdown toggle), `LeadLagScannerCard` (clickable rows, tested count, Bonferroni-significant filter toggle, "historical, not predictive" note, lag labeled in `obs`), `PairScatterCard` (changes scatter with OLS regression line), Diversification stat tile in `InsightsCard`, and keyboard shortcuts (`?` help modal, `/` search, `t` theme, `s` swap) with Vitest coverage in `frontend/tests/` and query invalidation in `useIngestion`.
Note (Task 8): Added restart policies, backend `/health` healthcheck, frontend `depends_on: backend (service_healthy)`, and `beat` service to `docker-compose.yml`; added multi-stage `frontend/Dockerfile` (`dev`/`build`/`prod` with `npm ci`, `.dockerignore` files, and `frontend/nginx.conf` using Docker DNS resolver + `/api` proxy and SPA fallback) and standalone `docker-compose.prod.yml` (`name: market-lens-prod`, no DB/Redis ports, no `--reload`, no bind mounts, single `beat` instance). Configured `CORS_ORIGINS` env (default `http://localhost:5173`), `GET /assets/coverage?tickers` rendered in chip tooltips with "Data as of" date, daily Celery beat `refresh_all_tickers` refetching each stored ticker's full range with staggered countdowns, raised `visibility_timeout` (86400s), and `FRED:` routing; switched Yahoo fetch to `yf.Ticker().history()` with `yf.config.debug.hide_exceptions = False` (classifying `YFTickerMissingError` as `no_data` while propagating rate-limit/network errors to retry, preserving exchange dates at midnight UTC), advisory-locked `init_db`, pinned `yfinance==1.9.0`, and softened CCF significant lead/lag wording.

## Handoff notes
- UI rules: `docs/DESIGN.md`. Task specs: `docs/ROADMAP.md`.
- Verify with `docker compose -p mlverify up -d --build`; tear down with `docker compose -p mlverify down` (it takes ports 5432/6379/8000/5173). Never `down -v` on the user's `market-lens` project. Never run plain `docker compose config`, `docker inspect` or `exec ... env`: they print the FRED key.
- No Claude/AI credit lines in commits (user rule). Nothing is pushed.

## Decisions
- Lead/lag claims need a multiple-testing threshold; scanner also requires a heteroskedasticity-robust test.
- Positive CCF lag = A leads B. Yield/spread series use first differences.

## Deferred / open
- FRED series not yet checked live in the browser.
- Scanner returns top 25 rows only.
