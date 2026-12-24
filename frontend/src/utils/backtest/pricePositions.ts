import type { TradeRow } from '../../api/backtestApi.ts'
import type { AssetSeriesItem } from '../../api/marketApi.ts'
import { escapePlotlyText } from './plotlyText.ts'
import { formatBacktestMoney, formatBacktestPct, formatExitReason } from './results.ts'

export interface ReconstructedPriceSeries {
  dates: string[]
  prices: (number | null)[]
  isRebased: boolean
}

const MS_PER_DAY = 86_400_000

function parseIsoDate(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  return Date.UTC(y, (m || 1) - 1, d || 1)
}

function formatIsoDate(ms: number): string {
  const dt = new Date(ms)
  const y = dt.getUTCFullYear()
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const d = String(dt.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** Resolve the end date of a trade: exit date if closed, else entry + days (clamped to runEnd). */
export function resolveTradeEndDate(
  trade: Pick<TradeRow, 'entry' | 'exit' | 'days'>,
  runEnd: string
): string {
  if (trade.exit !== null) return trade.exit
  const endMs = parseIsoDate(trade.entry) + Math.max(0, trade.days) * MS_PER_DAY
  const runEndMs = parseIsoDate(runEnd)
  const clamped = Math.min(endMs, runEndMs)
  const resolved = formatIsoDate(clamped)
  return resolved >= trade.entry ? resolved : trade.entry
}

/**
 * Format a price using significant digits (never fixed decimals that round small prices to 0).
 */
export function formatSignificantPrice(price: number): string {
  if (!Number.isFinite(price)) return '–'
  if (price === 0) return '0'
  const abs = Math.abs(price)
  if (abs >= 1000) return Number(price.toPrecision(6)).toString()
  if (abs >= 1) return Number(price.toPrecision(5)).toString()
  // Avoid scientific notation for small positive/negative coin prices (down to 1e-10)
  if (abs >= 1e-10) {
    const exp = Math.floor(Math.log10(abs))
    const decimals = Math.max(0, 4 - 1 - exp)
    return price.toFixed(Math.min(decimals, 12)).replace(/\.?0+$/, '')
  }
  return price.toPrecision(4)
}

/**
 * Recover raw prices (same currency and adjustment as backtest trade prices) from
 * `/api/assets/series` (rebased to 100). Takes the scale from a trade's `entry_price`
 * first (exact), then falls back to `/api/assets/stats` `last`.
 */
export function reconstructAssetPrices(
  series: AssetSeriesItem | null | undefined,
  statLast: number | null | undefined,
  assetTrades: readonly TradeRow[] = []
): ReconstructedPriceSeries {
  if (!series || series.dates.length === 0) {
    return { dates: [], prices: [], isRebased: false }
  }
  if (series.kind === 'rate') {
    return { dates: series.dates, prices: series.index, isRebased: false }
  }

  let scale: number | null = null

  if (assetTrades.length > 0) {
    const indexByDate = new Map<string, number>()
    for (let i = 0; i < series.dates.length; i += 1) {
      const idxVal = series.index[i]
      if (idxVal !== null && Number.isFinite(idxVal) && idxVal > 0) {
        indexByDate.set(series.dates[i], idxVal)
      }
    }
    for (const t of assetTrades) {
      const idxVal = indexByDate.get(t.entry)
      if (idxVal !== undefined && Number.isFinite(t.entry_price) && t.entry_price > 0) {
        scale = t.entry_price / idxVal
        break
      }
    }
  }

  if (scale === null && statLast !== null && statLast !== undefined && Number.isFinite(statLast) && statLast > 0) {
    for (let i = series.index.length - 1; i >= 0; i -= 1) {
      const idxVal = series.index[i]
      if (idxVal !== null && Number.isFinite(idxVal) && idxVal > 0) {
        scale = statLast / idxVal
        break
      }
    }
  }

  if (scale === null) {
    return { dates: series.dates, prices: series.index, isRebased: true }
  }

  const prices = series.index.map((v) =>
    v !== null && Number.isFinite(v) ? v * scale! : null
  )
  return { dates: series.dates, prices, isRebased: false }
}

/** True when all positive prices span more than the ratio (log scale default). */
export function shouldDefaultLogScale(prices: readonly (number | null)[], ratio = 5): boolean {
  let lo = Infinity
  let hi = -Infinity
  for (const v of prices) {
    if (v !== null && Number.isFinite(v) && v > 0) {
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
  }
  return Number.isFinite(lo) && Number.isFinite(hi) && lo > 0 && hi / lo > ratio
}

export interface MarkTracePoints {
  x: string[]
  y: number[]
  text: string[]
}

export interface PositionSpan {
  start: string
  end: string
  side: 'long' | 'short'
  isOpen: boolean
}

export interface PositionMarksAndSpans {
  longEntries: MarkTracePoints
  longExits: MarkTracePoints
  shortEntries: MarkTracePoints
  shortExits: MarkTracePoints
  longSpans: PositionSpan[]
  shortSpans: PositionSpan[]
}

function formatPriceLabel(price: number | null, priceCurrency: string | null): string {
  if (price === null || !Number.isFinite(price)) return '–'
  const num = formatSignificantPrice(price)
  return priceCurrency ? `${escapePlotlyText(priceCurrency)} ${num}` : num
}

function buildResultLine(trade: TradeRow, pnlCurrency: string | null): string {
  const pct = formatBacktestPct(trade.return, 1, true)
  const pnl = escapePlotlyText(formatBacktestMoney(trade.pnl, pnlCurrency))
  const label = trade.exit === null ? 'Unrealized result' : 'Trade result'
  return `${label}: ${pct} (${pnl})`
}

/**
 * Group an asset's trades into 4 mark buckets (one trace per mark kind) and 2 span lists
 * (long vs short). Keeps Plotly trace count O(1) even for hundreds of trades.
 */
export function buildPositionMarksAndSpans(
  trades: readonly TradeRow[],
  ticker: string,
  runEnd: string,
  pnlCurrency: string | null = null,
  priceCurrency: string | null = pnlCurrency,
  bust = false
): PositionMarksAndSpans {
  const empty = (): MarkTracePoints => ({ x: [], y: [], text: [] })
  const longEntries = empty()
  const longExits = empty()
  const shortEntries = empty()
  const shortExits = empty()
  const longSpans: PositionSpan[] = []
  const shortSpans: PositionSpan[] = []

  for (const t of trades) {
    if (t.ticker !== ticker) continue
    const isLong = t.side === 'long'
    const isOpen = t.exit === null
    const spanEnd = resolveTradeEndDate(t, runEnd)
    const span: PositionSpan = {
      start: t.entry,
      end: spanEnd >= t.entry ? spanEnd : t.entry,
      side: t.side,
      isOpen,
    }
    if (isLong) {
      longSpans.push(span)
    } else {
      shortSpans.push(span)
    }

    const entryReason = isLong ? 'Entered long position' : 'Entered short position'
    const exitReasonText = escapePlotlyText(formatExitReason(t.exit_reason))
    const exitNote = isOpen
      ? bust
        ? 'Still open when the account was wiped out'
        : 'Still open at end of test'
      : `Exited ${t.exit} (${exitReasonText})`
    const entryHover = [
      `<b>${isLong ? 'Long entry' : 'Short entry'}</b>`,
      `Date: ${t.entry}`,
      `Price: ${formatPriceLabel(t.entry_price, priceCurrency)}`,
      `Reason: ${entryReason}`,
      exitNote,
      buildResultLine(t, pnlCurrency),
    ].join('<br>')

    const entryBucket = isLong ? longEntries : shortEntries
    entryBucket.x.push(t.entry)
    entryBucket.y.push(t.entry_price)
    entryBucket.text.push(entryHover)

    if (!isOpen && t.exit !== null && t.exit_price !== null && Number.isFinite(t.exit_price)) {
      const exitHover = [
        `<b>${isLong ? 'Long exit' : 'Short exit'}</b>`,
        `Date: ${t.exit}`,
        `Price: ${formatPriceLabel(t.exit_price, priceCurrency)}`,
        `Reason: ${exitReasonText}`,
        `Held ${t.days} ${t.days === 1 ? 'day' : 'days'} (entered ${t.entry})`,
        buildResultLine(t, pnlCurrency),
      ].join('<br>')

      const exitBucket = isLong ? longExits : shortExits
      exitBucket.x.push(t.exit)
      exitBucket.y.push(t.exit_price)
      exitBucket.text.push(exitHover)
    }
  }

  return {
    longEntries,
    longExits,
    shortEntries,
    shortExits,
    longSpans,
    shortSpans,
  }
}

/**
 * Build a single Plotly filled-polygon trace (`fill: 'toself'`) covering all spans
 * separated by `null` breaks, so hundreds of trades render as one SVG path.
 */
export function buildSpanPolygonCoords(
  spans: readonly PositionSpan[],
  yMin: number,
  yMax: number
): { x: (string | null)[]; y: (number | null)[] } {
  const x: (string | null)[] = []
  const y: (number | null)[] = []
  for (const s of spans) {
    x.push(s.start, s.end, s.end, s.start, s.start, null)
    y.push(yMin, yMin, yMax, yMax, yMin, null)
  }
  return { x, y }
}

/**
 * Build a single-trace horizontal strip along `yLevel` for all spans (used to distinguish
 * long vs short without relying on colour when borders are omitted on dense charts).
 */
export function buildSpanStripCoords(
  spans: readonly PositionSpan[],
  yLevel: number
): { x: (string | null)[]; y: (number | null)[] } {
  const x: (string | null)[] = []
  const y: (number | null)[] = []
  for (const s of spans) {
    x.push(s.start, s.end, null)
    y.push(yLevel, yLevel, null)
  }
  return { x, y }
}

/** Count how many spans overlap [windowStart, windowEnd] (or total spans if unzoomed). */
export function countSpansInWindow(
  spans: readonly PositionSpan[],
  windowStart?: string,
  windowEnd?: string
): number {
  if (!windowStart && !windowEnd) return spans.length
  let count = 0
  for (const s of spans) {
    if (windowEnd && s.start > windowEnd) continue
    if (windowStart && s.end < windowStart) continue
    count += 1
  }
  return count
}

/**
 * Compute an x-axis zoom window around a trade with breathing room on both sides
 * (at least 14 days, up to 90 days), softly bounded to the run's dates.
 */
export function computeTradeZoomRange(
  trade: Pick<TradeRow, 'entry' | 'exit' | 'days'>,
  runStart: string,
  runEnd: string
): { start: string; end: string } {
  const entryMs = parseIsoDate(trade.entry)
  const exitMs = parseIsoDate(resolveTradeEndDate(trade, runEnd))
  const runStartMs = parseIsoDate(runStart)
  const runEndMs = parseIsoDate(runEnd)

  const spanDays = Math.max(1, Math.round((exitMs - entryMs) / MS_PER_DAY))
  const padDays = Math.max(14, Math.min(90, Math.round(spanDays * 0.5)))

  const minBound = runStartMs - 3 * MS_PER_DAY
  const maxBound = runEndMs + 3 * MS_PER_DAY
  const zStart = Math.max(minBound, entryMs - padDays * MS_PER_DAY)
  const zEnd = Math.min(maxBound, exitMs + padDays * MS_PER_DAY)

  return {
    start: formatIsoDate(zStart),
    end: formatIsoDate(Math.max(zStart + MS_PER_DAY, zEnd)),
  }
}

/**
 * Compute a padded [yMin, yMax] range for the prices visible within [windowStart, windowEnd]
 * (plus any focused trade's entry/exit prices) so filled span polygons never stretch y-autorange.
 */
export function computeLocalPriceRange(
  dates: readonly string[],
  prices: readonly (number | null)[],
  windowStart?: string,
  windowEnd?: string,
  focusedTrade?: Pick<TradeRow, 'entry_price' | 'exit_price'> | null,
  logScale = false
): [number, number] | null {
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < dates.length; i += 1) {
    const d = dates[i]
    if (windowStart && d < windowStart) continue
    if (windowEnd && d > windowEnd) continue
    const v = prices[i]
    if (v !== null && Number.isFinite(v) && (!logScale || v > 0)) {
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
  }
  if (focusedTrade) {
    if (Number.isFinite(focusedTrade.entry_price) && (!logScale || focusedTrade.entry_price > 0)) {
      if (focusedTrade.entry_price < lo) lo = focusedTrade.entry_price
      if (focusedTrade.entry_price > hi) hi = focusedTrade.entry_price
    }
    if (
      focusedTrade.exit_price !== null &&
      Number.isFinite(focusedTrade.exit_price) &&
      (!logScale || focusedTrade.exit_price > 0)
    ) {
      if (focusedTrade.exit_price < lo) lo = focusedTrade.exit_price
      if (focusedTrade.exit_price > hi) hi = focusedTrade.exit_price
    }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null
  if (logScale) {
    const logLo = Math.log10(lo)
    const logHi = Math.log10(hi)
    const spread = logHi - logLo
    const pad = spread > 0 ? spread * 0.08 : 0.05
    return [Math.pow(10, logLo - pad), Math.pow(10, logHi + pad)]
  }
  const spread = hi - lo
  const pad = spread > 0 ? spread * 0.08 : Math.max(Math.abs(lo) * 0.05, 1)
  return [lo - pad, hi + pad]
}

export function describePricePositionsChart(
  ticker: string,
  start: string,
  end: string,
  assetTrades: readonly TradeRow[],
  zoomedTrade: TradeRow | null,
  bust = false
): string {
  const longs = assetTrades.filter((t) => t.side === 'long').length
  const shorts = assetTrades.filter((t) => t.side === 'short').length
  const openCount = assetTrades.filter((t) => t.exit === null).length

  const parts: string[] = [`Price and positions for ${ticker} from ${start} to ${end}.`]
  if (assetTrades.length === 0) {
    parts.push('No discrete trade entries recorded for this asset.')
  } else {
    const counts: string[] = []
    if (longs > 0) counts.push(`${longs} long`)
    if (shorts > 0) counts.push(`${shorts} short`)
    const openWords = bust ? 'still open when the account was wiped out' : 'still open'
    parts.push(
      `${assetTrades.length} ${assetTrades.length === 1 ? 'trade' : 'trades'} (${counts.join(', ')}${openCount > 0 ? `, ${openCount} ${openWords}` : ''}).`
    )
  }
  if (zoomedTrade) {
    const zoomEndWords = zoomedTrade.exit
      ? ` and exited ${zoomedTrade.exit}`
      : bust
        ? ' (still open when the account was wiped out)'
        : ' (still open)'
    parts.push(
      `Zoomed to ${zoomedTrade.side} trade entered ${zoomedTrade.entry}${zoomEndWords}.`
    )
  }
  return parts.join(' ')
}
