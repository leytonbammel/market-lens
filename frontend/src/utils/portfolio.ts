import { formatRequestedRange } from './dates.ts'
import type {
  CalendarReturns,
  PortfolioBenchmark,
  PortfolioExcludedAsset,
  PortfolioExclusionReason,
  PortfolioFrequency,
  PortfolioReason,
  PortfolioResponse,
  PresetHoldout,
  WalkForward,
  WeightPresetMethod,
  WeightPresetResponse,
} from '../api/marketApi.ts'
import type { RiskFreeChoice } from './riskFree.ts'
import { isJobTerminal, type JobState, type TickerIngestionStatus } from './ingestion.ts'
import { isCsvTicker } from './presets.ts'
import type { DashboardView } from './views.ts'

export const DEFAULT_PORTFOLIO_BENCHMARK = 'SPY'
export const COMMON_PORTFOLIO_BENCHMARKS: readonly string[] = ['SPY', 'QQQ', 'VT', 'AGG']

export const WEIGHT_PRESETS: readonly { method: WeightPresetMethod; label: string; hint: string }[] =
  [
    {
      method: 'inverse_volatility',
      label: 'Inverse volatility',
      hint: 'Weight each asset by 1 / its past volatility, ignoring correlations',
    },
    {
      method: 'min_variance',
      label: 'Minimum variance',
      hint: 'The long-only mix with the lowest past variance; some assets may get 0',
    },
  ]

export type PortfolioChartMode = 'index' | 'drawdown'

export interface RiskContributionRow {
  ticker: string
  weightPct: number
  riskPct: number | null
}

/** Round a non-negative weight cleanly to avoid float noise like 33.333333333333336. */
export function roundWeight(value: number, decimals = 4): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

/** Format a weight for compact URL query serialization (`w_p=`). */
export function formatWeightForUrl(value: number): string {
  const clean = roundWeight(value, 4)
  return String(clean)
}

/** Format a weight for display inside a numeric input field. */
export function formatWeightForInput(value: number): string {
  const clean = roundWeight(value, 4)
  return String(clean)
}

const AMBIGUOUS_COMMA_RE = /^[1-9]\d{0,2},\d{3}$/

/** Parse a user-typed weight string into a finite non-negative number, or null if invalid.
 * A comma is a decimal separator; "1,234" could mean either number, so it is refused. */
export function parseWeightInput(raw: string): number | null {
  const trimmed = raw.trim()
  if (trimmed === '') return 0
  if (AMBIGUOUS_COMMA_RE.test(trimmed)) return null
  if (!/^(?:\d+[.,]?\d*|[.,]\d+)$/.test(trimmed)) return null
  const num = Number(trimmed.replace(',', '.'))
  if (!Number.isFinite(num) || num < 0) return null
  return num
}

/** How to retype a refused weight, or null when the general rule says enough. */
export function getWeightInputHint(raw: string): string | null {
  const trimmed = raw.trim()
  if (!AMBIGUOUS_COMMA_RE.test(trimmed)) return null
  return `"${trimmed}" is ambiguous. Enter ${trimmed.replace(',', '')} or ${trimmed.replace(',', '.')}.`
}

/** Parse a positional `w_p=` query parameter string into finite non-negative numbers. */
export function parseUrlWeightsParam(raw: string | null | undefined): number[] | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const parts = trimmed.split(',')
  const parsed: number[] = []
  for (const part of parts) {
    const token = part.trim()
    if (!token || !/^(?:\d+\.?\d*|\.\d+)$/.test(token)) return null
    const value = Number(token)
    if (!Number.isFinite(value) || value < 0) return null
    parsed.push(roundWeight(value, 4))
  }
  if (parsed.length === 0) return null
  return parsed
}

/** Footer status beside Input sum: avoids claiming renormalisation when all weights are zero. */
export function formatWeightFooterStatus(previewTotal: number): string {
  return previewTotal > 0 ? 'Renormalised to 100%' : 'Not renormalised (all zero)'
}

/** Whether the store holds custom weights for at least one currently selected ticker. */
export function hasCustomWeights(
  tickers: readonly string[],
  storedWeights: Readonly<Record<string, number>>
): boolean {
  return tickers.some((ticker) => {
    const value = storedWeights[ticker]
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
  })
}

