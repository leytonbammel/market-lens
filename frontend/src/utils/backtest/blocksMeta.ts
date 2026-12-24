import type { BlockStrategy, Condition, Group, Op, Operand, OperandKind } from './blocks.ts'

export type OperandGroupName =
  | 'Price & averages'
  | 'Highs & lows'
  | 'Momentum'
  | 'Risk'
  | 'Calendar'
  | 'Number'

export interface OperandMeta {
  kind: OperandKind
  group: OperandGroupName
  label: string
  shortLabel: string
  meaning: string
  hasWindow: boolean
  minWindow: number
  defaultN?: number
  hasValue: boolean
  defaultValue?: number
  valueLabel?: string
  supportsTicker: boolean
  perAssetOnly?: boolean
  isPercent?: boolean
  canRank?: boolean
}

export const OPERAND_GROUPS: readonly OperandGroupName[] = [
  'Price & averages',
  'Highs & lows',
  'Momentum',
  'Risk',
  'Calendar',
  'Number',
]

export const OPERAND_META: Record<OperandKind, OperandMeta> = {
  price: {
    kind: 'price',
    group: 'Price & averages',
    label: 'Price (close)',
    shortLabel: 'price',
    meaning: 'Adjusted closing price on each trading day.',
    hasWindow: false,
    minWindow: 1,
    hasValue: false,
    supportsTicker: true,
    canRank: true,
  },
  volume: {
    kind: 'volume',
    group: 'Price & averages',
    label: 'Volume',
    shortLabel: 'volume',
    meaning: 'Daily traded share volume (Yahoo tickers only).',
    hasWindow: false,
    minWindow: 1,
    hasValue: false,
    supportsTicker: false,
    canRank: true,
  },
  volume_sma: {
    kind: 'volume_sma',
    group: 'Price & averages',
    label: 'Volume average over N bars',
    shortLabel: 'volume average',
    meaning: 'Simple moving average of daily volume over the last N bars.',
    hasWindow: true,
    minWindow: 2,
    defaultN: 20,
    hasValue: false,
    supportsTicker: false,
    canRank: true,
  },
  sma: {
    kind: 'sma',
    group: 'Price & averages',
    label: 'Simple average (SMA)',
    shortLabel: 'SMA',
    meaning: 'Average closing price over the last N bars.',
    hasWindow: true,
    minWindow: 1,
    defaultN: 50,
    hasValue: false,
    supportsTicker: true,
    canRank: true,
  },
  ema: {
    kind: 'ema',
    group: 'Price & averages',
    label: 'Exponential average (EMA)',
    shortLabel: 'EMA',
    meaning: 'Weighted average that reacts faster to recent bars.',
    hasWindow: true,
    minWindow: 1,
    defaultN: 20,
    hasValue: false,
    supportsTicker: true,
    canRank: true,
  },
  lag: {
    kind: 'lag',
    group: 'Price & averages',
    label: 'Past price (Lag)',
    shortLabel: 'price N bars ago',
    meaning: 'Closing price from N bars earlier.',
    hasWindow: true,
    minWindow: 1,
    defaultN: 5,
    hasValue: false,
    supportsTicker: true,
    canRank: true,
  },
  highest: {
    kind: 'highest',
    group: 'Highs & lows',
    label: 'Prior N-bar high',
    shortLabel: 'prior high',
    meaning: 'Highest close over the previous N bars (ending yesterday).',
    hasWindow: true,
    minWindow: 1,
    defaultN: 55,
    hasValue: false,
    supportsTicker: true,
    canRank: true,
  },
  lowest: {
    kind: 'lowest',
    group: 'Highs & lows',
    label: 'Prior N-bar low',
    shortLabel: 'prior low',
    meaning: 'Lowest close over the previous N bars (ending yesterday).',
    hasWindow: true,
    minWindow: 1,
    defaultN: 20,
    hasValue: false,
    supportsTicker: true,
    canRank: true,
  },
  bollinger_upper: {
    kind: 'bollinger_upper',
    group: 'Highs & lows',
    label: 'Bollinger upper band',
    shortLabel: 'upper Bollinger band',
    meaning: 'Moving average plus K standard deviations.',
    hasWindow: true,
    minWindow: 2,
    defaultN: 20,
    hasValue: true,
    defaultValue: 2,
    valueLabel: 'width (std devs)',
    supportsTicker: true,
    canRank: true,
  },
  bollinger_lower: {
    kind: 'bollinger_lower',
    group: 'Highs & lows',
    label: 'Bollinger lower band',
    shortLabel: 'lower Bollinger band',
    meaning: 'Moving average minus K standard deviations.',
    hasWindow: true,
    minWindow: 2,
    defaultN: 20,
    hasValue: true,
    defaultValue: 2,
    valueLabel: 'width (std devs)',
    supportsTicker: true,
    canRank: true,
  },
  roc: {
    kind: 'roc',
    group: 'Momentum',
    label: 'Return over N bars (ROC)',
    shortLabel: 'return',
    meaning: 'Percentage change in price over the last N bars.',
    hasWindow: true,
    minWindow: 1,
    defaultN: 126,
    hasValue: false,
    supportsTicker: true,
    isPercent: true,
    canRank: true,
  },
  rsi: {
    kind: 'rsi',
    group: 'Momentum',
    label: 'RSI (0–100)',
    shortLabel: 'RSI',
    meaning: 'Relative Strength Index: low (<30) is oversold, high (>70) is overbought.',
    hasWindow: true,
    minWindow: 1,
    defaultN: 14,
    hasValue: false,
    supportsTicker: true,
    canRank: true,
  },
  macd: {
    kind: 'macd',
    group: 'Momentum',
    label: 'MACD line (12, 26)',
    shortLabel: 'MACD',
    meaning: 'Difference between the 12-bar and 26-bar exponential averages.',
    hasWindow: false,
    minWindow: 1,
    hasValue: false,
    supportsTicker: true,
    canRank: true,
  },
  macd_signal: {
    kind: 'macd_signal',
    group: 'Momentum',
    label: 'MACD signal line',
    shortLabel: 'MACD signal',
    meaning: 'Smoothed exponential average of the MACD line.',
    hasWindow: true,
    minWindow: 1,
    defaultN: 9,
    hasValue: false,
    supportsTicker: true,
    canRank: true,
  },
  slope: {
    kind: 'slope',
    group: 'Momentum',
    label: 'Trend slope (yearly)',
    shortLabel: 'trend slope',
    meaning: 'Annualized log-price trend rate over N bars.',
    hasWindow: true,
    minWindow: 3,
    defaultN: 90,
    hasValue: false,
    supportsTicker: true,
    isPercent: true,
    canRank: true,
  },
  rank_roc: {
    kind: 'rank_roc',
    group: 'Momentum',
    label: 'Return rank across assets',
    shortLabel: 'return rank',
    meaning: 'Rank of this asset’s N-bar return across all selected assets (1 is highest).',
    hasWindow: true,
    minWindow: 1,
    defaultN: 126,
    hasValue: false,
    supportsTicker: false,
    perAssetOnly: true,
    canRank: false,
  },
  volatility: {
    kind: 'volatility',
    group: 'Risk',
    label: 'Volatility (yearly)',
    shortLabel: 'volatility',
    meaning: 'Annualized price swings over the last N bars.',
    hasWindow: true,
    minWindow: 2,
    defaultN: 60,
    hasValue: false,
    supportsTicker: true,
    isPercent: true,
    canRank: true,
  },
  zscore: {
    kind: 'zscore',
    group: 'Risk',
    label: 'Z-score',
    shortLabel: 'z-score',
    meaning: 'How many standard deviations price is from its N-bar average.',
    hasWindow: true,
    minWindow: 2,
    defaultN: 20,
    hasValue: false,
    supportsTicker: true,
    canRank: true,
  },
  drawdown: {
    kind: 'drawdown',
    group: 'Risk',
    label: 'Drawdown from peak',
    shortLabel: 'drawdown',
    meaning: 'Decline from the N-bar high (negative %, e.g. -10% is 10% off peak).',
    hasWindow: true,
    minWindow: 1,
    defaultN: 63,
    hasValue: false,
    supportsTicker: true,
    isPercent: true,
    canRank: true,
  },
  percentile: {
    kind: 'percentile',
    group: 'Risk',
    label: 'Percentile (0–100%)',
    shortLabel: 'percentile',
    meaning: 'Where today’s price sits within its last N bars (0% = lowest, 100% = highest).',
    hasWindow: true,
    minWindow: 1,
    defaultN: 252,
    hasValue: false,
    supportsTicker: true,
    isPercent: true,
    canRank: true,
  },
  month: {
    kind: 'month',
    group: 'Calendar',
    label: 'Calendar month (1–12)',
    shortLabel: 'month',
    meaning: 'Month of the year (1 = January, 12 = December).',
    hasWindow: false,
    minWindow: 1,
    hasValue: false,
    supportsTicker: false,
    canRank: false,
  },
  weekday: {
    kind: 'weekday',
    group: 'Calendar',
    label: 'Day of week (0–4)',
    shortLabel: 'weekday',
    meaning: 'Trading weekday (0 = Monday through 4 = Friday).',
    hasWindow: false,
    minWindow: 1,
    hasValue: false,
    supportsTicker: false,
    canRank: false,
  },
  number: {
    kind: 'number',
    group: 'Number',
    label: 'Fixed number',
    shortLabel: 'number',
    meaning: 'A constant threshold or value (exposed as a tunable parameter).',
    hasWindow: false,
    minWindow: 1,
    hasValue: true,
    defaultValue: 0,
    supportsTicker: false,
    canRank: false,
  },
}

