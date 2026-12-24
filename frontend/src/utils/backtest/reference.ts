export type ReferenceGroup =
  | 'Data & Inputs'
  | 'Averages'
  | 'Range'
  | 'Change'
  | 'Risk'
  | 'Oscillators'
  | 'Events'
  | 'Across Assets'
  | 'Calendar'
  | 'Maths'
  | 'Statements'

export interface FunctionRefItem {
  name: string
  group: ReferenceGroup
  signature: string
  summary: string
  example: string
  insertText: string
}

export const BACKTEST_REFERENCE: readonly FunctionRefItem[] = [
  // Data & Inputs
  {
    name: 'close',
    group: 'Data & Inputs',
    signature: 'close',
    summary: 'Adjusted closing price series for each asset.',
    example: 'close > sma(close, 200)',
    insertText: 'close',
  },
  {
    name: 'volume',
    group: 'Data & Inputs',
    signature: 'volume',
    summary: 'Daily traded volume for each asset (Yahoo tickers only; unknown elsewhere).',
    example: 'volume > sma(volume, 20) * 1.5',
    insertText: 'volume',
  },
  {
    name: 'is_asset',
    group: 'Data & Inputs',
    signature: 'is_asset("TICKER")',
    summary: 'True only for the named asset; useful for pair trades and custom per-asset weights.',
    example: 'where(is_asset("SPY"), 0.6, 0.4)',
    insertText: 'is_asset("SPY")',
  },
  {
    name: 'series',
    group: 'Data & Inputs',
    signature: 'series("TICKER")',
    summary: 'Shared external ticker or FRED series available to every asset.',
    example: 'series("FRED:T10Y2Y") > 0',
    insertText: 'series("SPY")',
  },
  {
    name: 'param',
    group: 'Data & Inputs',
    signature: 'param("Name", default, min, max[, step])',
    summary: 'Tunable numeric parameter shown as a slider below the editor.',
    example: 'n = param("Trend days", 200, 20, 300, 10)',
    insertText: 'param("Days", 50, 10, 200, 5)',
  },
  {
    name: 'def',
    group: 'Data & Inputs',
    signature: 'def name(a, b=20): ... return expr',
    summary:
      'Define a top-level helper function for formulas used more than once. Cannot call param(), plot(), statements, or itself.',
    example: 'def gap(x, n=20): return (x - sma(x, n)) / sma(x, n)',
    insertText: 'def gap(x, n=20):\n    return (x - sma(x, n)) / sma(x, n)\n',
  },

  // Averages
  {
    name: 'sma',
    group: 'Averages',
    signature: 'sma(x, n)',
    summary: 'Simple moving average of x over the last n bars.',
    example: 'sma(close, 50)',
    insertText: 'sma(close, 50)',
  },
  {
    name: 'ema',
    group: 'Averages',
    signature: 'ema(x, n)',
    summary: 'Exponential moving average of x over n bars.',
    example: 'ema(close, 20)',
    insertText: 'ema(close, 20)',
  },
  {
    name: 'wma',
    group: 'Averages',
    signature: 'wma(x, n)',
    summary: 'Linearly weighted moving average of x over n bars.',
    example: 'wma(close, 30)',
    insertText: 'wma(close, 30)',
  },
  {
    name: 'median',
    group: 'Averages',
    signature: 'median(x, n)',
    summary: 'Rolling median of x over the last n bars.',
    example: 'median(close, 20)',
    insertText: 'median(close, 20)',
  },

  // Range
  {
    name: 'highest',
    group: 'Range',
    signature: 'highest(x, n)',
    summary: 'Rolling highest value of x over the last n bars (includes today).',
    example: 'lag(highest(close, 55), 1)',
    insertText: 'highest(close, 55)',
  },
  {
    name: 'lowest',
    group: 'Range',
    signature: 'lowest(x, n)',
    summary: 'Rolling lowest value of x over the last n bars (includes today).',
    example: 'lag(lowest(close, 20), 1)',
    insertText: 'lowest(close, 20)',
  },
  {
    name: 'sum',
    group: 'Range',
    signature: 'sum(x, n)',
    summary: 'Rolling sum of x over the last n bars.',
    example: 'sum(returns(close), 20)',
    insertText: 'sum(close, 20)',
  },
  {
    name: 'count',
    group: 'Range',
    signature: 'count(cond, n)',
    summary: 'Number of bars in the last n where cond was true.',
    example: 'count(close > sma(close, 50), 10) >= 8',
    insertText: 'count(close > sma(close, 50), 10)',
  },

  // Change
  {
    name: 'lag',
    group: 'Change',
    signature: 'lag(x, n)',
    summary: 'Value of x from n bars earlier (always past data).',
    example: 'lag(highest(close, 20), 1)',
    insertText: 'lag(close, 1)',
  },
  {
    name: 'change',
    group: 'Change',
    signature: 'change(x, n)',
    summary: 'Absolute difference between x today and n bars ago.',
    example: 'change(series("FRED:T10Y2Y"), 20) > 0',
    insertText: 'change(close, 20)',
  },
  {
    name: 'roc',
    group: 'Change',
    signature: 'roc(x, n)',
    summary: 'Fractional rate of change over n bars (0.05 is +5%).',
    example: 'roc(close, 126) > 0',
    insertText: 'roc(close, 126)',
  },
  {
    name: 'returns',
    group: 'Change',
    signature: 'returns(x)',
    summary: 'One-bar fractional return of x.',
    example: 'returns(close) < -0.02',
    insertText: 'returns(close)',
  },

  // Risk
  {
    name: 'stdev',
    group: 'Risk',
    signature: 'stdev(x, n)',
    summary: 'Rolling sample standard deviation of x over n bars.',
    example: 'stdev(returns(close), 20)',
    insertText: 'stdev(close, 20)',
  },
  {
    name: 'volatility',
    group: 'Risk',
    signature: 'volatility(x, n)',
    summary: 'Annualized volatility of x over the last n bars (0.15 is 15%).',
    example: 'volatility(close, 60) < 0.20',
    insertText: 'volatility(close, 60)',
  },
  {
    name: 'drawdown',
    group: 'Risk',
    signature: 'drawdown(x[, n])',
    summary: 'Current decline from the all-time or n-bar peak (negative fraction).',
    example: 'drawdown(close, 63) <= -0.10',
    insertText: 'drawdown(close, 63)',
  },
  {
    name: 'zscore',
    group: 'Risk',
    signature: 'zscore(x, n)',
    summary: 'How many standard deviations x is from its n-bar average.',
    example: 'zscore(close, 20) < -2',
    insertText: 'zscore(close, 20)',
  },
  {
    name: 'correlation',
    group: 'Risk',
    signature: 'correlation(x, y, n)',
    summary: 'Rolling correlation between x and y over n bars.',
    example: 'correlation(close, series("SPY"), 60)',
    insertText: 'correlation(close, series("SPY"), 60)',
  },
  {
    name: 'beta',
    group: 'Risk',
    signature: 'beta(x, y, n)',
    summary: 'Rolling beta of x relative to y over n bars.',
    example: 'beta(close, series("SPY"), 60)',
    insertText: 'beta(close, series("SPY"), 60)',
  },
  {
    name: 'slope',
    group: 'Risk',
    signature: 'slope(x, n)',
    summary: 'Annualized log-price trend slope over n bars.',
    example: 'slope(close, 90) > 0',
    insertText: 'slope(close, 90)',
  },

  // Oscillators
  {
    name: 'rsi',
    group: 'Oscillators',
    signature: 'rsi(x, n)',
    summary: 'Relative Strength Index (0–100) of x over n bars.',
    example: 'rsi(close, 14) < 30',
    insertText: 'rsi(close, 14)',
  },
  {
    name: 'macd',
    group: 'Oscillators',
    signature: 'macd(x, fast, slow)',
    summary: 'MACD line: fast EMA minus slow EMA (default 12, 26).',
    example: 'macd(close, 12, 26) > 0',
    insertText: 'macd(close, 12, 26)',
  },
  {
    name: 'macd_signal',
    group: 'Oscillators',
    signature: 'macd_signal(x, fast, slow, n)',
    summary: 'Signal EMA of the MACD line (default 12, 26, 9).',
    example: 'macd(close, 12, 26) > macd_signal(close, 12, 26, 9)',
    insertText: 'macd_signal(close, 12, 26, 9)',
  },
  {
    name: 'percentile',
    group: 'Oscillators',
    signature: 'percentile(x, n)',
    summary: 'Rolling percentile rank of x within its last n bars (0 to 1).',
    example: 'percentile(close, 252) > 0.8',
    insertText: 'percentile(close, 252)',
  },
  {
    name: 'bollinger',
    group: 'Oscillators',
    signature: 'bollinger(x, n, k)',
    summary: 'Bollinger band: sma(x, n) + k * stdev(x, n). Use negative k for lower band.',
    example: 'close < bollinger(close, 20, -2)',
    insertText: 'bollinger(close, 20, -2)',
  },

  // Events
  {
    name: 'crosses_above',
    group: 'Events',
    signature: 'crosses_above(a, b)',
    summary: 'True on the bar when a moves from at/below b to above b.',
    example: 'crosses_above(sma(close, 50), sma(close, 200))',
    insertText: 'crosses_above(sma(close, 50), sma(close, 200))',
  },
  {
    name: 'crosses_below',
    group: 'Events',
    signature: 'crosses_below(a, b)',
    summary: 'True on the bar when a moves from at/above b to below b.',
    example: 'crosses_below(sma(close, 50), sma(close, 200))',
    insertText: 'crosses_below(sma(close, 50), sma(close, 200))',
  },
  {
    name: 'bars_since',
    group: 'Events',
    signature: 'bars_since(cond)',
    summary: 'Number of bars elapsed since cond was last true.',
    example: 'bars_since(rsi(close, 14) < 30) <= 5',
    insertText: 'bars_since(rsi(close, 14) < 30)',
  },
  {
    name: 'every',
    group: 'Events',
    signature: 'every(cond, n)',
    summary: 'True only if cond has been true for all of the last n bars.',
    example: 'every(close > sma(close, 200), 5)',
    insertText: 'every(close > sma(close, 200), 5)',
  },
  {
    name: 'any_in',
    group: 'Events',
    signature: 'any_in(cond, n)',
    summary: 'True if cond was true on at least one of the last n bars.',
    example: 'any_in(rsi(close, 14) < 30, 5)',
    insertText: 'any_in(rsi(close, 14) < 30, 5)',
  },

  // Across Assets
  {
    name: 'rank',
    group: 'Across Assets',
    signature: 'rank(x)',
    summary: 'Cross-sectional rank of x across assets on each day (1 is highest).',
    example: 'rank(roc(close, 126)) <= 2',
    insertText: 'rank(roc(close, 126))',
  },
  {
    name: 'top',
    group: 'Across Assets',
    signature: 'top(x, n)',
    summary: 'True for the n assets with the highest value of x each day.',
    example: 'enter(top(roc(close, 126), 2))',
    insertText: 'top(roc(close, 126), 2)',
  },
  {
    name: 'bottom',
    group: 'Across Assets',
    signature: 'bottom(x, n)',
    summary: 'True for the n assets with the lowest value of x each day.',
    example: 'enter_short(bottom(roc(close, 126), 1))',
    insertText: 'bottom(roc(close, 126), 1)',
  },
  {
    name: 'average',
    group: 'Across Assets',
    signature: 'average(x)',
    summary: 'Cross-sectional mean of x across all assets on each day.',
    example: 'roc(close, 63) > average(roc(close, 63))',
    insertText: 'average(roc(close, 63))',
  },
  {
    name: 'normalize',
    group: 'Across Assets',
    signature: 'normalize(x)',
    summary: 'Scales weights across assets so their absolute values sum to 1.',
    example: 'target(normalize(1 / volatility(close, 60)))',
    insertText: 'normalize(1 / volatility(close, 60))',
  },

  // Calendar
  {
    name: 'month',
    group: 'Calendar',
    signature: 'month()',
    summary: 'Calendar month number (1 = January to 12 = December).',
    example: 'month() >= 11 or month() <= 4',
    insertText: 'month()',
  },
  {
    name: 'weekday',
    group: 'Calendar',
    signature: 'weekday()',
    summary: 'Day of the week (0 = Monday through 4 = Friday).',
    example: 'weekday() == 0',
    insertText: 'weekday()',
  },
  {
    name: 'day',
    group: 'Calendar',
    signature: 'day()',
    summary: 'Day of the month (1 to 31).',
    example: 'day() <= 5',
    insertText: 'day()',
  },
  {
    name: 'year',
    group: 'Calendar',
    signature: 'year()',
    summary: 'Four-digit calendar year.',
    example: 'year() >= 2020',
    insertText: 'year()',
  },

  // Maths
  {
    name: 'abs',
    group: 'Maths',
    signature: 'abs(x)',
    summary: 'Absolute value of x.',
    example: 'abs(zscore(close, 20)) > 2',
    insertText: 'abs(x)',
  },
  {
    name: 'min',
    group: 'Maths',
    signature: 'min(a, b, ...)',
    summary: 'Element-wise minimum of two or more values.',
    example: 'min(1, 0.12 / volatility(close, 40))',
    insertText: 'min(a, b)',
  },
  {
    name: 'max',
    group: 'Maths',
    signature: 'max(a, b, ...)',
    summary: 'Element-wise maximum of two or more values.',
    example: 'max(0, roc(close, 63))',
    insertText: 'max(a, b)',
  },
  {
    name: 'sqrt',
    group: 'Maths',
    signature: 'sqrt(x)',
    summary: 'Square root of x.',
    example: 'sqrt(volatility(close, 60))',
    insertText: 'sqrt(x)',
  },
  {
    name: 'log',
    group: 'Maths',
    signature: 'log(x)',
    summary: 'Natural logarithm of x.',
    example: 'log(close / lag(close, 20))',
    insertText: 'log(x)',
  },
  {
    name: 'exp',
    group: 'Maths',
    signature: 'exp(x)',
    summary: 'Exponential e^x.',
    example: 'exp(slope(close, 60))',
    insertText: 'exp(x)',
  },
  {
    name: 'sign',
    group: 'Maths',
    signature: 'sign(x)',
    summary: 'Sign of x: -1, 0, or 1.',
    example: 'sign(roc(close, 126))',
    insertText: 'sign(x)',
  },
  {
    name: 'clip',
    group: 'Maths',
    signature: 'clip(x, lo, hi)',
    summary: 'Clamps x between lo and hi.',
    example: 'clip(0.12 / volatility(close, 40), 0, 1)',
    insertText: 'clip(x, 0, 1)',
  },
  {
    name: 'where',
    group: 'Maths',
    signature: 'where(cond, a, b)',
    summary: 'Returns a where cond is true, otherwise b.',
    example: 'where(close > sma(close, 200), 1, 0)',
    insertText: 'where(cond, 1, 0)',
  },
  {
    name: 'known',
    group: 'Maths',
    signature: 'known(x)',
    summary: 'True where x has a valid (non-warm-up) value.',
    example: 'where(known(close), 1, 0)',
    insertText: 'known(close)',
  },

  // Statements
  {
    name: 'enter',
    group: 'Statements',
    signature: 'enter(cond)',
    summary: 'Open a long position when cond is true (rules style).',
    example: 'enter(close > sma(close, 200))',
    insertText: 'enter(close > sma(close, 200))',
  },
  {
    name: 'exit',
    group: 'Statements',
    signature: 'exit(cond)',
    summary: 'Close a long position when cond is true (optional; otherwise exits when enter is false).',
    example: 'exit(rsi(close, 14) > 70)',
    insertText: 'exit(rsi(close, 14) > 70)',
  },
  {
    name: 'enter_short',
    group: 'Statements',
    signature: 'enter_short(cond)',
    summary: 'Open a short position when cond is true (requires Short positions on).',
    example: 'enter_short(bottom(roc(close, 126), 1))',
    insertText: 'enter_short(close < sma(close, 200))',
  },
  {
    name: 'exit_short',
    group: 'Statements',
    signature: 'exit_short(cond)',
    summary: 'Close a short position when cond is true.',
    example: 'exit_short(close > sma(close, 50))',
    insertText: 'exit_short(close > sma(close, 50))',
  },
  {
    name: 'allocate',
    group: 'Statements',
    signature: 'allocate("slots" | "held" | "inverse_volatility"[, n])',
    summary: 'How equity is divided across positions in rules style.',
    example: 'allocate("slots")',
    insertText: 'allocate("slots")',
  },
  {
    name: 'max_positions',
    group: 'Statements',
    signature: 'max_positions(n[, by])',
    summary: 'Cap the number of simultaneous positions, optionally ranked by a series.',
    example: 'max_positions(3, roc(close, 63))',
    insertText: 'max_positions(3, roc(close, 63))',
  },
  {
    name: 'target',
    group: 'Statements',
    signature: 'target(weight)',
    summary: 'Set desired equity weight per asset directly (negative for short; cannot mix with enter).',
    example: 'target(normalize(1 / volatility(close, 60)))',
    insertText: 'target(normalize(where(known(close), 1, 0)))',
  },
  {
    name: 'rebalance',
    group: 'Statements',
    signature:
      'rebalance("signal" | "daily" | "weekly" | "monthly" | "quarterly" | "yearly"[, drift])',
    summary:
      'Schedule for bringing drifting position weights back to target. Optional drift (e.g. 0.05) acts only when a weight is off by at least that many percentage points.',
    example: 'rebalance("monthly", 0.05)',
    insertText: 'rebalance("monthly", 0.05)',
  },
  {
    name: 'stop_loss',
    group: 'Statements',
    signature: 'stop_loss(x)',
    summary:
      'Exit at close if a position falls by fraction x from entry (number or series, e.g. volatility-scaled).',
    example: 'stop_loss(3 * stdev(returns(close), 20))',
    insertText: 'stop_loss(0.10)',
  },
  {
    name: 'trailing_stop',
    group: 'Statements',
    signature: 'trailing_stop(x)',
    summary:
      'Exit at close if price drops by fraction x from its peak since entry (number or series).',
    example: 'trailing_stop(3 * stdev(returns(close), 20))',
    insertText: 'trailing_stop(0.12)',
  },
  {
    name: 'take_profit',
    group: 'Statements',
    signature: 'take_profit(x)',
    summary:
      'Exit at close if a position gains fraction x from entry (number or series).',
    example: 'take_profit(0.20)',
    insertText: 'take_profit(0.20)',
  },
  {
    name: 'max_hold',
    group: 'Statements',
    signature: 'max_hold(bars)',
    summary: 'Close a position automatically after holding it for the given number of bars.',
    example: 'max_hold(20)',
    insertText: 'max_hold(20)',
  },
  {
    name: 'plot',
    group: 'Statements',
    signature: 'plot(x, "name")',
    summary: 'Record a series to inspect in the Plots tab of the results.',
    example: 'plot(sma(close, 200), "Trend average")',
    insertText: 'plot(sma(close, 50), "Average")',
  },
] as const

export function filterReferenceItems(
  items: readonly FunctionRefItem[],
  query: string
): FunctionRefItem[] {
  const trimmed = query.trim().toLowerCase()
  if (!trimmed) return [...items]
  const tokens = trimmed.split(/\s+/).filter(Boolean)
  return items.filter((item) => {
    const haystack = `${item.name} ${item.group} ${item.signature} ${item.summary}`.toLowerCase()
    return tokens.every((tok) => haystack.includes(tok))
  })
}