/** Equal-weight value per asset on a 0-100 scale (e.g. 25 for 4 assets, 33.33 for 3). */
export function equalWeightValue(count: number): number {
  if (count <= 0) return 0
  return roundWeight(100 / count, 2)
}

/**
 * Resolve positional weights matching `tickers` 1-to-1.
 * When no custom weights are set for the basket, every ticker gets equal weight (100 / N).
 * When custom weights are set, tickers without an explicit weight default to 0.
 */
export function resolvePortfolioWeights(
  tickers: readonly string[],
  storedWeights: Readonly<Record<string, number>>
): number[] {
  if (tickers.length === 0) return []
  if (!hasCustomWeights(tickers, storedWeights)) {
    const eq = equalWeightValue(tickers.length)
    return tickers.map(() => eq)
  }
  return tickers.map((ticker) => {
    const value = storedWeights[ticker]
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
  })
}

/** Build a ticker -> string draft map for controlled weight inputs. */
export function buildWeightDrafts(
  tickers: readonly string[],
  storedWeights: Readonly<Record<string, number>>
): Record<string, string> {
  const resolved = resolvePortfolioWeights(tickers, storedWeights)
  const drafts: Record<string, string> = {}
  for (let i = 0; i < tickers.length; i += 1) {
    drafts[tickers[i]] = formatWeightForInput(resolved[i])
  }
  return drafts
}

/**
 * Materialize a full weights map when the user edits one ticker's weight so
 * untouched tickers keep their current (possibly equal-weight) values.
 */
export function materializeWeightsOnEdit(
  tickers: readonly string[],
  storedWeights: Readonly<Record<string, number>>,
  editedTicker: string,
  nextValue: number
): Record<string, number> {
  const resolved = resolvePortfolioWeights(tickers, storedWeights)
  const next: Record<string, number> = {}
  for (let i = 0; i < tickers.length; i += 1) {
    const ticker = tickers[i]
    next[ticker] = ticker === editedTicker ? roundWeight(nextValue, 4) : roundWeight(resolved[i], 4)
  }
  return next
}

/**
 * Pending edits without the one for `ticker`, whose input became invalid; null when nothing
 * else changed. Otherwise the last valid prefix ("1,23" of "1,234") would still be saved.
 */
export function revertPendingWeight(
  tickers: readonly string[],
  storedWeights: Readonly<Record<string, number>>,
  pending: Readonly<Record<string, number>> | null,
  ticker: string
): Record<string, number> | null {
  if (!pending) return null
  const stored = resolvePortfolioWeights(tickers, storedWeights)
  const next = { ...pending, [ticker]: stored[tickers.indexOf(ticker)] ?? 0 }
  return tickers.some((t, i) => next[t] !== stored[i]) ? next : null
}

/** Weights as they are stored, or will be once the current edits are saved. */
export function previewPortfolioWeights(
  tickers: readonly string[],
  drafts: Readonly<Record<string, string>>,
  storedWeights: readonly number[]
): number[] {
  return tickers.map((ticker, i) => {
    const draft = drafts[ticker]
    const parsed = draft === undefined ? null : parseWeightInput(draft)
    return parsed === null ? (storedWeights[i] ?? 0) : roundWeight(parsed, 4)
  })
}

/** Whether a positional weight array has at least one strictly positive finite weight. */
export function hasPositiveWeight(weights: readonly number[]): boolean {
  let sum = 0
  for (const w of weights) {
    if (!Number.isFinite(w) || w < 0) return false
    sum += w
  }
  return sum > 0 && Number.isFinite(sum)
}

/** Compute normalized share (0..1) per ticker for UI preview before/during API response. */
export function computeNormalizedShares(
  tickers: readonly string[],
  weights: readonly number[],
  excludedTickers: ReadonlySet<string> = new Set()
): Record<string, number> {
  let total = 0
  for (let i = 0; i < tickers.length; i += 1) {
    if (excludedTickers.has(tickers[i])) continue
    const w = weights[i] ?? 0
    if (Number.isFinite(w) && w > 0) total += w
  }
  const shares: Record<string, number> = {}
  for (let i = 0; i < tickers.length; i += 1) {
    const ticker = tickers[i]
    if (excludedTickers.has(ticker) || total <= 0) {
      shares[ticker] = 0
    } else {
      shares[ticker] = (weights[i] ?? 0) / total
    }
  }
  return shares
}

