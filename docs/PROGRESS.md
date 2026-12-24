# Progress

## Status
Branch `improvements` (local, never pushed, not merged). Tasks 1-32 of `docs/ROADMAP.md` are done.
Verified 2026-12-23 at `40d331f`: 674 backend tests, 261 frontend tests, 60 Playwright E2E tests, build, production stack.
Reviewed 2026-12-23: `8d36b4d` and `7bea6f8`; nothing blocking, minor findings under Open items.
Upgrade from `main` passed at `f528b08` (same code as `40d331f`).
Since then: heatmap screen-reader label and one exchange-rate test added; 676 backend, 261 frontend, 60 E2E and the build pass (production stack and upgrade not re-run). Not re-run since: PDF pagination sweep.

Upgrade test: a `main` worktree run as project `mlupgrade` on copies of the old `market-lens-*` images, five tickers loaded, then `git checkout --detach improvements` and `up -d --build -V` without a `down`. Old rows unchanged; schema matches a fresh install; currency, T-bill Sharpe, presets, stress, lead/lag, FRED search, shared jobs, backend restart and a browser smoke test passed; no errors in the logs.

- [x] Task 1 statistics
- [x] Task 2 ingestion/backend
- [x] Task 3 frontend foundation
- [x] Task 4 frontend analytics
- [x] Task 5 tooling/docs
- [x] Task 6 lead-lag/scatter/diversification backend
- [x] Task 7 scanner/performance/scatter UI
- [x] Task 8 operability
- [x] Task 9 views and command palette
- [x] Task 10 portfolio/stress backend
- [x] Task 11 portfolio/stress UI
- [x] Task 12 CSV import
- [x] Fix wave 4: portfolio frequency and cut ends, on-demand stress benchmark, weight input, pending states, `ALLOWED_HOSTS`, stress settings in the link

Per-task implementation notes: `docs/NOTES.md`. UI rules: `docs/DESIGN.md`.

## Run and verify
- Tests: `.venv/bin/python -m pytest backend/tests -q`; `cd frontend && npm test && npm run build && npm run test:e2e`.
- Live: `docker compose -p mlverify up -d --build`, then `docker compose -p mlverify down` as soon as you finish (it holds ports 5432/6379/8000/5173 and its beat calls Yahoo/FRED).
- Snap Docker cannot see `/tmp`; put test worktrees under the home directory.
- Never `down -v` on the user's `market-lens` project. Never run plain `docker compose config`, `docker inspect` or `exec ... env`: they print the FRED key.
- No Claude/AI credit lines in commits (user rule).

## Decisions
- Lead/lag claims need a multiple-testing threshold plus a heteroskedasticity-robust test.
- Positive CCF lag = A leads B. Yield/spread series use first differences.
- Ports bind to 127.0.0.1 and unknown Host headers are refused (`BIND_ADDRESS`, `ALLOWED_HOSTS`).
- no Claude trailers in commits (github-commits skill) — user rule — none
- AssetSearch Enter fix folded into Task 4 dispatch — tiny, saves a round — verify in Task 4 review
- stopped first Task 8 run (prompt asked for plain compose config); key scan clean
- Task 9 fix (frontend) and Task 10 fix (backend) ran concurrently — disjoint dirs — cost if wrong: a mixed commit to untangle

