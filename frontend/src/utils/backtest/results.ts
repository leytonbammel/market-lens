import type {
  BacktestProblemResponse,
  BacktestRequest,
  BacktestSettings,
  CalendarReturnItem,
  ExcludedAsset,
  TradeRow,
} from '../../api/backtestApi.ts'
import { serializeCsvRows } from '../csv.ts'
import { formatFixed, formatSigned } from '../numbers.ts'

export const DASH = '–'

export function formatBacktestPct(
  value: number | null | undefined,
  decimals = 1,
  signed = false
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH
  const scaled = value * 100
  return signed ? `${formatSigned(scaled, decimals)}%` : `${formatFixed(scaled, decimals)}%`
}

export function formatBacktestNumber(
  value: number | null | undefined,
  decimals = 2,
  signed = false
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH
  return signed ? formatSigned(value, decimals) : formatFixed(value, decimals)
}

export function formatBacktestMoney(
  value: number | null | undefined,
  currency: string | null = null
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH
  const abs = Math.abs(value)
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: abs >= 1000 ? 0 : 2,
    maximumFractionDigits: abs >= 1000 ? 0 : 2,
  })
  const sign = value < 0 ? '-' : ''
  if (currency) return `${sign}${currency} ${formatted}`
  return `${sign}$${formatted}`
}

export function formatExclusionReason(reason: string): string {
  switch (reason) {
    case 'rate':
      return 'rate or macro series (cannot be held as a position)'
    case 'gauge':
      return 'market gauge (cannot be held as a position)'
    case 'index':
      return 'price index (cannot be held directly)'
    case 'no_data':
    case 'missing':
      return 'no price history available in this range'
    case 'short':
    case 'too_short':
      return 'not enough history for the strategy warm-up'
    case 'non_positive':
      return 'contains zero or negative prices'
    default:
      return reason.replace(/_/g, ' ')
  }
}

export function describeBacktestProblem(problem: BacktestProblemResponse): {
  title: string
  detail: string
  nextStep: string
} {
  if (problem.reason === 'script') {
    const loc = problem.error.line ? ` on line ${problem.error.line}` : ''
    return {
      title: 'Script error',
      detail: `${problem.error.message}${loc}.`,
      nextStep: 'Fix the script in the editor above and run again.',
    }
  }
  if (problem.reason === 'no_series') {
    const list = problem.missing.join(', ')
    return {
      title: 'External series missing',
      detail: `The script references ${list}, which has no stored data yet.`,
      nextStep: 'Wait for data loading to finish or verify the series symbol.',
    }
  }
  if (problem.reason === 'no_assets') {
    const list = problem.excluded
      .map((item) => `${item.ticker} (${formatExclusionReason(item.reason)})`)
      .join('; ')
    return {
      title: 'No tradable assets',
      detail: list
        ? `None of the selected assets could be held: ${list}.`
        : 'None of the selected assets can be held as positions.',
      nextStep: 'Add at least one price-based asset (such as an ETF or stock) above.',
    }
  }
  if (problem.reason === 'warm_up') {
    const days = problem.lookback_days ?? 0
    return {
      title: 'Not enough history to warm up indicators',
      detail:
        days > 0
          ? `The strategy needs about ${days} days of earlier prices before the start date.`
          : 'There is not enough earlier price history before the start date.',
      nextStep: 'Shorten the indicator lookback parameters or choose a later start date.',
    }
  }
  return {
    title: 'No price history available',
    detail: 'No usable price data was found for the selected assets and date range.',
    nextStep: 'Check the date range or try a different set of assets.',
  }
}

export function formatAssumptionsSummary(
  settings: BacktestSettings,
  benchmark: string | null
): string {
  const parts: string[] = [
    formatBacktestMoney(settings.capital),
    `fee ${formatFixed(settings.fee * 100, 2)}%`,
    `slippage ${formatFixed(settings.slippage * 100, 2)}%`,
    settings.fill === 'same' ? 'same-close fill' : 'next-close fill',
    `max ${Math.round(settings.max_leverage * 100)}%`,
    settings.allow_short ? 'shorts on' : 'long only',
    `holdout ${Math.round(settings.holdout * 100)}%`,
    benchmark ? `vs ${benchmark}` : 'no benchmark',
  ]
  return parts.join(' · ')
}

/** Build a stable fingerprint of inputs so we can mark results stale when inputs change. */
export function buildRequestFingerprint(request: BacktestRequest): string {
  const sortedParams = Object.entries(request.params)
    .filter(([, v]) => Number.isFinite(v))
    .sort(([a], [b]) => a.localeCompare(b))
  return JSON.stringify({
    script: request.script,
    params: sortedParams,
    tickers: request.tickers,
    start: request.start,
    end: request.end,
    settings: request.settings,
    benchmark: request.benchmark,
    base: request.base,
    rf: request.rf,
  })
}

/** Compute drawdown series (fraction <= 0) from an equity curve. */
export function computeDrawdownSeries(values: readonly (number | null)[]): (number | null)[] {
  let peak = -Infinity
  return values.map((v) => {
    if (v === null || !Number.isFinite(v) || v <= 0) return null
    if (v > peak) peak = v
    return peak > 0 ? v / peak - 1 : 0
  })
}

export interface MonthlyMatrixRow {
  year: string
  months: Array<CalendarReturnItem | null>
  yearly: CalendarReturnItem | null
}

export const MONTH_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const

export function buildMonthlyMatrix(
  monthly: readonly CalendarReturnItem[],
  yearly: readonly CalendarReturnItem[]
): MonthlyMatrixRow[] {
  const byYear = new Map<string, MonthlyMatrixRow>()
  const ensure = (year: string): MonthlyMatrixRow => {
    let row = byYear.get(year)
    if (!row) {
      row = { year, months: Array<CalendarReturnItem | null>(12).fill(null), yearly: null }
      byYear.set(year, row)
    }
    return row
  }

  for (const item of monthly) {
    const [year, monthStr] = item.period.split('-')
    const mIdx = Number(monthStr) - 1
    if (!year || mIdx < 0 || mIdx > 11) continue
    ensure(year).months[mIdx] = item
  }

  for (const item of yearly) {
    if (!item.period) continue
    ensure(item.period).yearly = item
  }

  return Array.from(byYear.values()).sort((a, b) => b.year.localeCompare(a.year))
}

export function buildTradesCsv(trades: readonly TradeRow[]): string {
  const header = [
    'Ticker',
    'Side',
    'Entry Date',
    'Exit Date',
    'Entry Price',
    'Exit Price',
    'Days',
    'Return',
    'PnL',
    'Costs',
    'Exit Reason',
  ]
  const rows = trades.map((t) => [
    t.ticker,
    t.side,
    t.entry,
    t.exit ?? 'Open',
    t.entry_price,
    t.exit_price,
    t.days,
    t.return,
    t.pnl,
    t.costs,
    t.exit_reason,
  ])
  return serializeCsvRows([header, ...rows])
}

export function formatExcludedSummary(excluded: readonly ExcludedAsset[]): string {
  return excluded
    .map((item) => `${item.ticker} (${formatExclusionReason(item.reason)})`)
    .join(', ')
}
