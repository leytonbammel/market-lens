import type { AssetStatRow } from '../api/marketApi.ts'

export type AssetStatSortKey =
  | 'ticker'
  | 'last'
  | 'change'
  | 'total_return'
  | 'ann_return'
  | 'ann_vol'
  | 'sharpe'
  | 'max_drawdown'
  | 'observations'

export type SortDirection = 'asc' | 'desc'

export type SignedTone = 'positive' | 'negative' | 'neutral'

export function sortAssetStats(
  rows: AssetStatRow[],
  key: AssetStatSortKey,
  direction: SortDirection
): AssetStatRow[] {
  const factor = direction === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    if (key === 'ticker') {
      return a.ticker.localeCompare(b.ticker) * factor
    }
    const va = a[key]
    const vb = b[key]
    const aMissing = va === null || va === undefined || !Number.isFinite(va)
    const bMissing = vb === null || vb === undefined || !Number.isFinite(vb)
    if (aMissing && bMissing) return a.ticker.localeCompare(b.ticker)
    if (aMissing) return 1
    if (bMissing) return -1
    if (va === vb) return a.ticker.localeCompare(b.ticker)
    return (va - vb) * factor
  })
}

export function getSignedTone(value: number | null | undefined): SignedTone {
  if (value === null || value === undefined || !Number.isFinite(value) || value === 0) {
    return 'neutral'
  }
  return value > 0 ? 'positive' : 'negative'
}

export function formatSignedPercent(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const pct = value * 100
  const prefix = pct > 0 ? '+' : ''
  return `${prefix}${pct.toFixed(digits)}%`
}

export function formatPercent(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return `${(value * 100).toFixed(digits)}%`
}

export function formatLevel(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const abs = Math.abs(value)
  if (abs === 0) return '0.00'
  if (abs < 0.01) return value.toFixed(4)
  if (abs < 10) return value.toFixed(3)
  return value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

export function formatSignedChange(
  value: number | null | undefined,
  kind: 'price' | 'rate'
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const prefix = value > 0 ? '+' : ''
  const abs = Math.abs(value)
  if (kind === 'rate') {
    return `${prefix}${value.toFixed(2)}`
  }
  if (abs < 0.01 && abs > 0) {
    return `${prefix}${value.toFixed(4)}`
  }
  if (abs >= 1000) {
    const formatted = abs.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
    return `${value < 0 ? '-' : '+'}${formatted}`
  }
  return `${prefix}${value.toFixed(2)}`
}

export function formatAnnVol(
  value: number | null | undefined,
  kind: 'price' | 'rate'
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  if (kind === 'rate') {
    return `${value.toFixed(2)} lvl`
  }
  return formatPercent(value, 1)
}

export function formatSignedRatio(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const prefix = value > 0 ? '+' : ''
  return `${prefix}${value.toFixed(digits)}`
}
