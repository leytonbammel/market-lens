# Progress log

- [ ] Task 1 statistics
- [x] Task 2 ingestion/backend
- [x] Task 3 frontend foundation
- [ ] Task 4 frontend analytics
- [ ] Task 5 tooling/docs

Note (Task 2): `GET /assets/jobs?ids=...` maps Celery states to `pending|running|ok|no_data|error` with sanitized `detail`; ingestion bumps Redis `ver:{ticker}` for matrix cache invalidation, and `backend/seed_demo.py` seeds deterministic SYNTHETIC data.
Note (Task 3): Frontend tokens live in `frontend/src/styles.css` (`:root[data-theme=dark|light]`) with shared `Card`/`Plot` wrappers, `useMarketStore` (`marketlens-state-v1` + URL `?t=&range=|start=&end=&w=&pair=`), centralized `useIngestion` polling, and pure helpers in `frontend/src/utils/` tested via `node --test --experimental-strip-types frontend/tests/*.test.ts`.