Judgment calls (cost if wrong):
- A running ingest job is shared through a lock that expires after 300 s (after a worker crash a reload can wait on a dead job for up to 5 min; Retry is immediate).
- FRED search timeout is 8 s. Tickers show without it, but during a FRED outage Enter on a loose one-word match (`apple`) waits that long, because the word could be a FRED id.
- A FRED id typed in full ranks first (`treasury` lists `FRED:TREASURY` above the 10-year yield).
- Walk-forward uses up to five splits.
- Fix wave 4 was reviewed late, after Tasks 13-15 (later work was built on it unreviewed for a while).
- API upload without `kind` stores a price even when it replaces a rate (a script re-upload silently flips it).
- Fetched data is fresh for 12h (quotes up to 12h old until Retry).
- Daily refresh covers only tickers requested in the last 30 days (idle ones refetch on next open).
- Rate-file outlier warning at 50x the median non-zero step (subtle decimal typos pass).
- Yahoo worker concurrency is 4, `YAHOO_CONCURRENCY` (could draw 429s on much larger loads).
- The no-cookie cooldown wraps a private yfinance method (breaks silently on upgrade; version pinned).
- FRED has its own `worker-fred` service (about 215 MB more memory).
- Network errors and 502/503/504 are retried without limit (a dead backend shows loading, not an error).
- FRED prices are daily quotes only: monthly averages (`WTISPLC`) and all indexes, `FRED:SP500` included, cannot be held (use `^GSPC` or `SPY`).
- "X per Y" FRED units count as prices only for listed currencies (an unlisted one is treated as an index).
- A non-price FRED series with any value <= 0 uses first differences (and shows as a rate).
- Index points (`^N225`) and exchange rates are never converted to the base currency, only named in the notice and the printed report (a portfolio that holds them still mixes; use an ETF). Converting indices was rejected: Yahoo labels gauges such as `^VIX` the same way, so one missing from our list would be ruined silently.
- An exchange-rate jump over 5% is treated as a bad quote if after one to three days less than 10% of it is left; for a jump over 12% (log) that reverses the next day, less than 30%. A looser limit drops real moves (`BRLUSD=X`, 2008-10-07, 15% left; AUD and MXN in October 2008). Cost: smaller one-day jumps with 10-30% left are now kept, and some may be bad quotes (`JPYUSD=X` 2008-10-08, `EURUSD=X` 2008-09-08, `IDRUSD=X` 2024-12-26). One on the newest days always counts.
- A ticker without currency metadata is asked for again at most once an hour (a currency that Yahoo left out once can be missing that long; Retry is immediate).
- The T-bill rate is used as it is for returns in any currency, with a notice (a euro or yen investor's own risk-free rate would differ).
- Without a T-bill quote for part of the dates (none for over 10 days) a Sharpe ratio is blank, never computed with 0.
- After `fred:` the palette highlights nothing by default while a watchlist or preset is the top row (one more key press to choose).
- The preset holdout is one 70/30 split plus up to five walk-forward tests (either mix can still win by chance).

## Open items
- The printed Portfolio report sometimes keeps a chart at phone width (the smoke test "printable portfolio report" fails about 1 run in 12).
- The currency of an imported CSV series is not asked for, so it is not converted; the notice names it beside a series of known currency.
- The currency choice appears only when currencies mix or one is chosen; a basket in one currency can be converted with `cur=EUR` in the link.
- Converted daily figures mix closing times (Tokyo closes hours before the daily exchange rate), which affects same-day correlations and lead/lag most.
- FRED title matches rank below market results in search (position 8 for "unemployment rate").
- Scanner returns the top 25 rows (`significant_total` counts all).
- A FRED series whose metadata request keeps failing gets no `fetch_log` row: each load fetches it again, and the daily refresh skips it until it has been classified.
- Search waits for FRED as well as Yahoo: a broad word can take up to 8 s the first time.
- A Yahoo error inside a successful timezone response ends as `no_data` (chip Retry covers it).
- Aborted browser requests do not stop backend computation, but an identical request that overlaps joins it.
- A stress benchmark outside the basket has no chip; its status shows only in the heatmap card.
- With monthly data, the portfolio's start notice can name the monthly series for a gap of about a month.
- `ALLOWED_HOSTS` cannot hold IPv6 addresses (Starlette splits the Host header at the first colon).
- A ticker with no rows from the provider gets no `fetch_log` row, so every load queues it again (older behaviour; the hourly currency retry does not cover it).
- `Plot.tsx` uses the class `ml-plot-inner` on two nested elements; some cases in `test_real_moves_of_exchange_rates_are_kept` expect a drop.
- `/correlations/leadlag` is the slowest endpoint (about 1.1 s for 25 assets over 5Y when not cached), mostly in the per-lag correlations.
- 25 new assets load in about 5 s into an empty database. Databases created before Task 18 get one-year chunks for new dates at startup, but keep the weekly `price_data` chunks they already have, so writes to those dates stay slower.
- Only loads of the same ticker and the same range share a job; overlapping ranges, and the daily refresh, do not.
- Printed cards never split, so a page can end in white space (Calendar Returns splits across pages while keeping its heading with the table).
- Print, like the browser's own Ctrl+P, is laid out for the Portfolio view only.
- Walk-forward tests share one history and overlap in what they fit to, so they are not independent.
- Preset messages (what the weights were fitted to) are not kept over a reload; the weights are.

## Report for the user
- What changed: all of Tasks 1-32 below (statistics fixes, speed, new views, portfolio tools, FRED search, CSV import, accessibility pass, production setup). Details in `docs/NOTES.md`; judgment calls under Decisions.
- The branch `improvements` is not pushed and not merged.
- To upgrade a running install: `docker compose up -d --build -V`.
- Ports now bind to 127.0.0.1. For LAN access set `BIND_ADDRESS` and `ALLOWED_HOSTS`.
- The existing `market-lens` database was made with the TimescaleDB image the upgrade test used, so no older-image case applies. Its schema, read from a throwaway copy, is `price_data` only with the same columns and key as the one tested. The test did not use your data: back up before upgrading anyway.
- Test leftovers safe to remove by hand: `mlverify_pgdata` volume, `mlverify`/`mlfresh`/`mlprod` images, some unlabelled dangling volumes (check before removing; do not `docker volume prune` blindly).

## Next steps
None in flight. Merging `improvements` into `main` is the user's call.
Current work: backtesting, on branch `backtesting`. Design in `docs/BACKTESTING.md`; status and ideas
in `docs/BACKTESTING_LOG.md`.

- [x] Task 13 fresh-data skip
- [x] Task 14 rate-kind CSV imports
- [x] Task 15 brief, header, smoke tests
- [x] Exploratory QA: faster all-pairs statistics, search, outages, false "no data" messages while loading
- [x] Task 16 review fixes
- [x] Task 17 small UX items, with review fixes
- [x] Task 18 first-load speed (28.4 s to 4.7 s for 25 new assets)
- [x] Task 19 portfolio benchmark and presets
- [x] Task 20 honest preset labels
- [x] Task 21 FRED series kinds, review minors
- [x] Task 22 preset holdout, monthly returns, benchmark drawdown
- [x] Task 23 visual polish pass
- [x] Task 24 FRED search
- [x] Task 25 walk-forward holdout
- [x] Task 26 ingest dedupe
- [x] Task 27 calendar show-all, printable report, search review fixes
- [x] Review fixes for Tasks 25-27: takeover of ended jobs' locks, walk-forward test counts and frequency, printed report
- [x] Task 28 mixed currencies
- [x] Task 29 search speed and ranking
- [x] Review fixes for Task 28: bad rates at range ends and in short runs, unknown currencies, gauges, failed currency requests
- [x] Palette: a watchlist is never the default for a typed `fred:` id
- [x] Task 30 risk-free rate
- [x] Task 31 small items
- [x] Task 32 accessibility
- [x] Review fixes for Tasks 28-32: heatmap Diff, chart load failures for screen readers, 390px strips, small exchange-rate jumps, T-bill fetch lead, hourly currency retry
