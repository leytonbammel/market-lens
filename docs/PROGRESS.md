# Progress log

- [x] Task 1 statistics
- [x] Task 2 ingestion/backend
- [x] Task 3 frontend foundation
- [x] Task 4 frontend analytics
- [x] Task 5 tooling/docs

Note (Task 2): `GET /assets/jobs?ids=...` maps Celery states to `pending|running|retrying|ok|no_data|error` with sanitized `detail`; ingestion bumps Redis `ver:{ticker}` for matrix cache invalidation, and `backend/seed_demo.py` seeds deterministic SYNTHETIC data.
Note (Task 3): Frontend tokens live in `frontend/src/styles.css` (`:root[data-theme=dark|light]`) with shared `Card`/`Plot` wrappers, `useMarketStore` (`marketlens-state-v1` + URL `?t=&range=|start=&end=&w=&pair=`), centralized `useIngestion` polling, and pure helpers in `frontend/src/utils/` tested via `node --test --experimental-strip-types frontend/tests/*.test.ts`.
Note (Task 4): Analytics components (`RollingPairCard`, `CointegrationCard` spread z-score, `InsightsCard`, `AssetStatsTable`, `WatchlistsMenu`, and heatmap cluster/Δ-prior/CSV/PNG controls) consume `['rollingPair']` and `['assetStats']` query keys invalidated by `useIngestion`, persist saved watchlists under `marketlens-watchlists-v1`, and keep CSV/insight/stats/watchlist logic in `frontend/src/utils/`.
Note (Task 5): Frontend unit tests now run via Vitest (`cd frontend && npm test`, configured in `frontend/vitest.config.ts`), `Plot.tsx` lazy-loads `PlotlyChart.tsx` / `plotly.js-dist-min` to keep the initial JS bundle small, and `.github/workflows/ci.yml` runs backend pytest and frontend test/build on push and PR.
- [x] Task 6 lead-lag/scatter/diversification backend
- [x] Task 7 scanner/performance/scatter UI
- [x] Task 8 operability

Note (Task 6): `/correlations/leadlag`, `/correlations/diversification`, `/pairs/scatter` and `/assets/series` are pure functions in `services/stats.py`. Lead/lag `tested` counts pairs with enough data (significance is corrected for pairs * 2 * max_lag tests), and `lag` counts common observations, which are months when either series is monthly, so do not label it "days". `effective_bets` is null when any investable pair lacks a correlation or has fewer than 2 observations per asset; `reason` says which. `significant` needs both the z/sqrt(n) bound and a volatility-robust statistic. `/correlations/leadlag` is cached like the matrix (ticker versions + params, never with a missing ticker). `index`/`drawdown` contain nulls at non-positive prices.
Note (Task 7): Added `PerformanceCard` (price assets rebased to 100 with Drawdown toggle), `LeadLagScannerCard` (clickable rows, tested count, Bonferroni-significant filter toggle, "historical, not predictive" note, lag labeled in `obs`), `PairScatterCard` (changes scatter with OLS regression line), Diversification stat tile in `InsightsCard`, and keyboard shortcuts (`?` help modal, `/` search, `t` theme, `s` swap) with Vitest coverage in `frontend/tests/` and query invalidation in `useIngestion`.
Note (Task 8): Added restart policies, backend `/health` healthcheck, frontend `depends_on: backend (service_healthy)`, and `beat` service to `docker-compose.yml`; added multi-stage `frontend/Dockerfile` (`dev`/`build`/`prod` with `npm ci`, `.dockerignore` files, and `frontend/nginx.conf` using Docker DNS resolver + `/api` proxy and SPA fallback) and standalone `docker-compose.prod.yml` (`name: market-lens-prod`, no DB/Redis ports, no `--reload`, no bind mounts, single `beat` instance). Configured `CORS_ORIGINS` env (default `http://localhost:5173`), `GET /assets/coverage?tickers` rendered in chip tooltips with "Data as of" date, daily Celery beat `refresh_all_tickers` refetching each stored ticker's full range with staggered countdowns, raised `visibility_timeout` (86400s), and `FRED:` routing; switched Yahoo fetch to `yf.Ticker().history()` with `yf.config.debug.hide_exceptions = False` (classifying `YFTickerMissingError` as `no_data` while propagating rate-limit/network errors to retry, preserving exchange dates at midnight UTC), advisory-locked `init_db`, pinned `yfinance==1.9.0`, and softened CCF significant lead/lag wording.

- [x] Final review fixes

Note (final fixes): The ticker rule lives in `backend/routers/params.py` and `frontend/src/utils/presets.ts` (keep both in sync; never allow URL-special characters, yfinance does not escape them). `fetch_prices` clears yfinance's response cache so retries really refetch, and only known Yahoo reasons count as `no_data`. `stats.is_investable` excludes CPI and rates from Sharpe, diversification and Performance. Bump the `corr:`/`leadlag:`/`div:` cache key version when a response shape or a ticker's kind changes. The frontend coalesces post-ingestion invalidation (`utils/coalesce.ts`, 4 s plus a flush at the end), polls jobs for up to 5 minutes, and keeps previous results only for the same pair or a grown/shrunk basket (`utils/placeholder.ts`) so charts are never mislabelled.

