import type { AssetStatRow } from '../api/marketApi.ts'
import type { HeatmapViewMode } from './heatmap.ts'

export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return ''
  const str = String(value)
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
  mode: HeatmapViewMode = 'corr'
): string {
  const corner = mode === 'change' ? 'Ticker (Delta vs Prior)' : 'Ticker (Correlation)'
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
