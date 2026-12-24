import { formatRequestedRange } from '../utils/dates.ts'
import React, { useMemo, useState } from 'react'
import { type AssetStatRow, useAssetStats } from '../api/marketApi.ts'
import { useAwaitingTickers } from '../hooks/useAwaitingTickers.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import {
  AssetStatSortKey,
  formatAnnVol,
  formatLevel,
  formatSignedChange,
  formatSignedPercent,
  formatSignedRatio,
  getMissingStatTickers,
  getSignedTone,
  isUnitDependentSortKey,
  sortAssetStats,
  SortDirection,
} from '../utils/assetStats.ts'
import { buildAssetStatsCsv, triggerCsvDownload } from '../utils/csv.ts'
import { formatSharpeLabel, formatStatsSharpe } from '../utils/riskFree.ts'
import Card from './Card.tsx'
import MethodDisclosure from './MethodDisclosure.tsx'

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

function isIndexLevel(row: AssetStatRow): boolean {
  return row.kind === 'price' && !row.investable
}

export default function AssetStatsTable() {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const tickerNames = useMarketStore((s) => s.tickerNames)
  const dateRange = useResolvedDateRange()

  const [sortKey, setSortKey] = useState<AssetStatSortKey>('total_return')
  const [sortDir, setSortDir] = useState<SortDirection>('desc')

  const { data, isLoading, isFetching, isPlaceholderData, isError, error, refetch } = useAssetStats(
    selectedTickers,
    dateRange.start,
    dateRange.end
  )
  const awaiting = useAwaitingTickers(selectedTickers, isFetching)

  const sortedRows = useMemo(
    () => (data ? sortAssetStats(data, sortKey, sortDir) : []),
    [data, sortKey, sortDir]
  )

  const missingTickers = useMemo(
    () => (data && !isPlaceholderData ? getMissingStatTickers(selectedTickers, data) : []),
    [selectedTickers, data, isPlaceholderData]
  ).filter((ticker) => !awaiting.includes(ticker))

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
  const hasPriceSeries = sortedRows.some((r) => r.kind === 'price')
  const isGroupedByKind = hasRateSeries && hasPriceSeries && isUnitDependentSortKey(sortKey)

  const sharpeBasis = formatStatsSharpe(sortedRows)

  return (
    <Card
      title="Asset Summary Statistics"
      subtitle={
        sortedRows.length > 0
          ? `${sortedRows.length} of ${selectedTickers.length} assets · ${formatRequestedRange(dateRange.start, dateRange.end)}${sharpeBasis ? ` · ${sharpeBasis}` : ''}`
          : undefined
      }
      actions={
        status === 'ready' ? (
          <button
            type="button"
            className="btn btn-sm"
            onClick={handleExportCsv}
            disabled={isPlaceholderData}
            aria-label="Export CSV (asset summary statistics)"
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
      awaitingData={awaiting.length > 0}
      updating={isPlaceholderData}
    >
      {missingTickers.length > 0 && (
        <div className="notice-banner" role="status">
          <span className="notice-banner-tag">No data</span>
          <span>
            No observations in range for <span className="mono">{missingTickers.join(', ')}</span>.
          </span>
        </div>
      )}

      <div
        className="table-scroll"
        role="region"
        aria-label="Asset summary statistics"
        tabIndex={0}
      >
        <table className="stats-table stats-table--sticky-col">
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
            {sortedRows.map((row, idx) => {
              const name = tickerNames[row.ticker]
              const prevRow = idx > 0 ? sortedRows[idx - 1] : null
              const startsKindGroup = isGroupedByKind && prevRow && prevRow.kind !== row.kind
              return (
                <tr key={row.ticker} className={startsKindGroup ? 'stats-group-break' : undefined}>
                  <td className="stats-ticker-cell" title={name ?? row.ticker}>
                    <span className="mono stats-ticker">{row.ticker}</span>
                    {name && name !== row.ticker ? (
                      <span className="stats-asset-name">{name}</span>
                    ) : null}
                    {row.kind === 'rate' ? <span className="kind-badge">rate</span> : null}
                    {isIndexLevel(row) ? <span className="kind-badge">index</span> : null}
                  </td>
                  <td className="is-num mono">
                    {formatLevel(row.last)}
                    {row.currency ? <span className="stats-unit"> {row.currency}</span> : null}
                  </td>
                  <td className={`is-num mono ${toneClass(row.total_return)}`}>
                    {formatSignedPercent(row.total_return)}
                  </td>
                  <td className={`is-num mono ${toneClass(row.ann_return)}`}>
                    {formatSignedPercent(row.ann_return)}
                  </td>
                  <td className="is-num mono">{formatAnnVol(row.ann_vol, row.kind)}</td>
                  <td
                    className={`is-num mono ${toneClass(row.sharpe)}`}
                    title={row.investable ? formatSharpeLabel(row.risk_free) : undefined}
                  >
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

      {(hasRateSeries || sortedRows.some(isIndexLevel)) ? (
        <MethodDisclosure>
          {hasRateSeries ? (
            <p>
              Rates, spreads and levels that reach zero or below (tagged{' '}
              <span className="kind-badge">rate</span>) report level changes and annualized
              difference volatility instead of percentage returns.
              {isGroupedByKind
                ? ' Price and rate series are grouped separately when sorting by Last, Change, or Ann. Vol.'
                : ''}
            </p>
          ) : null}
          {sortedRows.some(isIndexLevel) ? (
            <p>
              Indexes and economic levels such as money supply (tagged{' '}
              <span className="kind-badge">index</span>) cannot be held as an investment, so they
              have no Sharpe ratio.
            </p>
          ) : null}
        </MethodDisclosure>
      ) : null}
    </Card>
  )
}
