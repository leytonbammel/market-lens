import type { BacktestSettings } from '../../api/backtestApi.ts'
import type { BlockStrategy } from './blocks.ts'
import { createDefaultBlockStrategy } from './blocksMeta.ts'

export type TemplateGroup =
  | 'Baseline'
  | 'Trend'
  | 'Mean Reversion'
  | 'Rotation'
  | 'Risk & Sizing'
  | 'Macro'
  | 'Long / Short'

export interface BacktestTemplate {
  id: string
  name: string
  group: TemplateGroup
  summary: string
  explain: string
  script: string
  blocks?: BlockStrategy
  settings?: Partial<BacktestSettings>
}

function makeBlocks(patch: Partial<BlockStrategy>): BlockStrategy {
  return { ...createDefaultBlockStrategy(), ...patch }
}

export const BACKTEST_TEMPLATES: readonly BacktestTemplate[] = [
  {
    id: 'equal-rebalance',
    name: 'Equal-weight monthly rebalance',
    group: 'Baseline',
    summary: 'Hold every selected asset at equal weight and reset weights each month.',
    explain:
      'Divides equity evenly across all assets and trims winners back to equal share on the first trading day of each month.',
    script: `# Hold every asset with equal target weights.
# target() sets the desired share of equity per asset.
weight = param("Total exposure", 1.0, 0.2, 1.0, 0.1)
target(normalize(where(known(close), 1, 0)) * weight)
rebalance("monthly")`,
    blocks: makeBlocks({
      style: 'mix',
      mix: { method: 'equal', n: 60, volatility: 0.12 },
      rebalance: 'monthly',
    }),
  },
  {
    id: 'trend-sma',
    name: 'Price above long average',
    group: 'Trend',
    summary: 'Hold an asset only while its close stays above its long moving average.',
    explain:
      'Stays invested during sustained uptrends and steps aside to cash when price falls below the moving average.',
    script: `# Enter when close is above its simple moving average (SMA).
# Without exit(), the position closes when enter() becomes false.
n = param("Trend days", 200, 20, 300, 10)
avg = sma(close, n)
enter(close > avg)
allocate("slots")
plot(avg, "Moving average")`,
    blocks: makeBlocks({
      style: 'rules',
      enter: {
        id: 'tpl-trend-enter',
        type: 'group',
        join: 'all',
        items: [
          {
            id: 'tpl-trend-c1',
            type: 'condition',
            left: { kind: 'price' },
            op: '>',
            right: { kind: 'sma', n: 200 },
          },
        ],
      },
      exit: null,
      size: { method: 'slots', n: 60 },
      rebalance: 'signal',
    }),
  },
  {
    id: 'ma-cross',
    name: 'Fast / slow average cross',
    group: 'Trend',
    summary: 'Enter when a fast average crosses above a slow average; exit on the reverse cross.',
    explain:
      'Uses two moving averages to filter out daily noise and hold while short-term trend leads long-term trend.',
    script: `# Enter on a fast-over-slow crossover and exit when it reverses.
fast_n = param("Fast days", 50, 10, 120, 5)
slow_n = param("Slow days", 200, 60, 300, 10)
fast = sma(close, fast_n)
slow = sma(close, slow_n)
enter(crosses_above(fast, slow))
exit(crosses_below(fast, slow))
allocate("slots")
plot(fast, "Fast average")
plot(slow, "Slow average")`,
    blocks: makeBlocks({
      style: 'rules',
      enter: {
        id: 'tpl-mac-enter',
        type: 'group',
        join: 'all',
        items: [
          {
            id: 'tpl-mac-e1',
            type: 'condition',
            left: { kind: 'sma', n: 50 },
            op: 'crosses_above',
            right: { kind: 'sma', n: 200 },
          },
        ],
      },
      exit: {
        id: 'tpl-mac-exit',
        type: 'group',
        join: 'all',
        items: [
          {
            id: 'tpl-mac-x1',
            type: 'condition',
            left: { kind: 'sma', n: 50 },
            op: 'crosses_below',
            right: { kind: 'sma', n: 200 },
          },
        ],
      },
      size: { method: 'slots', n: 60 },
      rebalance: 'signal',
    }),
  },
  {
    id: 'rsi-pullback',
    name: 'RSI pullback in an uptrend',
    group: 'Mean Reversion',
    summary: 'Enter after a short-term RSI dip while the long-term trend is still up.',
    explain:
      'Looks for oversold pullbacks inside a rising trend and exits once momentum recovers above the exit RSI level.',
    script: `# Enter on a short-term RSI dip while price is above its long trend.
trend_n = param("Trend days", 200, 50, 300, 10)
rsi_n = param("RSI days", 14, 2, 30, 1)
entry_rsi = param("Entry RSI", 35, 15, 50, 5)
exit_rsi = param("Exit RSI", 65, 50, 85, 5)
r = rsi(close, rsi_n)
enter((close > sma(close, trend_n)) and (r < entry_rsi))
exit(r > exit_rsi)
allocate("held")`,
    blocks: makeBlocks({
      style: 'rules',
      enter: {
        id: 'tpl-rsi-enter',
        type: 'group',
        join: 'all',
        items: [
          {
            id: 'tpl-rsi-e1',
            type: 'condition',
            left: { kind: 'price' },
            op: '>',
            right: { kind: 'sma', n: 200 },
          },
          {
            id: 'tpl-rsi-e2',
            type: 'condition',
            left: { kind: 'rsi', n: 14 },
            op: '<',
            right: { kind: 'number', value: 35 },
          },
        ],
      },
      exit: {
        id: 'tpl-rsi-exit',
        type: 'group',
        join: 'all',
        items: [
          {
            id: 'tpl-rsi-x1',
            type: 'condition',
            left: { kind: 'rsi', n: 14 },
            op: '>',
            right: { kind: 'number', value: 65 },
          },
        ],
      },
      size: { method: 'held', n: 60 },
      rebalance: 'signal',
    }),
  },
  {
    id: 'breakout',
    name: 'N-day breakout channel',
    group: 'Trend',
    summary: 'Enter when price breaks above its prior N-day high; exit below a shorter low.',
    explain:
      'Classic channel breakout: lag(..., 1) compares today against yesterday’s channel so there is no look-ahead.',
    script: `# Compare today's close with the prior N-day high and exit low.
entry_n = param("Breakout days", 55, 15, 150, 5)
exit_n = param("Exit low days", 20, 5, 80, 5)
high_band = lag(highest(close, entry_n), 1)
low_band = lag(lowest(close, exit_n), 1)
enter(close > high_band)
exit(close < low_band)
allocate("slots")
plot(high_band, "Breakout high")
plot(low_band, "Exit low")`,
    blocks: makeBlocks({
      style: 'rules',
      enter: {
        id: 'tpl-brk-enter',
        type: 'group',
        join: 'all',
        items: [
          {
            id: 'tpl-brk-e1',
            type: 'condition',
            left: { kind: 'price' },
            op: '>',
            right: { kind: 'highest', n: 55 },
          },
        ],
      },
      exit: {
        id: 'tpl-brk-exit',
        type: 'group',
        join: 'all',
        items: [
          {
            id: 'tpl-brk-x1',
            type: 'condition',
            left: { kind: 'price' },
            op: '<',
            right: { kind: 'lowest', n: 20 },
          },
        ],
      },
      size: { method: 'slots', n: 60 },
      rebalance: 'signal',
    }),
  },
  {
    id: 'momentum-rotation',
    name: 'Momentum rotation (top N)',
    group: 'Rotation',
    summary: 'Hold the top N assets by trailing return, rebalanced monthly.',
    explain:
      'Ranks all selected assets by their past return and updates target weights in the strongest performers on the first trading day of each month.',
    script: `# Rank assets across the basket by trailing rate of change (roc).
# target() with rebalance("monthly") updates holdings once a month.
lookback = param("Lookback days", 126, 21, 252, 21)
picks = param("Top assets", 2, 1, 10, 1)
score = roc(close, lookback)
target(normalize(where(top(score, picks), 1, 0)))
rebalance("monthly")`,
    blocks: makeBlocks({
      style: 'rotation',
      rotation: {
        score: { kind: 'roc', n: 126 },
        keep: 2,
        order: 'highest',
        onlyIf: null,
      },
      rebalance: 'monthly',
    }),
  },
  {
    id: 'dual-momentum',
    name: 'Dual momentum',
    group: 'Rotation',
    summary: 'Hold the top N assets only when their trailing return is also positive.',
    explain:
      'Combines relative strength across assets with an absolute trend check each month, leaving unused slots in cash during broad downturns.',
    script: `# Relative momentum (top N) plus absolute momentum (return > 0), updated monthly.
lookback = param("Lookback days", 126, 21, 252, 21)
picks = param("Top assets", 2, 1, 10, 1)
ret = roc(close, lookback)
target(where(top(ret, picks) and (ret > 0), 1, 0) / picks)
rebalance("monthly")`,
    blocks: makeBlocks({
      style: 'rotation',
      rotation: {
        score: { kind: 'roc', n: 126 },
        keep: 2,
        order: 'highest',
        onlyIf: {
          id: 'tpl-dm-filter',
          type: 'group',
          join: 'all',
          items: [
            {
              id: 'tpl-dm-f1',
              type: 'condition',
              left: { kind: 'roc', n: 126 },
              op: '>',
              right: { kind: 'number', value: 0 },
            },
          ],
        },
      },
      rebalance: 'monthly',
    }),
  },
  {
    id: 'inv-vol',
    name: 'Inverse volatility weights',
    group: 'Risk & Sizing',
    summary: 'Size every asset inversely to its recent volatility, rebalanced monthly.',
    explain:
      'Gives calmer assets larger positions and volatile assets smaller positions so no single asset dominates total swings.',
    script: `# Weight each asset by 1 / volatility, normalized to sum to 1.
vol_n = param("Volatility days", 60, 15, 180, 5)
v = volatility(close, vol_n)
inv = where(v > 0, 1 / v, 0)
target(normalize(inv))
rebalance("monthly")`,
    blocks: makeBlocks({
      style: 'mix',
      mix: { method: 'inverse_volatility', n: 60, volatility: 0.12 },
      rebalance: 'monthly',
    }),
  },
  {
    id: 'vol-target',
    name: 'Volatility target',
    group: 'Risk & Sizing',
    summary: 'Scale equal-weight exposure up or down to aim for a steady yearly volatility.',
    explain:
      'Reduces exposure when markets turn choppy and increases it (up to the cap) during calmer stretches.',
    script: `# Scale each asset's weight to target a chosen yearly volatility.
target_vol = param("Target vol", 0.12, 0.04, 0.30, 0.02)
vol_n = param("Volatility days", 40, 15, 120, 5)
v = volatility(close, vol_n)
raw = where(v > 0, target_vol / v, 0)
scaled = clip(raw, 0, 1)
target(normalize(where(known(close), 1, 0)) * scaled)
rebalance("monthly")`,
    blocks: makeBlocks({
      style: 'mix',
      mix: { method: 'fixed_volatility', n: 40, volatility: 0.12 },
      rebalance: 'monthly',
    }),
  },
  {
    id: 'bollinger-reversion',
    name: 'Bollinger band reversion',
    group: 'Mean Reversion',
    summary: 'Enter when price drops below the lower Bollinger band; exit back at the average.',
    explain:
      'Looks for stretched short-term drops relative to recent volatility and exits once price returns to its mean.',
    script: `# bollinger(close, n, -k) is the lower band k standard deviations below SMA.
n = param("Band days", 20, 10, 60, 5)
k = param("Band width", 2.0, 1.0, 3.0, 0.25)
lower = bollinger(close, n, -k)
mid = sma(close, n)
enter(close < lower)
exit(close > mid)
allocate("slots")
plot(lower, "Lower band")
plot(mid, "Middle average")`,
    blocks: makeBlocks({
      style: 'rules',
      enter: {
        id: 'tpl-bb-enter',
        type: 'group',
        join: 'all',
        items: [
          {
            id: 'tpl-bb-e1',
            type: 'condition',
            left: { kind: 'price' },
            op: '<',
            right: { kind: 'bollinger_lower', n: 20, value: 2 },
          },
        ],
      },
      exit: {
        id: 'tpl-bb-exit',
        type: 'group',
        join: 'all',
        items: [
          {
            id: 'tpl-bb-x1',
            type: 'condition',
            left: { kind: 'price' },
            op: '>',
            right: { kind: 'sma', n: 20 },
          },
        ],
      },
      size: { method: 'slots', n: 60 },
      rebalance: 'signal',
    }),
  },
  {
    id: 'drawdown-dip',
    name: 'Drawdown dip re-entry',
    group: 'Mean Reversion',
    summary: 'Enter when an asset has fallen X% from its recent high; exit on recovery.',
    explain:
      'Waits for a meaningful pullback from a rolling peak, holds through the rebound, and uses a stop-loss as a floor.',
    script: `# drawdown(close, n) is negative (e.g. -0.10 means 10% below the n-day high).
lookback = param("Peak days", 63, 20, 252, 10)
dip = param("Dip depth", 0.08, 0.03, 0.25, 0.01)
recover = param("Exit depth", 0.02, 0.0, 0.10, 0.01)
dd = drawdown(close, lookback)
enter(dd <= -dip)
exit(dd >= -recover)
stop_loss(0.15)
allocate("slots")`,
    blocks: makeBlocks({
      style: 'rules',
      enter: {
        id: 'tpl-dd-enter',
        type: 'group',
        join: 'all',
        items: [
          {
            id: 'tpl-dd-e1',
            type: 'condition',
            left: { kind: 'drawdown', n: 63 },
            op: '<=',
            right: { kind: 'number', value: -0.08 },
          },
        ],
      },
      exit: {
        id: 'tpl-dd-exit',
        type: 'group',
        join: 'all',
        items: [
          {
            id: 'tpl-dd-x1',
            type: 'condition',
            left: { kind: 'drawdown', n: 63 },
            op: '>=',
            right: { kind: 'number', value: -0.02 },
          },
        ],
      },
      size: { method: 'slots', n: 60 },
      rebalance: 'signal',
      stops: { loss: 0.15, trail: 0, gain: 0, days: 0 },
    }),
  },
  {
    id: 'yield-curve',
    name: 'Yield-curve macro filter',
    group: 'Macro',
    summary: 'Hold assets when the US 10Y–2Y Treasury spread is above a threshold.',
    explain:
      'Uses FRED:T10Y2Y as a shared macro signal across all assets (delayed conservatively to its release date).',
    script: `# series("FRED:T10Y2Y") loads the 10Y-2Y Treasury yield spread for all assets.
floor = param("Spread floor", 0.0, -1.0, 1.0, 0.1)
spread = series("FRED:T10Y2Y")
enter(spread > floor)
allocate("slots")
plot(spread, "10Y-2Y spread")`,
    blocks: makeBlocks({
      style: 'rules',
      enter: {
        id: 'tpl-yc-enter',
        type: 'group',
        join: 'all',
        items: [
          {
            id: 'tpl-yc-e1',
            type: 'condition',
            left: { kind: 'price', ticker: 'FRED:T10Y2Y' },
            op: '>',
            right: { kind: 'number', value: 0 },
          },
        ],
      },
      exit: null,
      size: { method: 'slots', n: 60 },
      rebalance: 'signal',
    }),
  },
  {
    id: 'long-short-momentum',
    name: 'Long / short momentum',
    group: 'Long / Short',
    summary: 'Hold top momentum assets long and bottom momentum assets short, monthly.',
    explain:
      'Pairs long positions in recent leaders with short positions in recent laggards each month. Requires short positions enabled.',
    settings: { allow_short: true },
    script: `# Requires "Short positions" enabled in Assumptions.
# Negative target weights open short positions, updated monthly.
lookback = param("Lookback days", 126, 21, 252, 21)
picks = param("Assets per side", 1, 1, 5, 1)
ret = roc(close, lookback)
long_w = where(top(ret, picks), 0.5 / picks, 0)
short_w = where(bottom(ret, picks), -0.5 / picks, 0)
target(long_w + short_w)
rebalance("monthly")`,
  },
] as const

export const SUGGESTED_TEMPLATE_IDS = ['trend-sma', 'momentum-rotation', 'inv-vol'] as const

export function getTemplateById(id: string): BacktestTemplate | undefined {
  return BACKTEST_TEMPLATES.find((t) => t.id === id)
}

export function getDefaultTemplate(): BacktestTemplate {
  return BACKTEST_TEMPLATES[1] // Price above long average
}
