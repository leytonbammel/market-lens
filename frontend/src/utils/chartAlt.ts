import type {
  CCFResponse,
  CointegrationResult,
  PairChartData,
  PairScatterResponse,
  PortfolioResponse,
  RollingPairResponse,
} from '../api/marketApi.ts'
import { formatPercent, formatSignedPercent } from './assetStats.ts'
import { EARLIEST_DATE, formatRequestedRange } from './dates.ts'
import { formatFixed, formatSigned, formatSmall } from './numbers.ts'
import type { PerformanceViewMode, PriceSeriesEntry } from './performance.ts'
import {
  formatPortfolioDate,
  type PortfolioChartMode,
  type RiskContributionRow,
} from './portfolio.ts'
import { formatR2, formatRegressionAlpha, formatRegressionBeta } from './scatter.ts'

export interface ChartTableColumn {
  key: string
  label: string
  align?: 'left' | 'right'
  mono?: boolean
}

export interface ChartTableRow {
  id: string
  cells: Record<string, string>
}

export interface ChartAlternativeData {
  caption: string
  summary: string
  columns: ChartTableColumn[]
  rows: ChartTableRow[]
  footnote?: string
}

/**
 * Pick at most `maxRows` sorted, unique indices covering start, end, evenly spaced
 * checkpoints, and any caller-supplied extrema indices.
 */
export function sampleSeriesIndices(
  length: number,
  maxRows = 16,
  extraIndices: readonly number[] = []
): number[] {
  if (length <= 0) return []
  if (length <= maxRows) {
    return Array.from({ length }, (_, idx) => idx)
  }

  const picked = new Set<number>([0, length - 1])
  for (const idx of extraIndices) {
    if (Number.isInteger(idx) && idx >= 0 && idx < length) {
      picked.add(idx)
    }
  }

  const slots = Math.max(2, maxRows - picked.size + 2)
  const step = (length - 1) / (slots - 1)
  for (let i = 0; i < slots && picked.size < maxRows; i += 1) {
    picked.add(Math.round(i * step))
  }

  return Array.from(picked).sort((a, b) => a - b)
}

function finiteStats(values: readonly (number | null | undefined)[]): {
  first: number | null
  last: number | null
  min: number | null
  max: number | null
  minIdx: number
  maxIdx: number
  count: number
} {
  let first: number | null = null
  let last: number | null = null
  let min: number | null = null
  let max: number | null = null
  let minIdx = -1
  let maxIdx = -1
  let count = 0

  for (let i = 0; i < values.length; i += 1) {
    const v = values[i]
    if (typeof v !== 'number' || !Number.isFinite(v)) continue
    if (first === null) first = v
    last = v
    count += 1
    if (min === null || v < min) {
      min = v
      minIdx = i
    }
    if (max === null || v > max) {
      max = v
      maxIdx = i
    }
  }

  return { first, last, min, max, minIdx, maxIdx, count }
}

function fmtLevel(value: number | null | undefined, kind: 'price' | 'rate' = 'price'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return kind === 'rate' ? formatSmall(value, 3) : formatFixed(value, 2)
}

function fmtPctFraction(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return formatSignedPercent(value, 1)
}

