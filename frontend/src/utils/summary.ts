import { formatSigned } from './numbers.ts'
import type {
  AssetStatRow,
  CorrelationMatrixResponse,
  DiversificationResponse,
} from '../api/marketApi.ts'
import type { DateRange } from './dates.ts'
import { computeMatrixInsights } from './insights.ts'

export const MIN_SUMMARY_CORR = 0.15
export const MIN_SUMMARY_CHANGE = 0.05
export const MAX_PERIOD_DIFF_DAYS = 7

export interface SummaryTextSegment {
  type: 'text'
  text: string
}

export interface SummaryPairSegment {
  type: 'pair'
  a: string
  b: string
}

export interface SummaryTickerSegment {
  type: 'ticker'
  ticker: string
}

export interface SummaryValueSegment {
  type: 'value'
  text: string
  tone?: 'positive' | 'negative' | 'neutral'
}

export type SummarySegment =
  | SummaryTextSegment
  | SummaryPairSegment
  | SummaryTickerSegment
  | SummaryValueSegment

export type SummarySentenceId =
  | 'tightest-pair'
  | 'most-negative-pair'
  | 'largest-change'
  | 'returns-range'
  | 'effective-bets'

export interface SummarySentence {
  id: SummarySentenceId
  segments: SummarySegment[]
  text: string
}

export interface OverviewSummaryInput {
  matrix?: Pick<
    CorrelationMatrixResponse,
    'tickers' | 'matrix' | 'changes' | 'observations'
  > | null
  stats?: AssetStatRow[] | null
  diversification?: DiversificationResponse | null
  /** The selected range, to tell when returns cover only part of it. */
  range?: DateRange | null
}

function formatSignedCorr(value: number): string {
  return formatSigned(value, 2)
}

function formatSignedPct(value: number): string {
  return `${formatSigned(value * 100, 1)}%`
}

function parseIsoDateDays(iso: string | null | undefined): number | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null
  const ms = Date.parse(`${iso}T00:00:00Z`)
  return Number.isFinite(ms) ? Math.round(ms / 86_400_000) : null
}

function periodsDifferMaterially(
  a: Pick<AssetStatRow, 'start' | 'end'>,
  b: Pick<AssetStatRow, 'start' | 'end'>
): boolean {
  const aStart = parseIsoDateDays(a.start)
  const bStart = parseIsoDateDays(b.start)
  const aEnd = parseIsoDateDays(a.end)
  const bEnd = parseIsoDateDays(b.end)
  if (aStart === null || bStart === null || aEnd === null || bEnd === null) {
    return false
  }
  return (
    Math.abs(aStart - bStart) > MAX_PERIOD_DIFF_DAYS ||
    Math.abs(aEnd - bEnd) > MAX_PERIOD_DIFF_DAYS
  )
}

function startsOrEndsInside(row: Pick<AssetStatRow, 'start' | 'end'>, range: DateRange): boolean {
  const [start, end] = [parseIsoDateDays(row.start), parseIsoDateDays(row.end)]
  const [rangeStart, rangeEnd] = [parseIsoDateDays(range.start), parseIsoDateDays(range.end)]
  if (start === null || end === null || rangeStart === null || rangeEnd === null) return false
  return start - rangeStart > MAX_PERIOD_DIFF_DAYS || rangeEnd - end > MAX_PERIOD_DIFF_DAYS
}

/** How to introduce returns that cover about the same period. */
function describePeriod(rows: AssetStatRow[], range: DateRange | null | undefined): string {
  return range && rows.some((row) => startsOrEndsInside(row, range))
    ? `From ${rows[0].start} to ${rows[0].end}, `
    : 'Across the selected range, '
}

function segmentsToText(segments: SummarySegment[]): string {
  return segments
    .map((seg) => {
      if (seg.type === 'text') return seg.text
      if (seg.type === 'pair') return `${seg.a} × ${seg.b}`
      if (seg.type === 'ticker') return seg.ticker
      return seg.text
    })
    .join('')
}