export const ALL_OPERAND_KINDS = Object.keys(OPERAND_META) as OperandKind[]

export const OP_LABELS: Record<Op, { label: string; prose: string }> = {
  '>': { label: 'is above', prose: 'is above' },
  '>=': { label: 'is at or above', prose: 'is at or above' },
  '<': { label: 'is below', prose: 'is below' },
  '<=': { label: 'is at or below', prose: 'is at or below' },
  crosses_above: { label: 'crosses above', prose: 'crosses above' },
  crosses_below: { label: 'crosses below', prose: 'crosses below' },
}

export const ALL_OPS: readonly Op[] = ['>', '>=', '<', '<=', 'crosses_above', 'crosses_below']

export const REBALANCE_OPTIONS: readonly {
  value: BlockStrategy['rebalance']
  label: string
  meaning: string
}[] = [
  { value: 'signal', label: 'On signal', meaning: 'Trade only when entries, exits, or picks change.' },
  { value: 'daily', label: 'Daily', meaning: 'Rebalance weights on every trading day.' },
  { value: 'weekly', label: 'Weekly', meaning: 'Rebalance on the first trading day of each week.' },
  { value: 'monthly', label: 'Monthly', meaning: 'Rebalance on the first trading day of each month.' },
  { value: 'quarterly', label: 'Quarterly', meaning: 'Rebalance at the start of each quarter.' },
  { value: 'yearly', label: 'Yearly', meaning: 'Rebalance on the first trading day of each year.' },
]