export function buildPerformanceAlt(
  series: readonly PriceSeriesEntry[],
  mode: PerformanceViewMode,
  start: string,
  end: string
): ChartAlternativeData {
  const isDrawdown = mode === 'drawdown'
  const period = start <= EARLIEST_DATE ? `over ${formatRequestedRange(start, end)}` : `from ${start} to ${end}`
  const columns: ChartTableColumn[] = isDrawdown
    ? [
        { key: 'ticker', label: 'Asset', mono: true },
        { key: 'latest', label: 'Latest DD', align: 'right', mono: true },
        { key: 'worst', label: 'Max DD', align: 'right', mono: true },
        { key: 'obs', label: 'Obs', align: 'right', mono: true },
      ]
    : [
        { key: 'ticker', label: 'Asset', mono: true },
        { key: 'start', label: 'Start', align: 'right', mono: true },
        { key: 'latest', label: 'Latest', align: 'right', mono: true },
        { key: 'min', label: 'Min', align: 'right', mono: true },
        { key: 'max', label: 'Max', align: 'right', mono: true },
        { key: 'obs', label: 'Obs', align: 'right', mono: true },
      ]

  const rows: ChartTableRow[] = []
  let bestTicker: string | null = null
  let bestVal = -Infinity
  let worstTicker: string | null = null
  let worstVal = Infinity

  for (const item of series) {
    const vals = isDrawdown ? item.drawdown : item.index
    const st = finiteStats(vals)
    if (isDrawdown) {
      if (st.min !== null && st.min < worstVal) {
        worstVal = st.min
        worstTicker = item.ticker
      }
      rows.push({
        id: item.ticker,
        cells: {
          ticker: item.ticker,
          latest: fmtPctFraction(st.last),
          worst: fmtPctFraction(st.min),
          obs: String(st.count),
        },
      })
    } else {
      if (st.last !== null && st.last > bestVal) {
        bestVal = st.last
        bestTicker = item.ticker
      }
      if (st.last !== null && st.last < worstVal) {
        worstVal = st.last
        worstTicker = item.ticker
      }
      rows.push({
        id: item.ticker,
        cells: {
          ticker: item.ticker,
          start: fmtLevel(st.first),
          latest: fmtLevel(st.last),
          min: fmtLevel(st.min),
          max: fmtLevel(st.max),
          obs: String(st.count),
        },
      })
    }
  }

  const assetLabel = `${series.length} price ${series.length === 1 ? 'asset' : 'assets'}`
  let summary: string
  if (isDrawdown) {
    summary =
      `Drawdown comparison for ${assetLabel} ${period}.` +
      (worstTicker !== null && Number.isFinite(worstVal)
        ? ` Deepest drawdown: ${worstTicker} (${fmtPctFraction(worstVal)}).`
        : '')
  } else {
    const leaderText =
      bestTicker !== null && worstTicker !== null && bestTicker !== worstTicker
        ? ` Highest ending level: ${bestTicker} (${fmtLevel(bestVal)}); lowest: ${worstTicker} (${fmtLevel(worstVal)}).`
        : bestTicker !== null
          ? ` Ending level: ${bestTicker} (${fmtLevel(bestVal)}).`
          : ''
    summary = `Normalized performance (base 100) for ${assetLabel} ${period}.${leaderText}`
  }

  return {
    caption: isDrawdown ? 'Drawdown comparison data table' : 'Normalized performance data table',
    summary,
    columns,
    rows,
  }
}

export function buildPairSeriesAlt(
  pair: { a: string; b: string },
  data: PairChartData
): ChartAlternativeData {
  const aUnit = data.a_kind === 'rate' ? 'level' : 'base 100'
  const bUnit = data.b_kind === 'rate' ? 'level' : 'base 100'
  const aStats = finiteStats(data.a)
  const bStats = finiteStats(data.b)

  const indices = sampleSeriesIndices(data.dates.length, 16, [
    aStats.minIdx,
    aStats.maxIdx,
    bStats.minIdx,
    bStats.maxIdx,
  ])

  const columns: ChartTableColumn[] = [
    { key: 'date', label: 'Date', mono: true },
    { key: 'a', label: `${pair.a} (${aUnit})`, align: 'right', mono: true },
    { key: 'b', label: `${pair.b} (${bUnit})`, align: 'right', mono: true },
  ]

  const rows: ChartTableRow[] = indices.map((idx) => ({
    id: data.dates[idx],
    cells: {
      date: data.dates[idx],
      a: fmtLevel(data.a[idx], data.a_kind),
      b: fmtLevel(data.b[idx], data.b_kind),
    },
  }))

  const firstDate = data.dates[0] ?? ''
  const lastDate = data.dates[data.dates.length - 1] ?? ''
  const summary =
    `Pair series for ${pair.a} (${aUnit}) and ${pair.b} (${bUnit}) across ${data.dates.length} common dates (${firstDate} to ${lastDate}). ` +
    `${pair.a}: ${fmtLevel(aStats.first, data.a_kind)} to ${fmtLevel(aStats.last, data.a_kind)} (range ${fmtLevel(aStats.min, data.a_kind)}–${fmtLevel(aStats.max, data.a_kind)}). ` +
    `${pair.b}: ${fmtLevel(bStats.first, data.b_kind)} to ${fmtLevel(bStats.last, data.b_kind)} (range ${fmtLevel(bStats.min, data.b_kind)}–${fmtLevel(bStats.max, data.b_kind)}).`

  return {
    caption: `Pair series data for ${pair.a} and ${pair.b}`,
    summary,
    columns,
    rows,
    footnote:
      indices.length < data.dates.length
        ? `Showing ${indices.length} key checkpoints (start, end, and extrema) of ${data.dates.length} observations.`
        : undefined,
  }
}

