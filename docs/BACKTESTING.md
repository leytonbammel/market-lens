# Backtesting: design

Decisions were delegated to the agent on 2026-12-23. Progress and ideas: `BACKTESTING_LOG.md`.

## Shape
One engine, one language. A strategy is a **script** plus **settings**. Blocks are a form that
writes a script (`frontend/src/utils/backtest/blocks.ts`), so both give the same result. A script
becomes blocks again only where blocks can say exactly the same (`services/backtest_blocks.py`): both
are reduced to one normal form, and the page compares the marks of the two before it uses the blocks.

- `services/backtest_lang.py`: the language. Parses with `ast`, walks a whitelist of nodes and
  never calls `eval`, `exec` or `compile` to bytecode. No attributes, subscripts of data, imports,
  or names outside the reference. Length, nodes, windows, loops and time are capped.
- `services/backtest.py`: the simulator and the report. Pure functions.
- `services/backtest_run.py`: loads prices and runs them off the event loop.
- `routers/backtest.py`: the routes. Strategies are stored in the browser: no new tables.

No look-ahead by construction: every function sees only the current and earlier bars, there is no
negative shift, and `test_backtest_lang.py` checks each one by changing later data.

## Timing and data
- The calendar is every date on which a traded asset has a price. An asset that starts later joins
  later: it does not shorten the test. Indicators count an asset's own bars; between them the last
  value holds, and the asset cannot be traded.
- A decision uses the close of day t. It is filled at the asset's next close (`fill: "next"`,
  default) or the same one (`"same"`, optimistic; the result says so).
- Prices before `start` warm up the indicators and are never traded.
- Series that cannot be held (rates, economic levels) are for signals only. FRED data is delayed to
  a conservative release date: daily 1 day, weekly 7, monthly 45, quarterly 75, yearly 90 days
  after the period ends (exchange rates 7, house prices 62). Revisions are not modelled.
- Closes are adjusted for dividends and splits, so absolute price levels in a rule are not the ones
  seen at the time. Stops are checked at the close: there is no intraday data.
- Survivorship: only tickers that exist today can be tested.
- With a base currency, a bad exchange rate is recognised from later days (`currency.clean_rates`).

## Accounting
- Fractional units. Weights drift between trades. Fees and slippage (or one
  `asset_costs` share for an asset that costs more or less than the others) are a share of the traded
  value, taken from equity at the fill; a full position is sized so that cash does not go negative.
- Cash earns the T-bill yield when the risk-free setting is on, otherwise nothing. Borrowed
  cash pays `borrow_rate` on top of that yield, short positions pay `borrow_rate`. Gross exposure is capped by `max_leverage` (1 by default).
- `deposit` adds money on the first trading day of each month, invested at the next fill in
  proportion to what is held then (a deposit never rebalances, and what is in cash stays in cash). Returns, risk and `equity` leave deposits out (time-weighted); `account` has the
  money itself and its money-weighted yearly return.
- Shorts need `allow_short`. If equity reaches 0 the test stops there.
- Wording: enter, exit, hold, increase, reduce. Never "buy" or "sell".

## How trades ended
`exits` groups closed trades by exit reason. `after` is the average move over the asset's next 20 bars
from the side of the trade, only inside the test; `usual` is the average of all 20-bar moves of the same
assets, weighted by trade. Below 5 such exits both are null.

## Language
Python syntax. Every value is a number, a yes/no, or a series per asset and day. `and`, `or`, `not`,
`a if cond else b`, chained comparisons, `for x in range(n)` / lists of constants, and `#` comments.

Scripts can define functions at the top level, for formulas used more than once:
`def gap(x, n=20):` with a `return` line. They only work out values: `param`, `plot` and the
statements below stay in the main script. A function cannot call itself.

Data: `close`, `volume` (Yahoo tickers only; unknown elsewhere). `series("FRED:T10Y2Y")` is another ticker, the same for every asset
(`series("SPY")` too). `is_asset("SPY")` is a yes/no that holds for that asset alone, for pair trades and own weights.
`param("Name", default, min, max[, step])` is a number the user can change.

| Group | Functions |
|---|---|
| Averages | `sma(x, n)`, `ema(x, n)`, `wma(x, n)`, `median(x, n)` |
| Range | `highest(x, n)`, `lowest(x, n)`, `sum(x, n)`, `count(cond, n)` |
| Change | `lag(x, n)`, `change(x, n)`, `roc(x, n)` (0.05 is 5%), `returns(x)` |
| Risk | `stdev(x, n)`, `volatility(x, n)` (yearly), `drawdown(x)`, `drawdown(x, n)`, `zscore(x, n)`, `correlation(x, y, n)`, `beta(x, y, n)`, `slope(x, n)` (log trend per year) |
| Oscillators | `rsi(x, n)`, `macd(x, fast, slow)`, `macd_signal(x, fast, slow, n)`, `percentile(x, n)` (0-1), `bollinger(x, n, k)` |
| Events | `crosses_above(a, b)`, `crosses_below(a, b)`, `bars_since(cond)`, `every(cond, n)`, `any_in(cond, n)` |
| Across assets | `rank(x)` (1 is the highest), `top(x, n)`, `bottom(x, n)`, `average(x)`, `normalize(x)` (sums to 1) |
| Calendar | `month()`, `weekday()` (Monday 0), `day()`, `year()` |
| Maths | `abs`, `min`, `max`, `sqrt`, `log`, `exp`, `sign`, `clip(x, lo, hi)`, `where(cond, a, b)`, `known(x)` |

A comparison with an unknown value (a warm-up) is false.

Statements, two styles that cannot be mixed:
- Rules: `enter(cond)`, `exit(cond)` (without it, a position ends when the enter rule stops
  holding), `enter_short(cond)`, `exit_short(cond)`, `allocate("slots" | "held" | "inverse_volatility"[, n])`,
  `max_positions(n[, by])`.
- Targets: `target(weight)`: the share of equity per asset, negative for short.

Both: `rebalance("signal" | "daily" | "weekly" | "monthly" | "quarterly" | "yearly")`,
`stop_loss(x)`, `trailing_stop(x)`, `take_profit(x)`, `max_hold(bars)`, `plot(x, "name")`.

Meaning: `slots` gives each asset 1/N of equity, `held` divides equity between the positions held.
`rebalance` is when held weights return to target (`rebalance("monthly", 0.05)`: only if one is off
by 5 points or more): with rules the default `signal` trades only on
entries and exits; targets default to `monthly`, decided on the first day of the new period.
A stop takes a share (0.1 is 10%) or a series read on the entry day, such as
`stop_loss(3 * stdev(returns(close), 20))`.
After a stop, a position under rules reopens only once the enter rule has been false and is true
again. Under targets it reopens at the next rebalance, so with daily targets a stop does little.