function makeSentence(id: SummarySentenceId, segments: SummarySegment[]): SummarySentence {
  return {
    id,
    segments,
    text: segmentsToText(segments),
  }
}

export function buildOverviewSummary(input: OverviewSummaryInput): SummarySentence[] {
  const sentences: SummarySentence[] = []
  const insights = computeMatrixInsights(input.matrix)

  // 1. Tightest positive pair (above minimum |rho| threshold, using actual common observations)
  if (insights.strongestPositive && insights.strongestPositive.value >= MIN_SUMMARY_CORR) {
    const { a, b, value, observations } = insights.strongestPositive
    const obsPhrase =
      typeof observations === 'number' && Number.isFinite(observations) && observations > 0
        ? ` over the latest ${observations} common observations`
        : ''
    sentences.push(
      makeSentence('tightest-pair', [
        { type: 'pair', a, b },
        { type: 'text', text: ` moved most closely together${obsPhrase} (` },
        { type: 'value', text: `ρ = ${formatSignedCorr(value)}`, tone: 'positive' },
        { type: 'text', text: ').' },
      ])
    )
  }

  // 2. Most negative pair (above minimum |rho| threshold)
  if (insights.mostNegative && Math.abs(insights.mostNegative.value) >= MIN_SUMMARY_CORR) {
    const { a, b, value } = insights.mostNegative
    sentences.push(
      makeSentence('most-negative-pair', [
        { type: 'pair', a, b },
        { type: 'text', text: ' showed the strongest inverse relationship (' },
        { type: 'value', text: `ρ = ${formatSignedCorr(value)}`, tone: 'negative' },
        { type: 'text', text: ').' },
      ])
    )
  }

  // 3. Largest correlation change vs prior window
  if (insights.biggestChange && Math.abs(insights.biggestChange.value) >= MIN_SUMMARY_CHANGE) {
    const { a, b, value, priorCorr, currentCorr } = insights.biggestChange
    const tone: 'positive' | 'negative' = value > 0 ? 'positive' : 'negative'
    const segments: SummarySegment[] = [
      { type: 'pair', a, b },
      { type: 'text', text: ' recorded the largest correlation shift versus the prior window (' },
      { type: 'value', text: `Δρ = ${formatSignedCorr(value)}`, tone },
    ]
    if (priorCorr !== null && currentCorr !== null) {
      segments.push({
        type: 'text',
        text: `, from ${formatSignedCorr(priorCorr)} to ${formatSignedCorr(currentCorr)}`,
      })
    }
    segments.push({ type: 'text', text: ').' })
    sentences.push(makeSentence('largest-change', segments))
  }

  // 4. Best and worst total return in the range (investable price assets only)
  if (Array.isArray(input.stats) && input.stats.length > 0) {
    const investable = input.stats.filter(
      (row): row is AssetStatRow & { total_return: number } =>
        row.kind === 'price' &&
        row.investable &&
        typeof row.total_return === 'number' &&
        Number.isFinite(row.total_return)
    )

    if (investable.length === 1) {
      const only = investable[0]
      const tone: 'positive' | 'negative' | 'neutral' =
        only.total_return > 0 ? 'positive' : only.total_return < 0 ? 'negative' : 'neutral'
      sentences.push(
        makeSentence('returns-range', [
          { type: 'text', text: describePeriod([only], input.range) },
          { type: 'ticker', ticker: only.ticker },
          { type: 'text', text: ' posted a total return of ' },
          { type: 'value', text: formatSignedPct(only.total_return), tone },
          { type: 'text', text: '.' },
        ])
      )
    } else if (investable.length >= 2) {
      let best = investable[0]
      let worst = investable[0]
      for (let i = 1; i < investable.length; i += 1) {
        const row = investable[i]
        if (row.total_return > best.total_return) best = row
        if (row.total_return < worst.total_return) worst = row
      }

      if (best.ticker === worst.ticker || best.total_return === worst.total_return) {
        const second = investable.find((r) => r.ticker !== best.ticker) ?? investable[1]
        const tone: 'positive' | 'negative' | 'neutral' =
          best.total_return > 0 ? 'positive' : best.total_return < 0 ? 'negative' : 'neutral'
        const differentPeriods = periodsDifferMaterially(best, second)
        if (differentPeriods) {
          sentences.push(
            makeSentence('returns-range', [
              { type: 'text', text: 'Over different date spans, ' },
              { type: 'ticker', ticker: best.ticker },
              { type: 'text', text: ` (${best.start} to ${best.end}) and ` },
              { type: 'ticker', ticker: second.ticker },
              { type: 'text', text: ` (${second.start} to ${second.end}) posted matching total returns of ` },
              { type: 'value', text: formatSignedPct(best.total_return), tone },
              { type: 'text', text: '.' },
            ])
          )
        } else {
          sentences.push(
            makeSentence('returns-range', [
              { type: 'text', text: describePeriod([best, second], input.range) },
              { type: 'ticker', ticker: best.ticker },
              { type: 'text', text: ' and ' },
              { type: 'ticker', ticker: second.ticker },
              { type: 'text', text: ' posted matching total returns of ' },
              { type: 'value', text: formatSignedPct(best.total_return), tone },
              { type: 'text', text: '.' },
            ])
          )
        }
      } else {
        const bestTone: 'positive' | 'negative' | 'neutral' =
          best.total_return > 0 ? 'positive' : best.total_return < 0 ? 'negative' : 'neutral'
        const worstTone: 'positive' | 'negative' | 'neutral' =
          worst.total_return > 0 ? 'positive' : worst.total_return < 0 ? 'negative' : 'neutral'
        const differentPeriods = periodsDifferMaterially(best, worst)
        if (differentPeriods) {
          sentences.push(
            makeSentence('returns-range', [
              { type: 'text', text: 'Over different date spans, ' },
              { type: 'ticker', ticker: best.ticker },
              { type: 'text', text: ' posted the highest total return (' },
              { type: 'value', text: formatSignedPct(best.total_return), tone: bestTone },
              { type: 'text', text: `, ${best.start} to ${best.end}) while ` },
              { type: 'ticker', ticker: worst.ticker },
              { type: 'text', text: ' posted the lowest (' },
              { type: 'value', text: formatSignedPct(worst.total_return), tone: worstTone },
              { type: 'text', text: `, ${worst.start} to ${worst.end}).` },
            ])
          )
        } else {
          sentences.push(
            makeSentence('returns-range', [
              { type: 'text', text: describePeriod([best, worst], input.range) },
              { type: 'ticker', ticker: best.ticker },
              { type: 'text', text: ' posted the highest total return (' },
              { type: 'value', text: formatSignedPct(best.total_return), tone: bestTone },
              { type: 'text', text: ') while ' },
              { type: 'ticker', ticker: worst.ticker },
              { type: 'text', text: ' posted the lowest (' },
              { type: 'value', text: formatSignedPct(worst.total_return), tone: worstTone },
              { type: 'text', text: ').' },
            ])
          )
        }
      }
    }
  }

  // 5. Effective bets (diversification)
  const div = input.diversification
  if (
    div &&
    div.n_assets >= 2 &&
    typeof div.effective_bets === 'number' &&
    Number.isFinite(div.effective_bets)
  ) {
    const hasAvg = typeof div.avg_corr === 'number' && Number.isFinite(div.avg_corr)
    const segments: SummarySegment[] = [
      { type: 'text', text: `The ${div.n_assets} price assets behaved like ` },
      { type: 'value', text: `${div.effective_bets.toFixed(2)} effective independent bets`, tone: 'neutral' },
    ]
    if (hasAvg) {
      segments.push({
        type: 'text',
        text: ` (average ρ = ${formatSignedCorr(div.avg_corr!)})`,
      })
    }
    segments.push({ type: 'text', text: '.' })
    sentences.push(makeSentence('effective-bets', segments))
  }

  return sentences
}
