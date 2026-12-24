import type {
  BacktestProblemResponse,
  BacktestRequest,
  BacktestSettings,
  BacktestSuccessResponse,
  CalendarReturnItem,
  CheckParam,
  ComparisonSeries,
  ExcludedAsset,
  TradeRow,
} from '../../api/backtestApi.ts'
import { serializeCsvRows } from '../csv.ts'
import { formatFixed, formatSigned } from '../numbers.ts'

export const DASH = '–'
export const HOLDING_LABEL = 'Holding'
export const HOLDING_EXPLANATION = 'All assets held in equal weights, rebalanced monthly'

export function getComparisonLabel(comp: Pick<ComparisonSeries, 'id' | 'label'>): string {
  return comp.id === 'hold' ? HOLDING_LABEL : comp.label
}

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

export function formatExitReason(reason: string | null | undefined): string {
  if (!reason) return 'Still open'
  switch (reason) {
    case 'rule':
      return 'Exit rule'
    case 'target':
      return 'Target weight'
    case 'stop_loss':
      return 'Stop loss'
    case 'trailing_stop':
      return 'Trailing stop'
    case 'take_profit':
      return 'Take profit'
    case 'max_hold':
      return 'Max hold'
    case 'data_ended':
      return 'No more prices'
    default:
      return reason.replace(/_/g, ' ')
  }
}

