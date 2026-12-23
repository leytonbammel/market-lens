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
- [ ] Task 8 operability

Note (Task 6): `/correlations/leadlag`, `/correlations/diversification`, `/pairs/scatter` and `/assets/series` are pure functions in `services/stats.py`. Lead/lag `tested` counts pairs with enough data (significance is corrected for pairs * 2 * max_lag tests), and `lag` counts common observations, which are months when either series is monthly, so do not label it "days". `effective_bets` is null when any price pair lacks a correlation or has fewer than 2 observations per asset. `significant` needs both the z/sqrt(n) bound and a volatility-robust statistic. `/correlations/leadlag` is cached like the matrix (ticker versions + params, never with a missing ticker). `index`/`drawdown` contain nulls at non-positive prices.
Note (Task 7): Added `PerformanceCard` (price assets rebased to 100 with Drawdown toggle), `LeadLagScannerCard` (clickable rows, tested count, Bonferroni-significant filter toggle, "historical, not predictive" note, lag labeled in `obs`), `PairScatterCard` (changes scatter with OLS regression line), Diversification stat tile in `InsightsCard`, and keyboard shortcuts (`?` help modal, `/` search, `t` theme, `s` swap) with Vitest coverage in `frontend/tests/` and query invalidation in `useIngestion`.
