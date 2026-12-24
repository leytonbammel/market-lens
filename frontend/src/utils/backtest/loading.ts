import type { BacktestNeeds } from '../../store/useBacktestStore.ts'
import type { DateRange } from '../dates.ts'
import { isJobTerminal, type TickerIngestionStatus } from '../ingestion.ts'
import { isCsvTicker } from '../presets.ts'
import { getRiskFreeTickerToLoad, type RiskFreeChoice } from '../riskFree.ts'
import type { DashboardView } from '../views.ts'

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const MIN_ISO_DATE = '1900-01-01'

/** Subtract calendar days from an ISO date, clamping at 1900-01-01. */
export function subtractCalendarDays(isoDate: string, days: number): string {
  const match = ISO_DATE_RE.exec(isoDate)
  if (!match || !Number.isFinite(days) || days <= 0) return isoDate
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const dt = new Date(Date.UTC(year, month - 1, day))
  dt.setUTCDate(dt.getUTCDate() - Math.floor(days))
  const out = `${String(dt.getUTCFullYear()).padStart(4, '0')}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
  return out < MIN_ISO_DATE ? MIN_ISO_DATE : out
}

export interface BacktestLoadPlan {
  /** Date range to pass to useIngestion (identical to dateRange when not on backtest view). */
  range: DateRange
  /** Extra tickers (script series + benchmark) not already in selectedTickers. */
  extras: string[]
  /** All tickers required to run the backtest (selected + script series + benchmark + risk-free). */
  neededTickers: string[]
}

export function getBacktestLoadPlan(
  activeView: DashboardView,
  selectedTickers: readonly string[],
  dateRange: DateRange,
  needs: BacktestNeeds,
  benchmark: string | null,
  riskFree: RiskFreeChoice | null = null
): BacktestLoadPlan {
  if (activeView !== 'backtest') {
    return {
      range: dateRange,
      extras: [],
      neededTickers: [...selectedTickers],
    }
  }

  const selectedSet = new Set(selectedTickers)
  const extraSet = new Set<string>()
  for (const ticker of needs.series) {
    if (ticker && !selectedSet.has(ticker)) extraSet.add(ticker)
  }
  if (benchmark && !selectedSet.has(benchmark)) {
    extraSet.add(benchmark)
  }

  const extras = Array.from(extraSet)
  const rfTicker = getRiskFreeTickerToLoad(riskFree, [...selectedTickers])
  const neededSet = new Set<string>([...selectedTickers, ...extras])
  if (rfTicker) neededSet.add(rfTicker)

  const neededTickers = Array.from(neededSet)
  const lookback = Math.max(0, Math.floor(needs.lookbackDays || 0))
  const range: DateRange =
    lookback > 0
      ? { start: subtractCalendarDays(dateRange.start, lookback), end: dateRange.end }
      : dateRange

  return { range, extras, neededTickers }
}

/** Tickers that are currently still loading and should block running a backtest. */
export function getLoadingTickers(
  neededTickers: readonly string[],
  statuses: Readonly<Record<string, TickerIngestionStatus>>
): string[] {
  return neededTickers.filter((ticker) => {
    if (isCsvTicker(ticker)) return false
    const entry = statuses[ticker]
    return Boolean(entry && !isJobTerminal(entry.state))
  })
}

/** Fingerprint of completed data loads so newly arrived prices mark an earlier result stale. */
export function buildLoadedDataFingerprint(
  neededTickers: readonly string[],
  statuses: Readonly<Record<string, TickerIngestionStatus>>
): string {
  return [...neededTickers]
    .sort()
    .map((ticker) => {
      const entry = statuses[ticker]
      if (!entry) return `${ticker}:none`
      return `${ticker}:${entry.state}:${entry.startedAt}`
    })
    .join('|')
}