export function formatExclusionReason(reason: string): string {
  switch (reason) {
    case 'not_investable':
      return 'a rate or economic level: usable in rules with series(), but it cannot be held'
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
    case 'non_positive_price':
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

export function formatAssetCostsSummary(
  assetCosts: Readonly<Record<string, number>> | undefined
): string {
  if (!assetCosts) return ''
  const entries = Object.entries(assetCosts)
    .filter(([, v]) => Number.isFinite(v))
    .sort(([a], [b]) => a.localeCompare(b))
  if (entries.length === 0) return ''
  return entries
    .map(([t, v]) => {
      const pct = Number((v * 100).toFixed(4))
      return `${t} ${pct}%`
    })
    .join(', ')
}

export function formatAssumptionsSummary(
  settings: BacktestSettings,
  benchmark: string | null
): string {
  const customCosts = formatAssetCostsSummary(settings.asset_costs)
  const parts: string[] = [
    formatBacktestMoney(settings.capital),
    ...(settings.deposit > 0 ? [`+${formatBacktestMoney(settings.deposit)}/mo`] : []),
    `fee ${formatFixed(settings.fee * 100, 2)}%`,
    `slippage ${formatFixed(settings.slippage * 100, 2)}%`,
    ...(customCosts ? [`custom costs: ${customCosts}`] : []),
    settings.fill === 'same' ? 'same-close fill' : 'next-close fill',
    `max ${Math.round(settings.max_leverage * 100)}%`,
    settings.allow_short ? 'shorts on' : 'long only',
    `holdout ${Math.round(settings.holdout * 100)}%`,
    benchmark ? `vs ${benchmark}` : 'no benchmark',
  ]
  return parts.join(' · ')
}

/**
 * Reconcile saved params against the script's declared params:
 * drop names no longer declared, and clamp out-of-range values into [min, max].
 */
export function resolveScriptParams(
  declared: readonly CheckParam[],
  saved: Readonly<Record<string, number>>
): { resolved: Record<string, number>; adjusted: boolean } {
  const resolved: Record<string, number> = {}
  const declaredMap = new Map<string, CheckParam>()
  for (const p of declared) declaredMap.set(p.name, p)

  let adjusted = false
  for (const [key, val] of Object.entries(saved)) {
    const spec = declaredMap.get(key)
    if (!spec) {
      adjusted = true
      continue
    }
    if (!Number.isFinite(val)) {
      resolved[key] = spec.default
      adjusted = true
      continue
    }
    let next = val
    if (spec.min !== null && Number.isFinite(spec.min) && next < spec.min) {
      next = spec.min
      adjusted = true
    }
    if (spec.max !== null && Number.isFinite(spec.max) && next > spec.max) {
      next = spec.max
      adjusted = true
    }
    if (spec.whole) {
      const rounded = Math.round(next)
      if (rounded !== next) {
        next = rounded
        adjusted = true
      }
    }
    resolved[key] = next
  }

  return { resolved, adjusted }
}

/** Build a stable fingerprint of inputs so we can mark results stale when inputs change. */
export function buildRequestFingerprint(request: BacktestRequest): string {
  const sortedParams = Object.entries(request.params)
    .filter(([, v]) => Number.isFinite(v))
    .sort(([a], [b]) => a.localeCompare(b))
  const sortedAssetCosts = Object.entries(request.settings.asset_costs ?? {})
    .filter(([, v]) => Number.isFinite(v))
    .sort(([a], [b]) => a.localeCompare(b))
  return JSON.stringify({
    script: request.script,
    params: sortedParams,
    tickers: request.tickers,
    start: request.start,
    end: request.end,
    settings: {
      ...request.settings,
      asset_costs: sortedAssetCosts,
    },
    benchmark: request.benchmark,
    base: request.base,
    rf: request.rf,
  })
}

/** Compute drawdown series (fraction <= 0) from an equity curve; wipe-out (<=0) is -1 (-100%). */
export function computeDrawdownSeries(values: readonly (number | null)[]): (number | null)[] {
  let peak = -Infinity
  return values.map((v) => {
    if (v === null || !Number.isFinite(v)) return null
    if (v <= 0) return peak > 0 ? -1 : null
    if (v > peak) peak = v
    return peak > 0 ? v / peak - 1 : 0
  })
}

/** Compute per-calendar-year returns from an equity line (e.g. the equal-weight hold line). */
export function computeHoldYearlyReturns(
  dates: readonly string[],
  values: readonly (number | null)[]
): Record<string, number | null> {
  const result: Record<string, number | null> = {}
  if (dates.length === 0 || dates.length !== values.length) return result

  // Group valid (date, value) points by year; each year compounds from prior year's last value
  // (or its own first value for the opening year).
  const yearsOrder: string[] = []
  const firstByYear = new Map<string, number>()
  const lastByYear = new Map<string, number>()

  for (let i = 0; i < dates.length; i += 1) {
    const val = values[i]
    if (val === null || !Number.isFinite(val)) continue
    const year = dates[i].slice(0, 4)
    if (!firstByYear.has(year)) {
      firstByYear.set(year, val)
      yearsOrder.push(year)
    }
    lastByYear.set(year, val)
  }

  let prevYearEnd: number | null = null
  for (const year of yearsOrder) {
    const base = prevYearEnd ?? firstByYear.get(year) ?? null
    const end = lastByYear.get(year) ?? null
    if (base !== null && end !== null && base > 0) {
      result[year] = end / base - 1
    } else {
      result[year] = null
    }
    if (end !== null && end > 0) {
      prevYearEnd = end
    }
  }

  return result
}

export interface MonthlyMatrixRow {
  year: string
  months: Array<CalendarReturnItem | null>
  yearly: CalendarReturnItem | null
  holdYearly: number | null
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
  yearly: readonly CalendarReturnItem[],
  holdYearlyByYear: Readonly<Record<string, number | null>> = {}
): MonthlyMatrixRow[] {
  const byYear = new Map<string, MonthlyMatrixRow>()
  const ensure = (year: string): MonthlyMatrixRow => {
    let row = byYear.get(year)
    if (!row) {
      row = {
        year,
        months: Array<CalendarReturnItem | null>(12).fill(null),
        yearly: null,
        holdYearly: holdYearlyByYear[year] ?? null,
      }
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
    'Worst Move',
    'Best Move',
    'PnL',
    'Costs',
    'Exit Reason',
  ]
  const rows = trades.map((t) => [
    t.ticker,
    t.side,
    t.entry,
    t.exit ?? 'Still open',
    t.entry_price,
    t.exit_price,
    t.days,
    t.return,
    t.worst,
    t.best,
    t.pnl,
    t.costs,
    formatExitReason(t.exit_reason),
  ])
  return serializeCsvRows([header, ...rows])
}

export function buildDailyValuesCsv(result: BacktestSuccessResponse): string {
  const tickers = Object.keys(result.weights)
  const dd = computeDrawdownSeries(result.equity)
  const header: string[] = [
    'Date',
    'Value',
    ...result.comparisons.map((c) => getComparisonLabel(c)),
    'Drawdown',
    'Gross Exposure',
    ...tickers.map((t) => `Weight ${t}`),
  ]
  const rows = result.dates.map((date, i) => [
    date,
    result.equity[i] ?? null,
    ...result.comparisons.map((c) => c.values[i] ?? null),
    dd[i] ?? null,
    result.gross[i] ?? null,
    ...tickers.map((t) => result.weights[t]?.[i] ?? null),
  ])
  return serializeCsvRows([header, ...rows])
}

export function formatExcludedSummary(excluded: readonly ExcludedAsset[]): string {
  return excluded
    .map((item) => `${item.ticker} (${formatExclusionReason(item.reason)})`)
    .join(', ')
}
