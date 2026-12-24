# MarketLens

Market analysis app: FastAPI, TimescaleDB, Redis and Celery in `backend/`; React, TypeScript,
Vite and Plotly in `frontend/`.

## Read first
- `docs/PROGRESS.md`: status, past decisions, open items.
- `docs/BACKTESTING.md`: backtesting design and script language; `docs/BACKTESTING_LOG.md`: its status.
- `docs/NOTES.md` (how features work), `docs/DESIGN.md` (UI rules), `README.md` (API).

## Test
- Backend, from the root: `.venv/bin/python -m pytest backend/tests -q` (no services needed).
- Frontend, in `frontend/`: `npm test`, `npm run build`, `npm run test:e2e`.

## Safety
- `.env` holds a real FRED key. Never print it or send it anywhere. Do not run plain
  `docker compose config`, `docker inspect` on containers, or `exec ... env`: they show it.
- Plain `docker compose up` here uses project `market-lens`, which is the user's real database.
  Always pass `-p <test name>`. Never `down -v` on `market-lens`, never `docker volume prune`.
- Other compose projects (such as `skill-trader`) are not ours. Stop only what you started.
- A test stack takes ports 5432, 6379, 8000 and 5173 and calls Yahoo and FRED.
- Snap Docker cannot see `/tmp`: put test worktrees under the home directory.
- In a new worktree, `.env`, `.venv`, `frontend/node_modules` and `.superpowers/` are missing.
  Copy `.env` without displaying it; `python3 -m venv .venv` and
  `.venv/bin/pip install -r backend/requirements.txt`; `npm ci` in `frontend/`.

## Rules
- Analysis tool only: no investment advice wording, no "buy" or "sell" signals.
- API responses are JSON-safe: never NaN or Infinity, use null.
- Commits are credited to the user only: no AI credit or session lines. Do not push unless asked.
