# MarketLens improvement roadmap

For the next agent: read `docs/PROGRESS.md` first (what is done, what is next).
Work on branch `improvements`. Never push. Never run `docker compose down -v`.
Verification stack must use its own compose project (`-p mlverify`) so the user's data volume is untouched.
`.env` holds a real FRED key: never print it or hand it to an external model.

## Global Constraints
- Analysis tool only: no investment advice wording (no "buy"/"sell" signals).
- Python 3.12, FastAPI, pandas 2.2, statsmodels 0.14. React 18 + TS + Vite 5, Plotly.
- Backend tests: `backend/tests/`, run with `.venv/bin/python -m pytest backend/tests -q` from repo root. Tests need no database, Redis or network.
- Frontend must pass `npm run build` in `frontend/`.
- All API responses are JSON-safe: never NaN/Infinity, use null.

### Task 1: Correct statistics engine
Known bugs (confirm each with a failing test first):
1. CCF direction is reversed: statsmodels `ccf(a,b)[k]` correlates a[t+k] with b[t], but the UI says positive lag = A leads B. Contract: **positive lag = A leads B** (corr(a[t], b[t+lag])). Test with b = a.shift(3) => peak at +3.
2. Matrix forward-fills equities over crypto weekends (fake zero returns); CCF computes returns before dropna (loses Mondays). Always align a pair on common dates first, then compute changes.
3. Log returns / base-100 break on yields and spreads (T10Y2Y crosses zero). Kind "rate" (FRED:DGS10, FRED:T10Y2Y, FRED:BAMLH0A0HYM2) uses first differences. Price series with non-positive values (CL=F, April 2020) mask those points so no return spans them.
4. Low-frequency series (median gap > 5 days, e.g. monthly CPI): resample both sides to that period (last value per period) before aligning.
5. Short ranges give a silent blank matrix.

Put pure functions (DataFrame/Series in, dicts out; no I/O) in `backend/services/stats.py`; `services/correlation.py` only loads and calls them. Run them off the event loop (`asyncio.to_thread`). Router date params typed `date` (bad input => 422).
Rolling window = last `window` common change observations; min_periods = max(int(window*0.7), 10); if fewer observations than min_periods but >= 10, use what exists; else null.

API contract (frontend depends on these exact shapes):
- `GET /correlations/matrix?tickers&start&end&window` (max 25 tickers, dedupe, preserve order) =>
  `{"tickers":[...with data], "missing":[...no data], "window":n, "matrix":{a:{b:float|null}}, "observations":{a:{b:int}}, "changes":{a:{b:float|null}}, "order":[tickers clustered by hierarchical average linkage on 1-rho (scipy)]}`
  `changes` = current window rho minus rho of the immediately preceding window.
- `GET /pairs/chart?a&b&start&end` => `{"dates":[],"a":[],"b":[],"a_kind":"price|rate","b_kind":...}`; only common dates; price = rebased to 100 at first common positive value, rate = raw level.
- `GET /pairs/ccf?a&b&start&end&max_lag` => `{"lags":[{"lag","corr"}] for -max_lag..+max_lag, "n", "bound": 1.96/sqrt(n)|null, "best":{"lag","corr"}|null}` (best = max |corr|).
- `GET /pairs/rolling?a&b&start&end&window` => `{"dates":[],"corr":[],"beta":[]}` (beta of A on B; only dates where defined).
- `GET /pairs/cointegration?a&b&start&end` => `{"is_cointegrated":bool,"p_value":float|null,"interpretation":str,"hedge_ratio":float|null,"intercept":float|null,"half_life":float|null,"spread":{"dates":[],"z":[]}}`. Engle-Granger on log prices (raw levels for rate series); spread = y_a - (intercept + hedge*y_b), z = standardised; half_life in observations from AR(1), null if not mean-reverting.
- `GET /assets/stats?tickers&start&end` => `[{"ticker","kind","observations","start","end","last","total_return","ann_return","ann_vol","sharpe","max_drawdown","change"}]`. periods_per_year inferred = (n-1)/years_spanned. Sharpe with rf=0. Rate kind: return fields null, `change` = last-first, ann_vol of differences. Tickers without data omitted.
Add `pytest` to `backend/requirements-dev.txt`.

