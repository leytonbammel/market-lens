import React, { useMemo, useState } from 'react'
import { useAssetStats } from '../api/marketApi.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import {
  AssetStatSortKey,
  formatAnnVol,
  formatLevel,
  formatSignedChange,
  formatSignedPercent,
  formatSignedRatio,
  getSignedTone,
  sortAssetStats,
  SortDirection,
} from '../utils/assetStats.ts'
import { buildAssetStatsCsv, triggerCsvDownload } from '../utils/csv.ts'
import Card from './Card.tsx'

interface ColumnDef {
  key: AssetStatSortKey
  label: string
  align: 'left' | 'right'
  defaultDirection: SortDirection
}

const COLUMNS: ColumnDef[] = [
  { key: 'ticker', label: 'Ticker', align: 'left', defaultDirection: 'asc' },
  { key: 'last', label: 'Last', align: 'right', defaultDirection: 'desc' },
  { key: 'total_return', label: 'Total Ret', align: 'right', defaultDirection: 'desc' },
  { key: 'ann_return', label: 'Ann. Ret', align: 'right', defaultDirection: 'desc' },
  { key: 'ann_vol', label: 'Ann. Vol', align: 'right', defaultDirection: 'desc' },
  { key: 'sharpe', label: 'Sharpe', align: 'right', defaultDirection: 'desc' },
  { key: 'max_drawdown', label: 'Max DD', align: 'right', defaultDirection: 'asc' },
  { key: 'change', label: 'Change', align: 'right', defaultDirection: 'desc' },
  { key: 'observations', label: 'Obs', align: 'right', defaultDirection: 'desc' },
]

function toneClass(value: number | null | undefined): string {
  const tone = getSignedTone(value)
  if (tone === 'positive') return 'tone-positive'
  if (tone === 'negative') return 'tone-negative'
  return 'tone-neutral'
}

export default function AssetStatsTable() {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const tickerNames = useMarketStore((s) => s.tickerNames)
  const dateRange = useResolvedDateRange()

  const [sortKey, setSortKey] = useState<AssetStatSortKey>('total_return')
  const [sortDir, setSortDir] = useState<SortDirection>('desc')

  const { data, isLoading, isError, error, refetch } = useAssetStats(
    selectedTickers,
    dateRange.start,
    dateRange.end
  )

  const sortedRows = useMemo(
    () => (data ? sortAssetStats(data, sortKey, sortDir) : []),
    [data, sortKey, sortDir]
  )

  const handleSort = (col: ColumnDef) => {
    if (sortKey === col.key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(col.key)
      setSortDir(col.defaultDirection)
    }
  }

  const handleExportCsv = () => {
    if (sortedRows.length === 0) return
    const csv = buildAssetStatsCsv(sortedRows)
    triggerCsvDownload(`marketlens-asset-stats-${dateRange.start}-to-${dateRange.end}.csv`, csv)
  }

  let status: 'ready' | 'loading' | 'empty' | 'error' = 'ready'
  if (selectedTickers.length === 0) {
    status = 'empty'
  } else if (isLoading) {
    status = 'loading'
  } else if (isError) {
    status = 'error'
  } else if (sortedRows.length === 0) {
    status = 'empty'
  }

  const hasRateSeries = sortedRows.some((r) => r.kind === 'rate')

  return (
    <Card
      title="Asset Summary Statistics"
      subtitle={
        sortedRows.length > 0
          ? `${sortedRows.length} assets · ${dateRange.start} to ${dateRange.end} · Sharpe assumes rf = 0`
          : undefined
      }
      actions={
        status === 'ready' ? (
          <button
            type="button"
            className="btn btn-sm"
            onClick={handleExportCsv}
            aria-label="Export asset summary statistics as CSV"
          >
            Export CSV
          </button>
        ) : null
      }
      status={status}
      loadingMessage="Computing per-asset summary statistics…"
      emptyMessage="No asset statistics available for the selected date range."
      errorMessage={error instanceof Error ? error.message : 'Failed to load asset statistics.'}
      onRetry={() => void refetch()}
    >
      <div className="table-scroll">
        <table className="stats-table">
          <thead>
            <tr>
              {COLUMNS.map((col) => {
                const isSorted = sortKey === col.key
                const ariaSort = isSorted
                  ? sortDir === 'asc'
                    ? 'ascending'
                    : 'descending'
                  : 'none'

                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={ariaSort}
                    className={col.align === 'right' ? 'is-num' : undefined}
                  >
                    <button
                      type="button"
                      className={
                        isSorted
                          ? `table-sort-btn is-sorted${col.align === 'right' ? ' is-num' : ''}`
                          : `table-sort-btn${col.align === 'right' ? ' is-num' : ''}`
                      }
                      onClick={() => handleSort(col)}
                    >
                      <span>{col.label}</span>
                      <span className="sort-indicator" aria-hidden="true">
                        {isSorted ? (sortDir === 'asc' ? '▲' : '▼') : '↕'}
                      </span>
                    </button>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {sortedRows.map((row) => {
              const name = tickerNames[row.ticker]
              return (
                <tr key={row.ticker}>
                  <td className="stats-ticker-cell" title={name ?? row.ticker}>
                    <span className="mono stats-ticker">{row.ticker}</span>
                    {row.kind === 'rate' ? <span className="kind-badge">rate</span> : null}
                  </td>
                  <td className="is-num mono">{formatLevel(row.last)}</td>
                  <td className={`is-num mono ${toneClass(row.total_return)}`}>
                    {formatSignedPercent(row.total_return)}
                  </td>
                  <td className={`is-num mono ${toneClass(row.ann_return)}`}>
                    {formatSignedPercent(row.ann_return)}
                  </td>
                  <td className="is-num mono">{formatAnnVol(row.ann_vol, row.kind)}</td>
                  <td className={`is-num mono ${toneClass(row.sharpe)}`}>
                    {formatSignedRatio(row.sharpe)}
                  </td>
                  <td className={`is-num mono ${toneClass(row.max_drawdown)}`}>
                    {formatSignedPercent(row.max_drawdown)}
                  </td>
                  <td className={`is-num mono ${toneClass(row.change)}`}>
                    {formatSignedChange(row.change, row.kind)}
                  </td>
                  <td className="is-num mono">{row.observations}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {hasRateSeries ? (
        <p className="table-footnote">
          Rate/spread series (tagged <span className="kind-badge">rate</span>) report level changes
          and annualized difference volatility instead of percentage returns.
        </p>
      ) : null}
    </Card>
  )
}
