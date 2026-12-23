# Progress log

- [ ] Task 1 statistics
- [x] Task 2 ingestion/backend
- [ ] Task 3 frontend foundation
- [ ] Task 4 frontend analytics
- [ ] Task 5 tooling/docs

Note (Task 2): `GET /assets/jobs?ids=...` maps Celery states to `pending|running|ok|no_data|error` with sanitized `detail`; ingestion bumps Redis `ver:{ticker}` for matrix cache invalidation, and `backend/seed_demo.py` seeds deterministic SYNTHETIC data.