export const RESERVED_LANG_NAMES: ReadonlySet<string> = new Set([
  // Python keywords
  'and', 'as', 'assert', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except',
  'False', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'None',
  'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'True', 'try', 'while', 'with', 'yield',
  // Backtest language built-ins
  'close', 'range', 'series', 'param',
  'sma', 'ema', 'wma', 'median',
  'highest', 'lowest', 'sum', 'count',
  'lag', 'change', 'roc', 'returns',
  'stdev', 'volatility', 'drawdown', 'zscore', 'correlation', 'beta', 'slope',
  'rsi', 'macd', 'macd_signal', 'percentile', 'bollinger',
  'crosses_above', 'crosses_below', 'bars_since', 'every', 'any_in',
  'rank', 'top', 'bottom', 'average', 'normalize',
  'month', 'weekday', 'day', 'year',
  'abs', 'min', 'max', 'sqrt', 'log', 'exp', 'sign', 'clip', 'where', 'known',
  'enter', 'exit', 'enter_short', 'exit_short', 'target', 'allocate', 'max_positions',
  'rebalance', 'stop_loss', 'trailing_stop', 'take_profit', 'max_hold', 'plot',
])

export function isPercentOperand(kind: OperandKind): boolean {
  return Boolean(OPERAND_META[kind].isPercent)
}

