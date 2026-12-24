import type { AssetStatRow } from '../api/marketApi.ts'
import type { HeatmapViewMode } from './heatmap.ts'

const NUMERIC_STRING_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/
const FORMULA_TRIGGER_RE = /^[\t\r ]*[=+\-@]|^[\t\r]/

export function isNumericString(value: string): boolean {
  const trimmed = value.trim()
  return trimmed.length > 0 && NUMERIC_STRING_RE.test(trimmed)
}

export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return ''
  let str: string
  if (typeof value === 'number') {
    str = Number.isFinite(value) ? String(value) : ''
  } else {
    str = String(value)
    if (!isNumericString(str) && FORMULA_TRIGGER_RE.test(str)) {
      str = `'${str}`
    }
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

export function serializeCsvRows(rows: Array<Array<string | number | null | undefined>>): string {
  return rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n') + '\r\n'
}

export function buildMatrixCsv(
  tickers: string[],
  values: Record<string, Record<string, number | null>>,
  mode: HeatmapViewMode = 'corr',
  customCorner?: string,
  base: string | null = null
): string {
  const title =
    customCorner ?? (mode === 'change' ? 'Ticker (Delta vs Prior)' : 'Ticker (Correlation)')
  const corner = base ? title.replace(/\)$/, `, base currency ${base})`) : title
  const header: Array<string | number | null> = [corner, ...tickers]
  const rows: Array<Array<string | number | null>> = [header]

  for (const rowTicker of tickers) {
    const line: Array<string | number | null> = [rowTicker]
    for (const colTicker of tickers) {
      const val = values[rowTicker]?.[colTicker]
      line.push(val !== null && val !== undefined && Number.isFinite(val) ? val.toFixed(4) : '')
    }
    rows.push(line)
  }

  return serializeCsvRows(rows)
}

export function buildAssetStatsCsv(rows: AssetStatRow[]): string {
  const header = [
    'Ticker',
    'Kind',
    'Start',
    'End',
    'Observations',
    'Last',
    'Change',
    'Total Return',
    'Annualized Return',
    'Annualized Volatility',
    'Sharpe Ratio',
    'Max Drawdown',
    'Currency',
    'Sharpe Risk-Free Rate',
    'Risk-Free Series',
  ]

  const body = rows.map((row) => [
    row.ticker,
    row.kind,
    row.start,
    row.end,
    row.observations,
    row.last,
    row.change,
    row.total_return,
    row.ann_return,
    row.ann_vol,
    row.sharpe,
    row.max_drawdown,
    row.currency,
    // Blank for what has no Sharpe ratio, and where the rate is not known.
    row.investable ? (row.risk_free ? row.risk_free.rate : 0) : null,
    row.risk_free?.ticker,
  ])

  return serializeCsvRows([header, ...body])
}

export function triggerCsvDownload(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
