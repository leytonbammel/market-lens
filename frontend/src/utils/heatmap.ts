import { formatFixed, formatSigned } from './numbers.ts'
export interface HeatmapCellCoord {
  row: number
  col: number
}

export type HeatmapViewMode = 'corr' | 'change'

export interface MatrixLike {
  tickers: string[]
  order?: string[]
  matrix: Record<string, Record<string, number | null>>
  changes?: Record<string, Record<string, number | null>>
}

export interface HeatmapColorScale {
  neg: string
  mid: string
  pos: string
}

export interface HeatmapLabelSpec {
  showLabels: boolean
  fontSize: number
  margins: { l: number; r: number; t: number; b: number }
}

export function getOrderedTickers(
  data: MatrixLike | null | undefined,
  clustered = true
): string[] {
  if (!data) return []
  const present = new Set(data.tickers)
  if (clustered && Array.isArray(data.order) && data.order.length > 0) {
    const ordered = data.order.filter((t) => present.has(t) && Boolean(data.matrix[t]))
    if (ordered.length > 0) return ordered
  }
  return data.tickers.filter((t) => Boolean(data.matrix[t]))
}

export function getHeatmapMatrixValues(
  data: MatrixLike | null | undefined,
  mode: HeatmapViewMode
): Record<string, Record<string, number | null>> {
  if (!data) return {}
  if (mode === 'change') {
    return data.changes ?? {}
  }
  return data.matrix ?? {}
}

export function hasAnyOffDiagonalValue(
  tickers: string[],
  values: Record<string, Record<string, number | null>>
): boolean {
  for (let i = 0; i < tickers.length; i += 1) {
    const a = tickers[i]
    for (let j = i + 1; j < tickers.length; j += 1) {
      const b = tickers[j]
      const val = values[a]?.[b]
      if (typeof val === 'number' && Number.isFinite(val)) {
        return true
      }
    }
  }
  return false
}

export function formatHeatmapCellText(
  value: number | null | undefined,
  mode: HeatmapViewMode
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  if (mode === 'change') {
    return formatSigned(value, 2)
  }
  return formatFixed(value, 2)
}

export function parseHexColor(hex: string): [number, number, number] | null {
  const cleaned = hex.trim().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(cleaned)) {
    const r = parseInt(cleaned[0] + cleaned[0], 16)
    const g = parseInt(cleaned[1] + cleaned[1], 16)
    const b = parseInt(cleaned[2] + cleaned[2], 16)
    return [r, g, b]
  }
  if (/^[0-9a-f]{6}$/i.test(cleaned)) {
    const r = parseInt(cleaned.slice(0, 2), 16)
    const g = parseInt(cleaned.slice(2, 4), 16)
    const b = parseInt(cleaned.slice(4, 6), 16)
    return [r, g, b]
  }
  return null
}

function linearizeChannel(channel255: number): number {
  const s = channel255 / 255
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}

export function relativeLuminance(rgb: [number, number, number]): number {
  return (
    0.2126 * linearizeChannel(rgb[0]) +
    0.7152 * linearizeChannel(rgb[1]) +
    0.0722 * linearizeChannel(rgb[2])
  )
}

export function contrastRatio(l1: number, l2: number): number {
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

export function interpolateCellRgb(
  value: number,
  scale: HeatmapColorScale
): [number, number, number] | null {
  const clamped = Math.max(-1, Math.min(1, value))
  const negRgb = parseHexColor(scale.neg)
  const midRgb = parseHexColor(scale.mid)
  const posRgb = parseHexColor(scale.pos)
  if (!negRgb || !midRgb || !posRgb) return null

  const from = clamped < 0 ? midRgb : midRgb
  const to = clamped < 0 ? negRgb : posRgb
  const t = Math.abs(clamped)

  return [
    Math.round(from[0] + (to[0] - from[0]) * t),
    Math.round(from[1] + (to[1] - from[1]) * t),
    Math.round(from[2] + (to[2] - from[2]) * t),
  ]
}

const LIGHT_TEXT = '#ffffff'
const DARK_TEXT = '#0b0b0b'
const LIGHT_TEXT_LUM = relativeLuminance([255, 255, 255])
const DARK_TEXT_LUM = relativeLuminance([11, 11, 11])

export function getHeatmapCellTextColor(
  value: number | null | undefined,
  scale: HeatmapColorScale,
  neutralTextColor: string
): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return neutralTextColor
  }
  const rgb = interpolateCellRgb(value, scale)
  if (!rgb) return neutralTextColor
  const bgLum = relativeLuminance(rgb)
  const lightContrast = contrastRatio(bgLum, LIGHT_TEXT_LUM)
  const darkContrast = contrastRatio(bgLum, DARK_TEXT_LUM)
  return lightContrast >= darkContrast ? LIGHT_TEXT : DARK_TEXT
}