export function buildRollingPairAlt(
  pair: { a: string; b: string },
  data: RollingPairResponse,
  windowDays: number
): ChartAlternativeData & { corrSummary: string; betaSummary: string } {
  const corrStats = finiteStats(data.corr)
  const betaStats = finiteStats(data.beta)
  const indices = sampleSeriesIndices(data.dates.length, 16, [
    corrStats.minIdx,
    corrStats.maxIdx,
    betaStats.minIdx,
    betaStats.maxIdx,
  ])

  const firstDate = data.dates[0] ?? ''
  const lastDate = data.dates[data.dates.length - 1] ?? ''
  const fmtCorr = (v: number | null) => (v === null ? '—' : formatSigned(v, 3))
  const fmtBeta = (v: number | null) => (v === null ? '—' : formatSmall(v, 2))

  const corrSummary =
    `Rolling ${windowDays}-observation correlation between ${pair.a} and ${pair.b} from ${firstDate} to ${lastDate} (${corrStats.count} points): ` +
    `latest ${fmtCorr(corrStats.last)}, min ${fmtCorr(corrStats.min)}, max ${fmtCorr(corrStats.max)}.`
  const betaSummary =
    `Rolling ${windowDays}-observation beta of ${pair.a} on ${pair.b} from ${firstDate} to ${lastDate} (${betaStats.count} points): ` +
    `latest ${fmtBeta(betaStats.last)}, min ${fmtBeta(betaStats.min)}, max ${fmtBeta(betaStats.max)}.`

  const columns: ChartTableColumn[] = [
    { key: 'date', label: 'Date', mono: true },
    { key: 'corr', label: 'Rolling ρ', align: 'right', mono: true },
    { key: 'beta', label: `Rolling β (${pair.a}/${pair.b})`, align: 'right', mono: true },
  ]

  const rows: ChartTableRow[] = indices.map((idx) => ({
    id: data.dates[idx],
    cells: {
      date: data.dates[idx],
      corr: fmtCorr(data.corr[idx] ?? null),
      beta: fmtBeta(data.beta[idx] ?? null),
    },
  }))

  return {
    caption: `Rolling ${windowDays}-observation correlation and beta for ${pair.a} on ${pair.b}`,
    summary: `${corrSummary} ${betaSummary}`,
    corrSummary,
    betaSummary,
    columns,
    rows,
    footnote:
      indices.length < data.dates.length
        ? `Showing ${indices.length} key checkpoints of ${data.dates.length} rolling points.`
        : undefined,
  }
}

export function buildScatterAlt(
  pair: { a: string; b: string },
  data: PairScatterResponse
): ChartAlternativeData {
  const xs = data.points.map((pt) => pt.x)
  const ys = data.points.map((pt) => pt.y)
  const xStats = finiteStats(xs)
  const yStats = finiteStats(ys)
  const indices = sampleSeriesIndices(data.points.length, 16, [
    xStats.minIdx,
    xStats.maxIdx,
    yStats.minIdx,
    yStats.maxIdx,
  ])

  const columns: ChartTableColumn[] = [
    { key: 'date', label: 'Date', mono: true },
    { key: 'x', label: data.x_label, align: 'right', mono: true },
    { key: 'y', label: data.y_label, align: 'right', mono: true },
  ]

  const rows: ChartTableRow[] = indices.map((idx) => {
    const pt = data.points[idx]
    return {
      id: `${pt.date}-${idx}`,
      cells: {
        date: pt.date,
        x: formatSmall(pt.x, 4),
        y: formatSmall(pt.y, 4),
      },
    }
  })

  const summary =
    `Return scatter of ${pair.a} on ${pair.b} across ${data.n} paired observations. ` +
    `OLS fit: slope β = ${formatRegressionBeta(data.beta)}, intercept α = ${formatRegressionAlpha(data.alpha)}, R² = ${formatR2(data.r2)}.`

  return {
    caption: `Return scatter observations for ${pair.a} vs ${pair.b}`,
    summary,
    columns,
    rows,
    footnote:
      indices.length < data.points.length
        ? `Showing ${indices.length} checkpoints (including extremes) of ${data.points.length} observations.`
        : undefined,
  }
}

