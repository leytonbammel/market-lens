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

## In progress
- Side-by-side layout with automatic updates.
- "Does it hold up?" (sweep, walk-forward, assumptions), saved strategies, comparison, share links.

## Ideas, by value
- Pairs and spread trades (long one, short another) as a block and a template.
- Volume in the language (`volume` is stored for Yahoo tickers).
- User functions (`def`) in scripts, if scripts grow long.
- Per-asset costs, for example higher for coins.
- Block editing of a script (script to blocks) for simple scripts.
- Open, high and low prices: intraday stops and fills at the open. Needs a database change.

## Known limits
- A test that ends inside a halt of more than 10 days closes that asset as "no more prices".