export function formatPortfolioExclusionReason(reason: PortfolioExclusionReason): string {
  switch (reason) {
    case 'not_investable':
      return 'not investable: rate, spread, index, or economic level'
    case 'no_data':
      return 'no data in selected range'
    case 'non_positive_price':
      return 'non-positive price in range, so its returns are undefined'
    case 'no_variation':
      return 'price never changed'
    default:
      return String(reason)
  }
}

export function formatPortfolioReason(
  reason: PortfolioReason,
  excluded: readonly PortfolioExcludedAsset[] = []
): string {
  if (reason === 'no_assets') {
    if (excluded.length > 0) {
      return 'No investable assets with positive weight remain after exclusions. Adjust weights or add price assets.'
    }
    return 'No usable assets have positive weight. Enter at least one positive weight.'
  }
  if (reason === 'no_common_dates') {
    return 'Held assets share fewer than 2 overlapping trading dates in this date range. Try a wider range or set zero weight on shorter series.'
  }
  return 'Portfolio history is unavailable for the current selection.'
}

/** The asset is left out only because its data has not arrived yet. */
export function isExclusionPending(
  item: PortfolioExcludedAsset,
  awaiting: readonly string[]
): boolean {
  return item.reason === 'no_data' && awaiting.includes(item.ticker)
}

