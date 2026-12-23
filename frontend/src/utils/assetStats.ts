import { formatSmall } from './numbers.ts'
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

const UNIT_DEPENDENT_SORT_KEYS: ReadonlySet<AssetStatSortKey> = new Set([
  'last',
  'change',
  'ann_vol',
])

export function isUnitDependentSortKey(key: AssetStatSortKey): boolean {
  return UNIT_DEPENDENT_SORT_KEYS.has(key)
}

function kindOrder(kind: 'price' | 'rate'): number {
  return kind === 'price' ? 0 : 1
}

export function sortAssetStats(
  rows: AssetStatRow[],
  key: AssetStatSortKey,
  direction: SortDirection
): AssetStatRow[] {
  const factor = direction === 'asc' ? 1 : -1
  const groupByKind = isUnitDependentSortKey(key)

  return [...rows].sort((a, b) => {
    if (groupByKind && a.kind !== b.kind) {
      return kindOrder(a.kind) - kindOrder(b.kind)
    }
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

export function getMissingStatTickers(
  selectedTickers: string[],
  rows: Pick<AssetStatRow, 'ticker'>[] | null | undefined
): string[] {
  const present = new Set((rows ?? []).map((r) => r.ticker))
  return selectedTickers.filter((ticker) => !present.has(ticker))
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

function formatSignificant(value: number, sigDigits: number): string {
  const abs = Math.abs(value)
  if (abs === 0) return '0.00'
  // Use significant digits cleanly without turning tiny positive numbers into 0.0000.
  return value.toPrecision(sigDigits)
}

export function formatLevel(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const abs = Math.abs(value)
  if (abs === 0) return '0.00'
  if (abs < 0.01) return formatSignificant(value, 4)
  if (abs < 10) return formatSmall(value, 3, 4)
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
  const abs = Math.abs(value)
  if (abs === 0) return '0.00'
  const prefix = value > 0 ? '+' : ''
  if (abs < 0.01) {
    return `${prefix}${formatSignificant(value, kind === 'rate' ? 3 : 4)}`
  }
  if (kind === 'rate') {
    return `${prefix}${formatSmall(value, 2)}`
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
    const abs = Math.abs(value)
    if (abs > 0 && abs < 0.01) {
      return `${formatSignificant(value, 3)} lvl`
    }
    return `${formatSmall(value, 2)} lvl`
  }
  return formatPercent(value, 1)
}

export function formatSignedRatio(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const prefix = value > 0 ? '+' : ''
  return `${prefix}${value.toFixed(digits)}`
}
