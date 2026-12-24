# Backtesting log

**Paused at the user's request on 2026-12-24** at a finished, released milestone. Nothing is half done.

Work happens on `backtesting-dev` (worktree `~/files/projects/market-lens-dev`), because the running
app serves this repository's main folder. `backtesting` is fast-forwarded at tested milestones.
The test database, its containers and the API on 8100 were removed when the work was paused.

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
- Comparing runs also shows how alike they moved and an equal mix of them. Running the same thing
  again refreshes its entry.
- "When it worked": results by market condition (rising or falling, calm or turbulent), each day
  sorted by what was known at the close before it.
- Whole-branch review. Fixed: automatic updates retried a failed or cancelled run forever, limits that
  differed between the page and the API, a wiped-out sub-period passed as "Held up", runs that started
  before a new series had loaded, drafts lost without undo, and links in shared strategy names.
- Script errors name the fix for common habits from other tools: `buy`, `open`, `&&`, `10%`, a bare
  ticker, capitals, `close.rolling(20)`, swapped arguments. A fixed `target()` above 5 (500%) is now
  an error, where it used to be scaled down silently.
- Script to blocks: choosing Blocks on a script converts it when blocks can say exactly the same
  (1,300 random strategies came back identical), else the page says why not. The user's script is kept
  with the strategy, through edits, reloads and saving; share links and exported files leave it out.
- "A few days or trades": the yearly return without the best or worst 5, 10 and 20 days, and the share
  of the profit made by the best trades.
- "Run all checks" in Does it hold up? runs what has not run yet, one after the other, with Cancel. The
  "Own weights" template opens as blocks.
- A strategy that did nothing says why: the entry rule was never true (with how often each of its
  conditions was), exit always came first, or a stop kept assets waiting for the rule to restart.
- More script errors name the fix: `macd_hist`, Bollinger bands, `stoch`, `adx`, `bars_held`,
  `entry_price`, `cooldown`, `weekly(...)`, `enter(..., size=...)`, `if` on daily data.
- Statistics shows how often each rule and each of its conditions was true.
- Review of the last changes. Fixed: unsaved work lost after two template picks in a row, a rule true on
  very few days called "never true", waiting after a stop counted while the position limit was reached.
- Trades tab: win rate, average gain and loss, profit factor, and how trades ended, with what prices did in
  the 20 days after compared with a usual 20 days (shows whether a stop helped).
- Script editor: names completed while typing (Tab, or Ctrl+Space), the arguments of the current function
  shown below, full highlighting, and undo of a completion in one step.
- Portfolio tab: "Test in Backtest" opens the weights set there as a strategy, and says when they were
  fitted to the same prices.
- Blocks can say "1.5 × average volume" and "on any of the last 5 bars"; Volume breakout is a blocks
  template now. 1,000 random strategies with both came back from script to blocks identical.
- Full history (asked for by the user after the pause): a "Max" range that goes back as far as each
  provider does (requests 1900-01-01). All 32 stored series were loaded again from their first day, whole,
  because adjusted closes from two downloads do not fit together. A backup from before is in
  `~/files/projects/market-lens-backups/`. A test whose assets start at different dates says so and
  offers the date from which all have prices. Charts use a log scale when values grow more than tenfold.

## Ideas, by value
- Open, high and low prices: intraday stops and fills at the open. Needs a database change.

## Known limits
- FRED only gives the last three years of the ICE BofA series (`FRED:BAMLH0A0HYM2`).
- A test that ends inside a halt of more than 10 days closes that asset as "no more prices".
- The browser test "Enter adds the first match even before the results arrive" failed once in a full run
  (2026-12-24) and passed 40 of 40 alone; cause unknown.