### Task 2: Ingestion flow and backend robustness
- `GET /assets/jobs?ids=a,b` => `[{"job_id","state":"pending|running|ok|no_data|error","detail":str|null}]` from Celery AsyncResult (task returns {"status": "ok"|"no_data"}; FAILURE => error). Never leak the FRED api_key or URLs containing it in detail.
- Missing FRED_API_KEY or FRED 4xx => no retry, job state error with readable detail.
- Cache correctness: worker does Redis `INCR ver:{ticker}` after upsert; matrix cache key includes each ticker's version; never cache a matrix with non-empty `missing`. Failed Yahoo searches are not cached.
- yfinance `end` is exclusive: pass end + 1 day. Refetch the whole requested range (adjusted closes change retroactively). LoadRequest: start/end typed `date`, default start 2020-01-01, default end today; 1..25 tickers; ticker regex `^(FRED:)?[A-Za-z0-9.\-=^]{1,20}$`.
- `init_db`: run create_hypertable in a separate transaction from create_all.
- `.env.example` with DATABASE_URL, REDIS_URL (compose hostnames db/redis), FRED_API_KEY= (empty).
- `backend/seed_demo.py`: deterministic synthetic prices (seeded RNG) for SPY, GLD, TLT, BTC-USD, DX-Y.NYB, CL=F, FRED:DGS10, last 3 years, upserted via workers.tasks._upsert_rows. Print that the data is SYNTHETIC.

### Task 3: Frontend foundation
CSS variables + one stylesheet (no inline style objects), shared Plot wrapper with theme, responsive (no minWidth 1280), persisted + URL-shareable state, ingestion job polling with per-ticker status, keyboard-accessible search, themed presets, empty-state onboarding.

### Task 4: Frontend analytics
Rolling correlation/beta chart, spread z-score + hedge ratio + half-life, per-asset stats table, insights (strongest / most changed pairs), heatmap cluster toggle, CSV export, saved watchlists, light/dark theme.

### Task 5: Tooling and docs
Vitest for pure frontend utils, GitHub Actions CI, README refresh, lazy-load Plotly chunk.

## Backlog (after tasks 1-5, re-rank and continue)
Scatter plot of returns with regression; correlation-vs-SPY ranking; drawdown chart; lead-lag scanner across all pairs; CSV upload of own series; keyboard shortcuts; PNG export of charts; compose production profile; scheduled daily refresh (celery beat); API rate limiting and narrower CORS.

## Wave 2

### Task 6: Lead/lag scanner, scatter and risk math (backend)
Pure functions in services/stats.py, TDD, reusing align_pair/to changes. Endpoints:
- `GET /correlations/leadlag?tickers&start&end&max_lag=10` => `{"pairs":[{"leader","follower","lag":int>0,"corr","n","significant":bool}],"tested":int}`; for each unordered pair take the max |corr| over lags 1..max_lag in both directions (same overlap damping as CCF); significant only if |corr| > z/sqrt(n) with z Bonferroni-corrected for (pairs * 2 * max_lag) tests at alpha 0.05; sorted by |corr|*sqrt(n) desc, max 25 rows.
- `GET /pairs/scatter?a&b&start&end` => `{"points":[{"date","x","y"}],"beta","alpha","r2","n","x_label","y_label"}` (x = changes of B, y = changes of A).
- `GET /assets/series?tickers&start&end` => `{ticker:{"kind","dates":[],"index":[] ,"drawdown":[]}}`; index = rebased 100 (rate: level), drawdown fraction <= 0 (rate: null).
- `GET /correlations/diversification?tickers&start&end&window` => `{"avg_corr":float|null,"effective_bets":float|null,"n_assets":int}`; effective_bets = exp(entropy of normalised correlation-matrix eigenvalues) on the price-kind assets only.

### Task 7: Scanner, performance and scatter UI (frontend)
Performance card (all selected price assets rebased to 100, toggle drawdown); lead/lag scanner table (click selects pair; say "historical, not predictive"; show tested count and hide non-significant behind a toggle); pair scatter with regression line; diversification stat tile in Insights. Keyboard shortcuts help ("?"): "/" search, "t" theme, "s" swap.