export function getHeatmapLabelSpec(
  containerWidth: number,
  containerHeight: number,
  tickerCount: number
): HeatmapLabelSpec {
  const compact = containerWidth > 0 && containerWidth < 480
  const margins = compact
    ? { l: 64, r: 48, t: 8, b: 64 }
    : { l: 96, r: 64, t: 12, b: 84 }

  if (tickerCount <= 0) {
    return { showLabels: false, fontSize: 0, margins }
  }

  // Colorbar + padding occupy ~36px inside right margin/plot area on narrow views.
  const effectiveW = Math.max(0, containerWidth - margins.l - margins.r - 24)
  const effectiveH = Math.max(0, containerHeight - margins.t - margins.b)

  if (containerWidth <= 0 || containerHeight <= 0) {
    return {
      showLabels: tickerCount <= 12,
      fontSize: tickerCount > 10 ? 10 : 11,
      margins,
    }
  }

  const cellPx = Math.min(effectiveW / tickerCount, effectiveH / tickerCount)
  if (cellPx < 30) {
    return { showLabels: false, fontSize: 0, margins }
  }
  if (cellPx < 40) {
    return { showLabels: true, fontSize: 9, margins }
  }
  if (cellPx < 52) {
    return { showLabels: true, fontSize: 10, margins }
  }
  return { showLabels: true, fontSize: 11, margins }
}

export function moveHeatmapCursor(
  current: HeatmapCellCoord | null,
  key: string,
  size: number
): HeatmapCellCoord | null {
  if (size <= 0) return null
  const row = current ? current.row : 0
  const col = current ? current.col : Math.min(1, size - 1)

  switch (key) {
    case 'ArrowUp':
      return { row: Math.max(0, row - 1), col }
    case 'ArrowDown':
      return { row: Math.min(size - 1, row + 1), col }
    case 'ArrowLeft':
      return { row, col: Math.max(0, col - 1) }
    case 'ArrowRight':
      return { row, col: Math.min(size - 1, col + 1) }
    case 'Home':
      return { row, col: 0 }
    case 'End':
      return { row, col: size - 1 }
    case 'PageUp':
      return { row: 0, col }
    case 'PageDown':
      return { row: size - 1, col }
    default:
      return current
  }
}

export interface HeatmapCellDetails {
  rowTicker: string
  colTicker: string
  value: number | null
  mode: HeatmapViewMode
  metricLabel: string
  /** Normal-regime details */
  observations?: number | null
  delta?: number | null
  /** Stress-regime details */
  stressValue?: number | null
  calmValue?: number | null
  stressObs?: number | null
  calmObs?: number | null
}

/** Accessible name for a focusable heatmap cell button in the keyboard grid / table. */
export function formatHeatmapCellAriaLabel(details: HeatmapCellDetails): string {
  const { rowTicker, colTicker, value, mode, metricLabel } = details
  const valText =
    value !== null && Number.isFinite(value) ? formatHeatmapCellText(value, mode) : 'unavailable'
  if (rowTicker === colTicker) {
    return `${rowTicker} diagonal cell, ${metricLabel} ${valText}`
  }
  const parts: string[] = [`${rowTicker} versus ${colTicker}`, `${metricLabel} ${valText}`]
  if (details.stressValue !== undefined || details.calmValue !== undefined) {
    const sStr =
      details.stressValue !== null && details.stressValue !== undefined
        ? formatFixed(details.stressValue, 2)
        : 'n/a'
    const cStr =
      details.calmValue !== null && details.calmValue !== undefined
        ? formatFixed(details.calmValue, 2)
        : 'n/a'
    parts.push(`stress ${sStr} (n=${details.stressObs ?? 0})`)
    parts.push(`calm ${cStr} (n=${details.calmObs ?? 0})`)
    // In the difference view the cell's value above is already the difference.
    const diff = (details.stressValue ?? NaN) - (details.calmValue ?? NaN)
    if (mode === 'corr' && Number.isFinite(diff)) {
      parts.push(`stress minus calm ${formatSigned(diff, 2)}`)
    }
  } else {
    if (details.delta !== null && details.delta !== undefined && Number.isFinite(details.delta)) {
      parts.push(`change vs prior ${formatSigned(details.delta, 2)}`)
    }
    if (details.observations !== null && details.observations !== undefined) {
      parts.push(`${details.observations} observations`)
    }
  }
  parts.push('press Enter to inspect pair')
  return parts.join(', ')
}