export function buildCcfAlt(
  pair: { a: string; b: string },
  data: CCFResponse,
  lagUnit: string
): ChartAlternativeData {
  const bound = data.bound
  const threshold = data.threshold ?? null
  const unitPlural = `${lagUnit}s`

  const columns: ChartTableColumn[] = [
    { key: 'lag', label: `Lag (${unitPlural})`, align: 'right', mono: true },
    { key: 'corr', label: 'Correlation (ρ)', align: 'right', mono: true },
    { key: 'note', label: 'Threshold' },
  ]

  const rows: ChartTableRow[] = data.lags.map((pt) => {
    let note = 'Within 95% bound'
    if (pt.corr === null) {
      note = 'Unavailable'
    } else if (threshold !== null && Math.abs(pt.corr) > threshold) {
      note = 'Exceeds multi-lag threshold'
    } else if (bound === null) {
      note = '—'
    } else if (Math.abs(pt.corr) >= bound) {
      note = 'Exceeds 95% bound'
    }
    return {
      id: String(pt.lag),
      cells: {
        lag: pt.lag > 0 ? `+${pt.lag}` : String(pt.lag),
        corr: pt.corr === null ? '—' : formatSigned(pt.corr, 3),
        note,
      },
    }
  })

  const bestText = data.best
    ? ` Peak correlation: ρ = ${formatSigned(data.best.corr, 3)} at lag ${data.best.lag > 0 ? `+${data.best.lag}` : data.best.lag} ${unitPlural}.`
    : ''
  const boundText = bound !== null ? ` 95% single-lag bound ±${formatFixed(bound, 3)}.` : ''
  const summary = `Cross-correlation between ${pair.a} and ${pair.b} across ${data.lags.length} lags (n = ${data.n}; positive lag means ${pair.a} leads ${pair.b}).${bestText}${boundText}`

  return {
    caption: `Cross-correlation table for ${pair.a} and ${pair.b}`,
    summary,
    columns,
    rows,
  }
}

export function buildSpreadAlt(
  pair: { a: string; b: string },
  data: CointegrationResult
): ChartAlternativeData {
  const dates = data.spread?.dates ?? []
  const z = data.spread?.z ?? []
  const st = finiteStats(z)
  const beyond2 = z.filter(
    (v: number | null): v is number => typeof v === 'number' && Math.abs(v) >= 2
  ).length
  const indices = sampleSeriesIndices(dates.length, 16, [st.minIdx, st.maxIdx])

  const columns: ChartTableColumn[] = [
    { key: 'date', label: 'Date', mono: true },
    { key: 'z', label: 'Spread z-score (σ)', align: 'right', mono: true },
  ]

  const rows: ChartTableRow[] = indices.map((idx) => {
    const val = z[idx]
    return {
      id: dates[idx],
      cells: {
        date: dates[idx],
        z: val === null || val === undefined || !Number.isFinite(val) ? '—' : `${formatSigned(val, 2)}σ`,
      },
    }
  })

  const firstDate = dates[0] ?? ''
  const lastDate = dates[dates.length - 1] ?? ''
  const fmtZ = (v: number | null) => (v === null ? '—' : `${formatSigned(v, 2)}σ`)
  const summary =
    `Standardized spread z-score for ${pair.a} on ${pair.b} from ${firstDate} to ${lastDate} (${st.count} points): ` +
    `latest ${fmtZ(st.last)}, min ${fmtZ(st.min)}, max ${fmtZ(st.max)}, ${beyond2} ${beyond2 === 1 ? 'observation' : 'observations'} at or beyond ±2σ.`

  return {
    caption: `Spread z-score data for ${pair.a} on ${pair.b}`,
    summary,
    columns,
    rows,
    footnote:
      indices.length < dates.length
        ? `Showing ${indices.length} key checkpoints of ${dates.length} spread observations.`
        : undefined,
  }
}