export function createDefaultOperand(kind: OperandKind): Operand {
  const meta = OPERAND_META[kind]
  const op: Operand = { kind }
  if (meta.hasWindow && meta.defaultN !== undefined) op.n = meta.defaultN
  if (meta.hasValue && meta.defaultValue !== undefined) op.value = meta.defaultValue
  return op
}

/** Sensible right-hand operand when the user changes the left-hand operand kind. */
export function defaultCompanionOperand(leftKind: OperandKind, op: Op): Operand {
  switch (leftKind) {
    case 'rsi':
      return { kind: 'number', value: op === '<' || op === '<=' || op === 'crosses_below' ? 30 : 70 }
    case 'roc':
      return { kind: 'number', value: 0 }
    case 'drawdown':
      return { kind: 'number', value: -0.1 }
    case 'volatility':
      return { kind: 'number', value: 0.2 }
    case 'zscore':
      return { kind: 'number', value: op === '<' || op === '<=' ? -2 : 2 }
    case 'percentile':
      return { kind: 'number', value: op === '<' || op === '<=' ? 0.2 : 0.8 }
    case 'slope':
      return { kind: 'number', value: 0 }
    case 'rank_roc':
      return { kind: 'number', value: 2 }
    case 'macd':
      return { kind: 'macd_signal', n: 9 }
    case 'month':
      return { kind: 'number', value: 11 }
    case 'weekday':
      return { kind: 'number', value: 0 }
    case 'price':
      return { kind: 'sma', n: 200 }
    case 'sma':
      return { kind: 'sma', n: 200 }
    case 'ema':
      return { kind: 'ema', n: 50 }
    default:
      return { kind: 'number', value: 0 }
  }
}

let idCounter = 1
export function nextBlockId(prefix = 'blk'): string {
  idCounter += 1
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`
}

export function createDefaultCondition(id?: string): Condition {
  return {
    id: id ?? nextBlockId('cond'),
    type: 'condition',
    left: { kind: 'price' },
    op: '>',
    right: { kind: 'sma', n: 200 },
  }
}

export function createDefaultGroup(id?: string, items?: (Condition | Group)[]): Group {
  return {
    id: id ?? nextBlockId('grp'),
    type: 'group',
    join: 'all',
    items: items ?? [createDefaultCondition()],
  }
}

export function createDefaultBlockStrategy(): BlockStrategy {
  return {
    version: 1,
    style: 'rules',
    enter: {
      id: 'enter-root',
      type: 'group',
      join: 'all',
      items: [
        {
          id: 'enter-1',
          type: 'condition',
          left: { kind: 'price' },
          op: '>',
          right: { kind: 'sma', n: 200 },
        },
      ],
    },
    exit: null,
    short: null,
    size: { method: 'slots', n: 60 },
    limit: null,
    rotation: {
      score: { kind: 'roc', n: 126 },
      keep: 2,
      order: 'highest',
      onlyIf: null,
    },
    mix: {
      method: 'equal',
      n: 60,
      volatility: 0.12,
      weights: {},
    },
    pair: {
      assetA: 'SPY',
      assetB: 'QQQ',
      window: 120,
      entryZ: 1.5,
      exitZ: 0.2,
      legPct: 50,
    },
    rebalance: 'signal',
    rebalanceDrift: 0,
    stops: { loss: 0, trail: 0, gain: 0, days: 0 },
  }
}