## Handoff notes
- UI rules: `docs/DESIGN.md`. Task specs: `docs/ROADMAP.md`.
- Verify with `docker compose -p mlverify up -d --build`; tear down with `docker compose -p mlverify down` (it takes ports 5432/6379/8000/5173). Never `down -v` on the user's `market-lens` project. Never run plain `docker compose config`, `docker inspect` or `exec ... env`: they print the FRED key.
- No Claude/AI credit lines in commits (user rule). Nothing is pushed.

## Decisions
- Lead/lag claims need a multiple-testing threshold; scanner also requires a heteroskedasticity-robust test.
- Positive CCF lag = A leads B. Yield/spread series use first differences.

## Deferred / open
- FRED series verified live (DGS10 and CPIAUCSL ingest and render); nothing left to do there.
- Scanner returns the top 25 rows only (significant first; `significant_total` counts all pairs).
- Only `FRED:CPIAUCSL` is marked non-investable; other FRED index levels loaded by URL are still treated as prices.
- A Yahoo error reported inside a successful timezone response still ends as `no_data`; the chip's Retry covers it.
- An aborted browser request stops waiting, but the backend still finishes that computation.
- [x] Task 9 views and command palette
- [x] Task 10 portfolio/stress backend
- [x] Task 11 portfolio/stress UI
- [ ] Task 12 CSV import

Note (Task 9): Split the dashboard into four views (`overview`, `pair`, `scanner`, `stats`) behind a sticky WAI-ARIA tab bar (`ViewTabs.tsx`, `utils/views.ts`) docked below the sticky header via `--header-height` (`top: 0` on mobile `<= 699px`). `activeView` is persisted in `useMarketStore` (`marketlens-state-v1`) and synced to URL `view=` (`utils/urlState.ts`, `useUrlSync.ts`); `setFocusPair` switches to `pair` on any valid non-null pair selection; inactive views unmount and do not fetch (`PairChart` reads cached matrix data with `enabled=false` so `pair` never triggers `/correlations/matrix`), while `useIngestion` and `TickerChips` stay mounted at the top level. Added `PairSelectorBar.tsx`, keys `1`–`4` and `Ctrl/Cmd+K` (`utils/shortcuts.ts`), and `CommandPalette.tsx` (`utils/palette.ts` pure building/filtering/merging with live `useAssetSearch` results) with Vitest coverage in `tests/views.test.ts`, `tests/palette.test.ts`, `tests/urlState.test.ts`, and `tests/shortcuts.test.ts`.

Note (Task 10): `GET /portfolio` and `GET /correlations/stress` are pure functions in `services/stats.py` (`portfolio`, `stress_correlations`), cached like the matrix (`portfolio:v3`, `stress:v2`; the stress key includes the benchmark's version). Portfolio: weights are renormalised over usable assets; `excluded` reasons are `not_investable`, `no_data`, `non_positive_price`; `reason` is null, `no_assets` or `no_common_dates`; the history is cut to the held assets' common dates (zero weights do not cut it); risk contributions can be negative. Duplicate or blank tickers and mismatched weights are 422. `limited_by` names the asset whose start, more than 7 days after the earliest, cuts the history, or null. Stress: a stress day is one of the benchmark's largest falls, or largest rises for `FRED:BAMLH0A0HYM2` and `^VIX` (`stress_direction`), and never an unchanged day. `stress`, `calm` and `observations` are null as a whole when the benchmark cannot be split (`reason`: `too_few_stress_days`, `benchmark_no_data`, `benchmark_low_frequency`, `benchmark_constant`), and single cells are null below 20 days. `n_stress`/`n_calm` count benchmark days; use `observations` per pair. `threshold` is a log return, or a level change when `benchmark_kind` is `rate`. Monthly series are in `excluded` as `low_frequency`. Show `note` wherever the two matrices are compared.

Note (Task 11): Added the **Portfolio** view (`PortfolioView.tsx`, `utils/portfolio.ts`) as tab 5 (shortcut `5`, command palette entry, `view=portfolio`) with debounced per-asset weight inputs, Equal weight reset, persisted + URL-synced `w_p=` weights (`useMarketStore`, `utils/urlState.ts`, `useUrlSync.ts`), actual start/end/`limited_by` metadata, excluded assets with reasons, Growth of 100 / Drawdown toggle chart, and horizontal grouped Risk Contribution vs. Weight bar chart (handling negative variance shares). Added **All / Stress / Calm / Stress−Calm** regime toggle and benchmark picker to `CorrelationHeatmap.tsx` (`utils/stress.ts`) labeling direction from `stress_direction`, formatting price/rate thresholds, showing the API `note` verbatim, displaying per-pair `observations` in tooltips, and handling null matrices via `reason` and `excluded`. Added `['portfolio']` and `['stressCorrelations']` to `useIngestion` invalidation, with Vitest coverage in `tests/portfolio.test.ts`, `tests/stress.test.ts`, and updated view/shortcut/urlState/store/palette tests.
