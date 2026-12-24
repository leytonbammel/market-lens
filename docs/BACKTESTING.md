# Backtesting: starting brief

No backtesting work has started and nothing is designed. The user has not yet said what they
want to test.

## Branch
`backtesting` starts from `improvements` (code as of `236ac69`), which is not merged into `main`.
`main` has none of the code below. If `improvements` is squash-merged, move this branch with
`git rebase --onto main 236ac69 backtesting`.

## What exists
The closest thing to a backtest is the portfolio and its preset tests, in
`backend/services/stats.py`:
- `portfolio`: growth of a fixed mix, rebalanced to its weights every period.
- `preset_weights`, `_holdout`, `_walk_forward`, `_against_equal_weight`: weights fitted to past
  returns (inverse volatility or long-only minimum variance) and tested on later ones. Nothing
  after a split reaches that split's weights.
- `_performance`: growth, drawdown, annualised return and volatility, Sharpe.
- `_usable`, `is_investable`: what can be held. `_align`, `_slowest`: common dates and
  frequency. `_measured_days`, `_calendar_returns`, `RiskFree`.
- No costs, slippage, turnover, cash, shorting, signals or orders are modelled.

Data comes through `_shared_prices` and `_bills` in `backend/services/correlation.py`
(currency conversion happens there). Routes: `GET /portfolio`, `GET /portfolio/preset` in
`backend/routers/portfolio.py`; bump the version in a cache key when a response changes.
UI: `frontend/src/components/PortfolioView.tsx`, `HoldoutCheck.tsx`; views are listed in
`frontend/src/utils/views.ts`. Tests: `backend/tests/test_holdout_and_periods.py`,
`test_portfolio_stress.py`, `test_portfolio_benchmark.py`, `test_risk_free.py`.

## Data traps
- Only `close` and `volume` are stored: no open, high or low to simulate fills.
- Yahoo closes are adjusted (`auto_adjust=True`). A dividend or split rewrites history, so a
  run is not reproducible without a snapshot, and price-level rules or share counts would be off.
- `currency.clean_rates` uses later days to judge a bad exchange rate: look-ahead.
- FRED values are stored by observation date, with no release date or revision history. Using
  CPI on its own date is look-ahead.
- Only tickers that exist today can be searched: survivorship bias.
- Common-date alignment lets the newest asset shorten the whole test.
- Exchange rates and foreign closes are from different times of day.

## Open decisions (ask the user)
1. What to test: allocation and rebalancing schemes, rule-based signals, or pairs trades.
2. Rebalancing schedule, costs and slippage.
3. When a decision is filled: same close or the next one.
4. Cash, leverage and shorting.
5. Whether to store open, high and low prices.
6. How to word trades, given the rule against "buy" and "sell" signals.

Next step: settle these with the user, then write a spec before code.