### Task 8: Operability
docker compose: restart policies, backend healthcheck, frontend waits for backend; CORS origins from env `CORS_ORIGINS` (default http://localhost:5173); celery beat daily refresh of tickers already in the database (last 10 days overlap is NOT enough: refetch each ticker's full stored range); `GET /assets/coverage?tickers` => [{ticker, first, last, rows}] shown in chip tooltip with a "data as of" date; production frontend Dockerfile target (static build served by nginx with /api proxy) + `docker-compose.prod.yml`.

## Wave 3

### Task 9: Navigation and focus (frontend)
The dashboard is ~3000px of stacked cards. Split into views with a sticky tab bar: Overview (matrix, insights, performance), Pair (series, rolling, scatter, CCF, cointegration), Scanner (lead/lag), Stats (table). View is in the URL (`view=`) and persisted; selecting a pair anywhere switches to Pair; inactive views do not mount or fetch. Keys 1-4 switch views; Ctrl/Cmd+K opens a command palette (add asset, apply preset, switch view, toggle theme, copy link). Proper tablist ARIA with arrow keys. Keep 390px usable.

### Task 10: Portfolio and stress analytics (backend)
Pure functions in services/stats.py, TDD.
- `GET /portfolio?tickers&weights&start&end` (weights comma list, same order, >=0, sum>0, normalised; investable price assets only; common dates; daily rebalanced simple returns) => `{"dates":[],"index":[],"drawdown":[],"ann_return","ann_vol","sharpe","max_drawdown","risk_contribution":{ticker:fraction summing to 1},"excluded":[{ticker,reason}],"weights":{ticker:w}}`
- `GET /correlations/stress?tickers&start&end&benchmark=SPY` => correlation matrices on benchmark's worst decile days vs all other days: `{"benchmark","threshold","n_stress","n_calm","stress":{a:{b}},"calm":{a:{b}}}`; null when n_stress < 20. Report the known conditioning bias in the response `note`.

### Task 11: Portfolio and stress UI (frontend)
Portfolio view (weight inputs, equal-weight button, value/drawdown chart, risk-contribution bars vs weight) stored in URL; Overview toggle on heatmap: All / Stress / Calm / Stress-minus-calm with the bias note.

### Task 12: Import your own series (CSV)
`POST /assets/upload` (multipart, <=1 MB, <=10000 rows, columns date,value; name `^[A-Za-z0-9_\-]{1,16}$`), stored as ticker `CSV:<name>`, never fetched from providers and skipped by the daily refresh; strict parsing with row-level error messages; `DELETE /assets/upload/{name}` removes only CSV: rows. UI: upload dialog with preview. Untrusted input: validate everything server-side.

## Wave 4

### Task 13: Fresh-data skip and lean refresh
- New table `fetch_log(ticker PK, start date, end date, fetched_at timestamptz, last_requested_at timestamptz)`, written by the worker after a successful upsert (status ok only; never for errors or no_data). Never infer coverage from stored rows.
- `POST /assets/load` accepts `force: bool=false`. A ticker is skipped when fetched_at is < 12h old AND the logged range covers the requested [start, end] (end >= today counts as covered if fetched today). Response: skipped tickers go in `{"jobs": [...], "fresh": [ticker]}`; UI marks them ok immediately. Retry buttons send force=true. When stale, refetch the full requested range (union with logged range).
- `last_requested_at` is updated on every load request; the daily refresh only refetches tickers requested in the last 30 days (range = logged range extended to today).
- CSV: tickers unaffected. Tests with the DB mocked like the existing ingestion tests; verify live: reload page => no provider fetches in worker logs.

### Task 14: Rate-kind CSV imports
Upload form gets "Series type: Price / Rate or spread" (default price, pre-select rate if any value <= 0). Stored with the series (column `kind` on the upload table, added idempotently for existing databases); every consumer of kind must honour it (first differences, no base-100, excluded from portfolio/performance like other rates). Bump cache versions on upload as now.

## Wave 5

### Task 15: Brief, header and smoke tests
1. Header stays one row at 1440px (move secondary actions Watchlists/Import CSV/Copy link/?/theme into a compact group or "More" menu; keyboard accessible).
2. "Summary" card at the top of Overview: 3-5 plain-English sentences built by a pure function from data already fetched (matrix, changes, stats, diversification): tightest pair, most negative pair, largest correlation change, best and worst total return in the range, effective bets. Descriptive past tense only, no advice; omit sentences whose data is missing; each asset pair is clickable. Vitest for the builder.
3. Browser smoke test `frontend/e2e/smoke.spec.ts` (@playwright/test) that runs against `vite preview` with all `/api` calls mocked: empty state, apply a preset, each of the five views renders without console errors at 1440 and 390px. `npm run test:e2e`; add a CI job that installs chromium and runs it.

## Wave 6

### Task 16: Review fixes
1. main.py ALLOWED_HOSTS: `*.` entries need >= 2 labels after it (except private suffixes local, lan, internal, home.arpa); document the public-suffix limit.
2. stats.py `_low_frequency`: a 2-point series is low-frequency when the gap > 25 days (return None only for < 2). Test monthly-alone and monthly+daily over ~2 months; rerun align/stress tests.
3. summary.ts: pass the selected date range; if a row starts/ends materially inside it, print actual dates. "latest N common observations"; omit the biggest-change sentence below |delta| 0.05.
4. Portfolio: flag a daily series stale within the final low-frequency period; label period dates as periods when frequency != daily.
5. AssetSearch queued Enter: auto-add only if not error and (exact ticker match or a non-FRED remote result).
6. Stop load retry once the controller owns none of its tickers; canonicalTicker over portfolioWeights/tickerNames/focusPair/stressBenchmark in store merge; useMissingNames forgets failed lookups.

### Task 17: Small UX items
Watchlists save portfolio weights; all-zero weights footer and share link say so correctly; header must not wrap past two rows at 768px; after a backend outage keep retrying with capped backoff instead of requiring "Retry all"; yfinance tz cache: set a per-process writable location so the "Failed to create TzCache" message stops.

### Task 18: First-load speed
25 new assets take ~28s. Measure first (enqueue stagger, worker concurrency, provider latency), then fix. Do not remove Yahoo throttling without evidence about 429s; FRED must not wait on a Yahoo-only limit.

### Task 19: Portfolio benchmark and weight presets
Benchmark comparison (growth overlay, beta, tracking difference) and presets inverse-volatility and long-only minimum-variance beside "Equal weight", labelled as in-sample historical, not advice.

### Task 20: Honest preset labels
In PortfolioView: (1) compare the applied preset's fit start/end/frequency with the displayed portfolio's first/last date and frequency; if they differ show "Partly in-sample" tag and wording instead of "In-sample". (2) Keep the applied preset in the zustand store (not persisted) so it survives view switches. (3) `/portfolio` and `/portfolio/preset` return `data_version` (short hash of the ticker version keys); when they differ show "Data changed since these weights were fitted - reapply".

## Wave 7

### Task 21: FRED series kinds, plus review minors
Classify FRED series from their metadata (`units`/`frequency` via the FRED series endpoint, stored with the data; never log the API key): percent series are rates, index/level series are non-investable (no holdings, no base-100), with a sensible fallback when metadata is missing and for data already stored. First report how unemployment and money-supply series behave today. Also: data_version hashes only name+kind for non-investable assets (bump portfolio/preset cache keys; add rate and min-variance-zero tests); bump ticker version right after the upsert, before the fetch_log write; `localhost` in PRIVATE_SUFFIXES; README: upgrade with `docker compose up -d --build -V`.

### Task 22: Preset holdout, monthly returns, benchmark drawdown
Holdout check: fit a preset on the first 70% of common returns and report return/volatility/Sharpe/drawdown on the remaining 30% beside equal weight (insufficient data => say so). Monthly (and yearly) returns table for the portfolio with benchmark column. Benchmark line on the Drawdown chart.

## Wave 8

### Task 23: Visual and UX polish pass
Screenshot every view (Overview, Pair, Scanner, Stats, Portfolio), import dialog, command palette, More menu and empty state at 1440, 768 and 390 px in light and dark (run `docker compose -p mlverify up -d --build -V`, `down` afterwards, never -v). List concrete problems against docs/DESIGN.md (hierarchy, density, overly long explanatory text - the Portfolio view in particular has accumulated many notices and footnotes: collapse secondary explanations behind "How this is calculated" disclosures without hiding warnings, long pages that need section navigation, alignment, contrast, touch targets), then fix them. No change to numbers or wording of warnings' meaning. Keep e2e green.

## Wave 9

### Task 24: FRED series search
Server-side search via FRED's series search endpoint, cached, falling back to the six built-ins on any failure. Never log the request URL (contains the key). Ticker matches rank above loose FRED matches; a queued Enter never adds a loose FRED match.

### Task 25: Walk-forward holdout
Several expanding-window splits; report per-split results and how often the preset beat equal weight.

### Task 26: In-flight ingest dedupe
Expiring lock per ticker and range so duplicate loads return the existing job; a crashed worker must not block a ticker.

### Task 27: Small items
Calendar Returns "Show all" / clear scroll cue (390px hides that more rows exist); printable portfolio report keeping all caveats.

Also in Task 27 (from the search review): FRED HTTP 429 in observation fetch is retryable, not non-retryable; a Yahoo 400 search result is cached for 120 s only (not 24 h); FRED search keeps the successful half if one of its two calls fails; `q` has max_length=100 and a blank query returns [] without calling providers.

## Wave 10

### Task 28: Mixed currencies
Check whether a basket such as 7203.T + SPY mixes currencies silently (returns, beta, tracking, presets, performance). Store each ticker's currency at ingestion and show a visible warning; then offer conversion to a chosen base currency with Yahoo FX series.

### Task 29: Faster, better-ranked search
Show Yahoo results without waiting for FRED; raise strong FRED title matches ("unemployment rate" -> UNRATE near the top). Late results must not move the highlighted option or change what Enter adds.

### Task 30: Sharpe risk-free rate (done)
Option to use a FRED T-bill rate instead of 0; label which is used everywhere a Sharpe appears.

### Task 31: Small items
Print: keep Calendar Returns heading with its table, hide Retry buttons. Remove the duplicated exclusion message in Portfolio. 390px: compact ticker chips and section nav.

### Task 32: Accessibility pass
axe on all five views, both themes; heatmap cells reachable and readable by keyboard; charts have a text/table alternative.
