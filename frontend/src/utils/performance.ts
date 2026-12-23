import type { AssetSeriesItem, AssetSeriesResponse } from '../api/marketApi.ts'
import { hasWeekendDates, isLowFrequencyDates } from './pairChart.ts'

export type PerformanceViewMode = 'index' | 'drawdown'

export interface PriceSeriesEntry {
  ticker: string
  dates: string[]
  index: (number | null)[]
  drawdown: (number | null)[]
}

export interface ExtractedPriceSeries {
  series: PriceSeriesEntry[]
  excludedRates: string[]
  missingTickers: string[]
}

const LINE_DASHES = ['solid', 'dash', 'dot', 'dashdot', 'longdash'] as const

export function extractPriceSeries(
  selectedTickers: string[],
  data: AssetSeriesResponse | null | undefined
): ExtractedPriceSeries {
  const series: PriceSeriesEntry[] = []
  const excludedRates: string[] = []
  const missingTickers: string[] = []

  if (!data) {
    return { series, excludedRates, missingTickers }
  }

  for (const ticker of selectedTickers) {
    const item: AssetSeriesItem | undefined = data[ticker]
    if (!item || item.dates.length === 0) {
      missingTickers.push(ticker)
      continue
    }
    if (item.kind !== 'price') {
      excludedRates.push(ticker)
      continue
    }
    series.push({
      ticker,
      dates: item.dates,
      index: item.index,
      drawdown: item.drawdown ?? item.dates.map(() => null),
    })
  }

  return { series, excludedRates, missingTickers }
}

export function shouldHidePerformanceWeekends(series: PriceSeriesEntry[]): boolean {
  if (series.length === 0) return false
  let hasComparable = false
  for (const item of series) {
    if (item.dates.length < 2) continue
    hasComparable = true
    if (hasWeekendDates(item.dates) || isLowFrequencyDates(item.dates)) {
      return false
    }
  }
  return hasComparable
}

export function toDrawdownPercent(values: (number | null)[]): (number | null)[] {
  return values.map((v) =>
    typeof v === 'number' && Number.isFinite(v) ? Number((v * 100).toFixed(4)) : null
  )
}

export function computeDrawdownYRange(series: PriceSeriesEntry[]): [number, number] {
  let minPct = 0
  for (const item of series) {
    for (const v of item.drawdown) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        const pct = v * 100
        if (pct < minPct) minPct = pct
      }
    }
  }
  if (minPct >= -0.01) {
    return [-1, 0.2]
  }
  const padded = Math.min(-1, minPct * 1.08)
  return [padded, Math.max(0.5, Math.abs(minPct) * 0.04)]
}

export function getSeriesLineStyle(
  index: number,
  palette: readonly string[]
): { color: string; dash: string } {
  const count = palette.length || 1
  const color = palette[index % count] ?? '#338ced'
  const cycle = Math.floor(index / count)
  const dash = LINE_DASHES[cycle % LINE_DASHES.length]
  return { color, dash }
}