export function buildPortfolioChartAlt(
  data: PortfolioResponse,
  mode: PortfolioChartMode
): ChartAlternativeData {
  const isDrawdown = mode === 'drawdown'
  const overlay = data.benchmark && !data.benchmark.reason ? data.benchmark : null
  const portVals = isDrawdown ? data.drawdown : data.index
  const portStats = finiteStats(portVals)

  const benchByDate = new Map<string, number | null>()
  if (overlay) {
    const bVals = isDrawdown ? overlay.drawdown : overlay.index
    for (let i = 0; i < overlay.dates.length; i += 1) {
      benchByDate.set(overlay.dates[i], bVals[i] ?? null)
    }
  }
  const benchVals = overlay ? (isDrawdown ? overlay.drawdown : overlay.index) : []
  const benchStats = finiteStats(benchVals)

  const indices = sampleSeriesIndices(data.dates.length, 16, [portStats.minIdx, portStats.maxIdx])

  const columns: ChartTableColumn[] = [
    { key: 'date', label: 'Period', mono: true },
    {
      key: 'portfolio',
      label: isDrawdown ? 'Portfolio DD' : 'Portfolio (Base 100)',
      align: 'right',
      mono: true,
    },
  ]
  if (overlay) {
    columns.push({
      key: 'benchmark',
      label: isDrawdown ? `${overlay.ticker} DD` : `${overlay.ticker} (aligned)`,
      align: 'right',
      mono: true,
    })
  }

  const fmtVal = (v: number | null | undefined) => (isDrawdown ? fmtPctFraction(v) : fmtLevel(v))

  const rows: ChartTableRow[] = indices.map((idx) => {
    const iso = data.dates[idx]
    const cells: Record<string, string> = {
      date: formatPortfolioDate(iso, data.frequency),
      portfolio: fmtVal(portVals[idx]),
    }
    if (overlay) {
      cells.benchmark = fmtVal(benchByDate.get(iso))
    }
    return { id: iso, cells }
  })

  const firstLabel = data.dates[0] ? formatPortfolioDate(data.dates[0], data.frequency) : ''
  const lastLabel = data.dates[data.dates.length - 1]
    ? formatPortfolioDate(data.dates[data.dates.length - 1], data.frequency)
    : ''

  let summary: string
  if (isDrawdown) {
    summary =
      `Portfolio drawdown from ${firstLabel} to ${lastLabel} (${data.dates.length} points): ` +
      `latest ${fmtPctFraction(portStats.last)}, deepest ${fmtPctFraction(portStats.min)}.` +
      (overlay
        ? ` ${overlay.ticker} benchmark: latest ${fmtPctFraction(benchStats.last)}, deepest ${fmtPctFraction(benchStats.min)}.`
        : '')
  } else {
    summary =
      `Portfolio growth of 100 from ${firstLabel} to ${lastLabel} (${data.dates.length} points): ` +
      `ended at ${fmtLevel(portStats.last)} (min ${fmtLevel(portStats.min)}, max ${fmtLevel(portStats.max)}).` +
      (overlay ? ` ${overlay.ticker} benchmark ended at ${fmtLevel(benchStats.last)}.` : '')
  }

  return {
    caption: isDrawdown ? 'Portfolio drawdown data table' : 'Portfolio growth data table',
    summary,
    columns,
    rows,
    footnote:
      indices.length < data.dates.length
        ? `Showing ${indices.length} key checkpoints of ${data.dates.length} periods.`
        : undefined,
  }
}

export function buildRiskContributionAlt(
  rows: readonly RiskContributionRow[]
): ChartAlternativeData {
  const columns: ChartTableColumn[] = [
    { key: 'ticker', label: 'Asset', mono: true },
    { key: 'weight', label: 'Weight', align: 'right', mono: true },
    { key: 'risk', label: 'Risk share', align: 'right', mono: true },
    { key: 'diff', label: 'Risk − Weight (pp)', align: 'right', mono: true },
  ]

  let topRow: RiskContributionRow | null = null
  for (const row of rows) {
    if (row.riskPct !== null && (topRow === null || row.riskPct > (topRow.riskPct ?? -Infinity))) {
      topRow = row
    }
  }

  const tableRows: ChartTableRow[] = rows.map((row) => ({
    id: row.ticker,
    cells: {
      ticker: row.ticker,
      weight: formatPercent(row.weightPct / 100, 1),
      risk: row.riskPct === null ? '—' : formatPercent(row.riskPct / 100, 1),
      diff: row.riskPct === null ? '—' : formatSigned(row.riskPct - row.weightPct, 1),
    },
  }))

  const topText =
    topRow && topRow.riskPct !== null
      ? ` Largest risk contributor: ${topRow.ticker} (${formatFixed(topRow.riskPct, 1)}% of variance vs ${formatFixed(topRow.weightPct, 1)}% weight).`
      : ''
  const summary = `Portfolio variance risk contribution compared with weight across ${rows.length} ${rows.length === 1 ? 'asset' : 'assets'}.${topText}`

  return {
    caption: 'Risk contribution versus portfolio weight table',
    summary,
    columns,
    rows: tableRows,
  }
}