/** Held tickers an empty portfolio is still waiting for; none when waiting will not help. */
export function getPortfolioPending(
  data: Pick<PortfolioResponse, 'reason' | 'excluded'>,
  weights: Readonly<Record<string, number>>,
  awaiting: readonly string[]
): string[] {
  if (!data.reason) return []
  const held = awaiting.filter((ticker) => (weights[ticker] ?? 0) > 0)
  if (data.reason === 'no_common_dates') return held
  const noData = data.excluded.filter((item) => item.reason === 'no_data').map((item) => item.ticker)
  return held.filter((ticker) => noData.includes(ticker))
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const PERIOD_NOUNS: Record<PortfolioFrequency, string> = {
  daily: 'days',
  weekly: 'weeks',
  monthly: 'months',
  quarterly: 'quarters',
  yearly: 'years',
}

export function getPortfolioPeriodLabels(
  frequency: PortfolioFrequency | null | undefined
): { adverb: string; dates: string } {
  if (!frequency) return { adverb: 'Periodically', dates: 'common dates' }
  return {
    adverb: frequency[0].toUpperCase() + frequency.slice(1),
    dates: `common ${PERIOD_NOUNS[frequency]}`,
  }
}

/** A period's date, its first day, written as the period: "Jun 2021" for 2021-06-01. */
export function formatPortfolioDate(
  iso: string,
  frequency: PortfolioFrequency | null | undefined
): string {
  const [year, month] = iso.split('-')
  switch (frequency) {
    case 'weekly':
      return `week of ${iso}`
    case 'monthly':
      return `${MONTHS[Number(month) - 1]} ${year}`
    case 'quarterly':
      return `Q${Math.ceil(Number(month) / 3)} ${year}`
    case 'yearly':
      return year
    default:
      return iso
  }
}

/** The same as a Plotly date format; undefined keeps the full date. */
export function getPortfolioHoverFormat(
  frequency: PortfolioFrequency | null | undefined
): string | undefined {
  switch (frequency) {
    case 'weekly':
      return 'week of %Y-%m-%d'
    case 'monthly':
      return '%b %Y'
    case 'quarterly':
      return 'Q%q %Y'
    case 'yearly':
      return '%Y'
    default:
      return undefined
  }
}

export function buildRiskContributionRows(
  data: Pick<PortfolioResponse, 'weights' | 'risk_contribution'> | null | undefined,
  tickerOrder: readonly string[]
): RiskContributionRow[] {
  if (!data) return []
  const usable = Object.keys(data.weights)
  if (usable.length === 0) return []

  const ordered = [
    ...tickerOrder.filter((t) => Object.prototype.hasOwnProperty.call(data.weights, t)),
    ...usable.filter((t) => !tickerOrder.includes(t)),
  ]

  return ordered.map((ticker) => {
    const w = data.weights[ticker]
    const rc = data.risk_contribution[ticker]
    return {
      ticker,
      weightPct: typeof w === 'number' && Number.isFinite(w) ? w * 100 : 0,
      riskPct: typeof rc === 'number' && Number.isFinite(rc) ? rc * 100 : null,
    }
  })
}

export function computeRiskBarXRange(rows: readonly RiskContributionRow[]): [number, number] {
  let minVal = 0
  let maxVal = 0
  for (const row of rows) {
    if (row.weightPct < minVal) minVal = row.weightPct
    if (row.weightPct > maxVal) maxVal = row.weightPct
    if (row.riskPct !== null) {
      if (row.riskPct < minVal) minVal = row.riskPct
      if (row.riskPct > maxVal) maxVal = row.riskPct
    }
  }
  const span = Math.max(maxVal - minVal, 10)
  const pad = Math.max(4, span * 0.12)
  const lo = minVal < 0 ? Math.floor(minVal - pad) : 0
  const hi = Math.ceil(Math.max(maxVal + pad, 10))
  return [lo, hi]
}

export function toPortfolioDrawdownPercent(
  values: readonly (number | null)[]
): (number | null)[] {
  return values.map((v) => (v !== null && Number.isFinite(v) ? v * 100 : null))
}

export function computePortfolioDrawdownYRange(
  ...series: readonly (readonly (number | null)[])[]
): [number, number] {
  let minPct = 0
  for (const v of series.flat()) {
    if (v !== null && Number.isFinite(v)) {
      const pct = v * 100
      if (pct < minPct) minPct = pct
    }
  }
  if (minPct >= -0.05) return [-5, 0.5]
  const pad = Math.max(1, Math.abs(minPct) * 0.08)
  return [minPct - pad, Math.max(0.5, pad * 0.25)]
}

export function shouldHidePortfolioWeekends(dates: readonly string[]): boolean {
  if (dates.length === 0) return false
  for (const iso of dates) {
    const dt = new Date(`${iso}T00:00:00Z`)
    const day = dt.getUTCDay()
    if (day === 0 || day === 6) return false
  }
  return true
}

/** The benchmark, when the open view needs it and neither the basket nor an import has it. */
export function getPortfolioBenchmarkToLoad(
  view: DashboardView,
  selectedTickers: readonly string[],
  benchmark: string
): string | null {
  if (view !== 'portfolio' || selectedTickers.length === 0) return null
  return selectedTickers.includes(benchmark) || isCsvTicker(benchmark) ? null : benchmark
}

export function formatBenchmarkReason(
  benchmark: Pick<PortfolioBenchmark, 'ticker' | 'reason'>
): string {
  switch (benchmark.reason) {
    case 'not_investable':
      return `${benchmark.ticker} is a rate, spread, index, or economic level, so it has no return to compare with. Choose a price asset.`
    case 'no_data':
      return isCsvTicker(benchmark.ticker)
        ? `${benchmark.ticker} has no values in this range or is not imported here.`
        : `No data for ${benchmark.ticker} in this range.`
    case 'non_positive_price':
      return `${benchmark.ticker} has a price at or below zero in this range, so its return is undefined.`
    case 'no_common_dates':
      return `${benchmark.ticker} and the portfolio share fewer than 2 dates in this range.`
    default:
      return `No comparison with ${benchmark.ticker} is available.`
  }
}

/** What the comparison covers: "250 daily returns, 2025-01-02 to 2025-12-31". */
export function formatBenchmarkPeriod(
  benchmark: Pick<PortfolioBenchmark, 'dates' | 'observations' | 'frequency'>,
  portfolioFrequency: PortfolioFrequency | null
): string {
  const { dates, observations, frequency } = benchmark
  // The dates are those of the portfolio's line, so they are written as its periods.
  const first = formatPortfolioDate(dates[0], portfolioFrequency)
  const last = formatPortfolioDate(dates[dates.length - 1], portfolioFrequency)
  return `${observations} ${frequency ?? 'common'} return${observations === 1 ? '' : 's'}, ${first} to ${last}`
}

/** Weights on the 0-100 scale of the inputs. Assets the preset could not use get 0. */
export function presetToWeights(
  tickers: readonly string[],
  preset: Pick<WeightPresetResponse, 'weights'>
): Record<string, number> {
  return Object.fromEntries(
    tickers.map((ticker) => [ticker, roundWeight((preset.weights[ticker] ?? 0) * 100, 4)])
  )
}

export function formatPresetReason(preset: WeightPresetResponse): string {
  switch (preset.reason) {
    case 'no_assets':
      return 'No selected asset has usable prices in this range.'
    case 'no_common_dates':
      return 'The assets share fewer than 2 dates in this range. Remove a shorter series or change the range.'
    case 'too_few_observations':
      return `Only ${preset.observations} common ${preset.frequency ?? ''} returns, too few to estimate these weights. Choose a longer range or fewer assets.`
    default:
      return 'These weights are unavailable.'
  }
}

/** What applied weights were fitted to. Omits exclusions already listed in the portfolio banner. */
export function formatPresetBasis(
  preset: WeightPresetResponse,
  shownExcluded: readonly PortfolioExcludedAsset[] = []
): string {
  const label = WEIGHT_PRESETS.find((item) => item.method === preset.method)?.label ?? preset.method
  const start = preset.start ? formatPortfolioDate(preset.start, preset.frequency) : ''
  const end = preset.end ? formatPortfolioDate(preset.end, preset.frequency) : ''
  const limit = preset.limited_by ? ` (start limited by ${preset.limited_by})` : ''
  const alreadyShown = new Set(shownExcluded.map((item) => `${item.ticker}\u0000${item.reason}`))
  const unused = preset.excluded
    .filter((item) => !alreadyShown.has(`${item.ticker}\u0000${item.reason}`))
    .map((item) => `${item.ticker} (${formatPortfolioExclusionReason(item.reason)})`)
    .join(', ')
  return (
    `${label}, fitted to ${preset.observations} ${preset.frequency ?? ''} returns, ${start} to ${end}${limit}.` +
    (unused ? ` Set to 0: ${unused}.` : '')
  )
}

export interface AppliedWeightPreset {
  response: WeightPresetResponse
  weights: Record<string, number>
  tickersKey: string
  rangeKey: string
  /** The risk-free rate asked for with `response`. */
  riskFree: RiskFreeChoice | null
}

export type PresetSampleStatus = 'in_sample' | 'partly_in_sample' | 'other_range'

/**
 * Compare an applied preset's fit sample against the displayed portfolio:
 * - 'other_range': user switched to a different requested date range.
 * - 'partly_in_sample': same requested range, but the displayed portfolio's
 *   first date, last date, or frequency differs from the preset's fit sample
 *   (e.g. a shorter or slower asset got weight 0 and no longer limits it).
 * - 'in_sample': same requested range and matching span/frequency (or portfolio not loaded yet).
 */
export function getPresetSampleStatus(
  preset: Pick<WeightPresetResponse, 'start' | 'end' | 'frequency'>,
  presetRangeKey: string,
  currentRangeKey: string,
  portfolio: Pick<PortfolioResponse, 'dates' | 'frequency' | 'reason'> | null | undefined
): PresetSampleStatus {
  if (presetRangeKey !== currentRangeKey) return 'other_range'
  if (!portfolio || portfolio.reason || portfolio.dates.length < 2) return 'in_sample'
  const first = portfolio.dates[0]
  const last = portfolio.dates[portfolio.dates.length - 1]
  if (
    preset.start !== first ||
    preset.end !== last ||
    preset.frequency !== portfolio.frequency
  ) {
    return 'partly_in_sample'
  }
  return 'in_sample'
}

export function getPresetSampleTag(status: PresetSampleStatus): string {
  switch (status) {
    case 'in_sample':
      return 'In-sample'
    case 'partly_in_sample':
      return 'Partly in-sample'
    case 'other_range':
      return 'Other range'
  }
}

export function getPresetSampleFootnote(status: PresetSampleStatus): string {
  switch (status) {
    case 'in_sample':
      return ' These weights were fitted in-sample, which flatters the result.'
    case 'partly_in_sample':
      return ' These weights were fitted partly in-sample (on a different span or frequency than shown), which can flatter the result.'
    case 'other_range':
      return ''
  }
}

export function isPresetDataStale(
  preset: Pick<WeightPresetResponse, 'data_version'> | null | undefined,
  portfolio: Pick<PortfolioResponse, 'data_version'> | null | undefined,
  presetRangeKey: string,
  currentRangeKey: string
): boolean {
  if (presetRangeKey !== currentRangeKey) return false
  if (!preset?.data_version || !portfolio?.data_version) return false
  return preset.data_version !== portfolio.data_version
}

export type CalendarPeriod = keyof CalendarReturns

export interface CalendarReturnRow {
  period: string
  label: string
  portfolio: number | null
  benchmark: number | null
  /** Over the benchmark's dates, so not always the gap between the two returns. */
  difference: number | null
  partial: boolean
  /** The dates between which the portfolio's return is measured. */
  span: string
  /** The same for the benchmark's return and the difference. */
  benchmarkSpan: string | null
}

/** Newest first; a period the benchmark does not cover has no benchmark value. */
export function buildCalendarReturnRows(
  data: Pick<PortfolioResponse, 'calendar_returns' | 'benchmark'>,
  period: CalendarPeriod
): CalendarReturnRow[] {
  const theirs = new Map(
    (data.benchmark?.calendar_returns[period] ?? []).map((row) => [row.period, row])
  )
  return data.calendar_returns[period]
    .map((row) => {
      const other = theirs.get(row.period)
      const benchmark = other?.return ?? null
      const own = other?.portfolio_return ?? null
      return {
        period: row.period,
        label: period === 'monthly' ? formatPortfolioDate(row.period, 'monthly') : row.period,
        portfolio: row.return,
        benchmark,
        difference: own === null || benchmark === null ? null : own - benchmark,
        partial: row.partial,
        span: `${row.start} to ${row.end}`,
        benchmarkSpan: other ? `${other.start} to ${other.end}` : null,
      }
    })
    .reverse()
}

/** Why there is no holdout result, with the numbers that were too small. */
export function formatHoldoutReason(holdout: PresetHoldout): string {
  switch (holdout.reason) {
    case 'too_few_fit':
      return `Not enough data for a holdout check: the first 70% has ${holdout.fit?.observations ?? 0} returns, and fitting needs ${holdout.needed}. Choose a longer range or fewer assets.`
    case 'too_few_test':
      return `Not enough data for a holdout check: the last 30% has ${holdout.test?.observations ?? 0} returns, and the test needs ${holdout.needed}. Choose a longer range.`
    default:
      return 'Not enough data for a holdout check: no asset has price changes in the first 70% of the range.'
  }
}

/** Which returns the weights were refitted to, and which they were tested on. */
export function formatHoldoutBasis(holdout: PresetHoldout): string {
  const { fit, test, excluded, frequency } = holdout
  if (!fit || !test) return ''
  const span = (part: { start: string; end: string }) =>
    `${formatPortfolioDate(part.start, frequency)} to ${formatPortfolioDate(part.end, frequency)}`
  const left = excluded.map((item) => item.ticker).join(', ')
  return (
    `Refitted to the first ${fit.observations} returns (${span(fit)}), then tested on the next ${test.observations} (${span(test)}), rebalanced to the same weights every period.` +
    (left ? ` Left out of both mixes, no price change before the split: ${left}.` : '')
  )
}

export const CALENDAR_COLLAPSED_ROWS = 12

export interface CalendarVisibility {
  visibleCount: number
  hiddenCount: number
  canToggle: boolean
  summaryText: string
  buttonLabel: string
}

/** Collapse long calendar return tables on screen with an explicit count and toggle label. */
export function getCalendarVisibility(
  totalRows: number,
  period: CalendarPeriod,
  showAll: boolean,
  limit = CALENDAR_COLLAPSED_ROWS
): CalendarVisibility {
  const safeTotal = Math.max(0, totalRows)
  const canToggle = safeTotal > limit
  if (!canToggle) {
    return {
      visibleCount: safeTotal,
      hiddenCount: 0,
      canToggle: false,
      summaryText: '',
      buttonLabel: '',
    }
  }
  const noun = period === 'monthly' ? 'month' : 'year'
  const unit = `${noun}${safeTotal === 1 ? '' : 's'}`
  if (showAll) {
    return {
      visibleCount: safeTotal,
      hiddenCount: 0,
      canToggle: true,
      summaryText: `Showing all ${safeTotal} ${unit}`,
      buttonLabel: `Show latest ${limit}`,
    }
  }
  return {
    visibleCount: limit,
    hiddenCount: safeTotal - limit,
    canToggle: true,
    summaryText: `Showing ${limit} of ${safeTotal} ${unit}`,
    buttonLabel: `Show all ${safeTotal} ${unit}`,
  }
}

export interface PortfolioPrintSummary {
  requestedRange: string
  actualPeriod: string | null
  rebalanceLabel: string
  benchmarkLabel: string | null
  presetLabel: string | null
}

/** What the asset chips say about failed or running loads; the chips are not printed. */
export function formatPrintLoadWarning(
  tickers: string[],
  statuses: Record<string, TickerIngestionStatus>
): string | null {
  const inState = (matches: (state: JobState) => boolean) =>
    tickers.filter((ticker) => statuses[ticker] && matches(statuses[ticker].state)).join(', ')
  const parts = [
    [inState((state) => state === 'error'), 'the latest load failed for'],
    [inState((state) => state === 'no_data'), 'the latest load found no data for'],
    [inState((state) => !isJobTerminal(state)), 'data was still loading for'],
  ].flatMap(([list, text]) => (list ? [`${text} ${list}`] : []))
  if (parts.length === 0) return null
  return `When this was printed, ${parts.join('; ')}. Older stored prices may have been used.`
}

/** Metadata header shown only in the printed portfolio report. */
export function buildPortfolioPrintSummary(args: {
  requestedStart: string
  requestedEnd: string
  actualStart: string | null
  actualEnd: string | null
  observations: number
  frequency: PortfolioFrequency | null | undefined
  benchmarkTicker: string | null
  benchmarkPeriod: string | null
  presetMethod: WeightPresetMethod | null
  presetStatus: PresetSampleStatus | null
}): PortfolioPrintSummary {
  const labels = getPortfolioPeriodLabels(args.frequency)
  const requestedRange = formatRequestedRange(args.requestedStart, args.requestedEnd)
  const actualPeriod =
    args.actualStart && args.actualEnd && args.observations > 0
      ? `${args.actualStart} to ${args.actualEnd} (${args.observations.toLocaleString('en-US')} ${labels.dates})`
      : null
  const benchmarkLabel = args.benchmarkTicker
    ? args.benchmarkPeriod
      ? `${args.benchmarkTicker} (${args.benchmarkPeriod})`
      : args.benchmarkTicker
    : null
  const presetInfo = args.presetMethod
    ? WEIGHT_PRESETS.find((item) => item.method === args.presetMethod)
    : null
  const presetLabel =
    presetInfo && args.presetStatus
      ? `${presetInfo.label} — ${getPresetSampleTag(args.presetStatus)}`
      : presetInfo
        ? presetInfo.label
        : null

  return {
    requestedRange,
    actualPeriod,
    rebalanceLabel: `${labels.adverb} rebalanced`,
    benchmarkLabel,
    presetLabel,
  }
}

/** How often the preset beat equal weight over the walk-forward splits, or why there are none. */
export function formatWalkForward(walk: WalkForward): string {
  if (walk.reason === 'too_few_returns') {
    return `Not enough data for repeated tests: they need ${walk.needed} ${walk.frequency} returns, and the range has ${walk.observations}.`
  }
  if (walk.reason) return 'No repeated tests: no asset has price changes before them.'
  const { higher_return, return_tests, lower_volatility, volatility_tests } = walk
  const late = new Set(walk.splits.flatMap((split) => split.excluded.map((item) => item.ticker)))
  const results = [
    return_tests > 0 &&
      `beat equal weight on return in ${higher_return} of ${return_tests} ${return_tests === 1 ? 'test' : 'tests'}`,
    volatility_tests > 0 &&
      `had lower volatility in ${lower_volatility} of ${volatility_tests}${return_tests > 0 ? '' : volatility_tests === 1 ? ' test' : ' tests'}`,
  ].filter(Boolean)
  return (
    `Refitted before each test to all earlier ${walk.frequency} returns. ` +
    (results.length > 0
      ? `The preset ${results.join(', and ')}.`
      : 'No test can compare the preset with equal weight.') +
    (Math.min(return_tests, volatility_tests) < walk.splits.length
      ? ' Not counted: tests with a single asset, where both mixes are the same, or without a figure for both.'
      : '') +
    (late.size > 0
      ? ` Left out of tests before their first price change: ${[...late].join(', ')}.`
      : '')
  )
}
