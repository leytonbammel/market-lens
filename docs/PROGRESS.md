# Progress

## Status
Branch `improvements` (local, never pushed, not merged). Tasks 1-12 of `docs/ROADMAP.md` are done.
Verified 2026-12-23: 311 backend tests, 147 frontend tests, build; dev stack with live Yahoo/FRED data; upgrade from a `main` install with `up --build`; production stack smoke test.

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
- Tests: `.venv/bin/python -m pytest backend/tests -q`; `cd frontend && npm test && npm run build`.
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

## Open items
- Scanner returns the top 25 rows (`significant_total` counts all).
- Only `FRED:CPIAUCSL` is non-investable; other FRED index levels count as prices.
- A Yahoo error inside a successful timezone response ends as `no_data` (chip Retry covers it).
- Aborted browser requests do not stop backend computation.
- A stress benchmark outside the basket has no chip; its status shows only in the heatmap card.
- With monthly data, the portfolio's start notice can name the monthly series for a gap of about a month.
- `ALLOWED_HOSTS` cannot hold IPv6 addresses (Starlette splits the Host header at the first colon).

## Next steps
1. Skip re-ingestion when a ticker was fetched recently for the range (store fetch time + requested range; Retry bypasses; full refetch when stale). Limit daily refresh to recently used tickers.
2. Let CSV imports be marked price or rate.

- [ ] Task 13 fresh-data skip
- [ ] Task 14 rate-kind CSV imports