/** Compact visible readout shown below the heatmap when navigating cells by keyboard. */
export function formatHeatmapCellReadout(details: HeatmapCellDetails): string {
  const { rowTicker, colTicker, value, mode } = details
  const valText =
    value !== null && Number.isFinite(value) ? formatHeatmapCellText(value, mode) : 'n/a'
  if (rowTicker === colTicker) {
    return `${rowTicker} × ${colTicker} (diagonal) · ${valText}`
  }
  if (details.stressValue !== undefined || details.calmValue !== undefined) {
    const sStr =
      details.stressValue !== null && details.stressValue !== undefined
        ? formatFixed(details.stressValue, 2)
        : 'n/a'
    const cStr =
      details.calmValue !== null && details.calmValue !== undefined
        ? formatFixed(details.calmValue, 2)
        : 'n/a'
    // `value` is the stress or calm side itself unless the difference is shown.
    const diff = (details.stressValue ?? NaN) - (details.calmValue ?? NaN)
    const dStr = Number.isFinite(diff) ? formatSigned(diff, 2) : 'n/a'
    return `${rowTicker} × ${colTicker} · Stress ${sStr} (n=${details.stressObs ?? 0}) · Calm ${cStr} (n=${details.calmObs ?? 0}) · Diff ${dStr} · Enter to inspect`
  }
  const parts = [`${rowTicker} × ${colTicker}`, `${mode === 'change' ? 'Δ' : 'ρ'} = ${valText}`]
  if (mode === 'corr' && details.delta !== null && details.delta !== undefined && Number.isFinite(details.delta)) {
    parts.push(`Δ prior = ${formatSigned(details.delta, 2)}`)
  }
  if (details.observations !== null && details.observations !== undefined) {
    parts.push(`n = ${details.observations}`)
  }
  parts.push('Enter to inspect')
  return parts.join(' · ')
}

/** Concise plain-English summary of a correlation matrix for screen readers and table caption context. */
export function describeHeatmapSummary(
  tickers: readonly string[],
  values: Record<string, Record<string, number | null>>,
  mode: HeatmapViewMode,
  title: string
): string {
  if (tickers.length < 2) return `${title}.`
  let minVal = Infinity
  let maxVal = -Infinity
  let minPair: [string, string] | null = null
  let maxPair: [string, string] | null = null
  let pairCount = 0

  for (let i = 0; i < tickers.length; i += 1) {
    for (let j = i + 1; j < tickers.length; j += 1) {
      const a = tickers[i]
      const b = tickers[j]
      const v = values[a]?.[b]
      if (typeof v !== 'number' || !Number.isFinite(v)) continue
      pairCount += 1
      if (v > maxVal) {
        maxVal = v
        maxPair = [a, b]
      }
      if (v < minVal) {
        minVal = v
        minPair = [a, b]
      }
    }
  }

  if (pairCount === 0 || !maxPair || !minPair) {
    return `${title} across ${tickers.length} assets. No pairwise values available.`
  }
  return (
    `${title} across ${tickers.length} assets (${pairCount} pairs). ` +
    `Highest: ${maxPair[0]} × ${maxPair[1]} (${formatHeatmapCellText(maxVal, mode)}). ` +
    `Lowest: ${minPair[0]} × ${minPair[1]} (${formatHeatmapCellText(minVal, mode)}).`
  )
}
