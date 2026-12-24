# Backtesting log

Work happens on `backtesting-dev` (worktree `~/files/projects/market-lens-dev`), because the running
app serves this repository's main folder. `backtesting` is fast-forwarded at tested milestones.
Real data for trying things out: containers `mlbt-db` (5442) and `mlbt-redis` (6389), API on 8100.

## Done
- Engine, script language, API (`/backtest`, `/check`, `/sweep`, `/stress`).
- Audit against independent simulators (targets and rules agree to 1e-8). It found and led to fixes for:
  single-asset runs failing, exposure above the cap when an asset could not trade, too little history
  for sweeps, release dates, first-day costs. Each has a regression test.
- Backtest view: 13 templates, script editor with live errors, parameters, assumptions, results.
- Block builder: rules, rotation and fixed mix, compiled to a script.
- Drift bands for rebalancing, monthly deposits, price range of each trade.
- Diagnostics: the market's worst falls, rolling years, timing against chance.
- Side-by-side layout with automatic updates, volume and `is_asset()` in the language, stops that
  follow volatility.
- "Does it hold up?": changed assumptions (costs, delay, rebalancing day, periods, assets), sweep,
  walk-forward, range of outcomes, timing, falls. Saved strategies, share links, run comparison.
- Quiet days are simulated together: monthly strategies run about three times faster.
- Trading costs per asset (`settings.asset_costs`) and functions (`def`) in scripts.
- Each comparison also gives alpha with its 95% range, the return of holding at the strategy's
  volatility, and up and down capture by month (`_against` in `backtest.py`).
- Phone layout with results first, volatility stops and pairs as blocks, costs per asset.
- "How much came from the market", and a price chart of each asset with its trades.
- Second audit (independent simulator, 699 random runs agree). Fixed: a deposit could undo a wipe-out
  or force a rebalance, statistics after a wipe-out, yearly timing figures on 7-day calendars, very
  high money-weighted returns, limits on memory and on the time to check a sweep.
- Comparing runs also shows how alike they moved and an equal mix of them.

## In progress
- Nothing. Take the next idea below.

## Ideas, by value
- An identical rerun adds a second entry ("#2") to the run list: replace the first instead.
- Block editing of a script (script to blocks) for simple scripts.
- Open, high and low prices: intraday stops and fills at the open. Needs a database change.

## Known limits
- A test that ends inside a halt of more than 10 days closes that asset as "no more prices".
- `NaN` typed into a raw API request returns 500 instead of 422. The page cannot send it.
