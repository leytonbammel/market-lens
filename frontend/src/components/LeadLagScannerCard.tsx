import React, { useMemo } from 'react'
import { useLeadLag } from '../api/marketApi.ts'
import { useAwaitingTickers } from '../hooks/useAwaitingTickers.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import {
  filterLeadLagPairs,
  formatLagObs,
  isLeadLagPairSelected,
} from '../utils/leadLag.ts'
import { formatSigned } from '../utils/numbers.ts'
import Card from './Card.tsx'
import MethodDisclosure from './MethodDisclosure.tsx'

const MAX_LAG_OPTIONS = [5, 10, 20, 30] as const

function formatSignedCorr(value: number): string {
  return formatSigned(value, 3)
}

export default function LeadLagScannerCard() {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const focusPair = useMarketStore((s) => s.focusPair)
  const selectPair = useMarketStore((s) => s.selectPair)
  const maxLag = useMarketStore((s) => s.scannerMaxLag)
  const setMaxLag = useMarketStore((s) => s.setScannerMaxLag)
  const showNonSignificant = useMarketStore((s) => s.scannerShowNonSignificant)
  const setShowNonSignificant = useMarketStore((s) => s.setScannerShowNonSignificant)
  const dateRange = useResolvedDateRange()

  const { data, isLoading, isFetching, isPlaceholderData, isError, error, refetch } = useLeadLag(
    selectedTickers,
    dateRange.start,
    dateRange.end,
    maxLag
  )
  const awaiting = useAwaitingTickers(selectedTickers, isFetching)

  const pairs = data?.pairs ?? []
  const tested = data?.tested ?? 0

  const significantTotal = data?.significant_total ?? 0
  const visibleRows = useMemo(
    () => filterLeadLagPairs(pairs, showNonSignificant),
    [pairs, showNonSignificant]
  )

  let status: 'ready' | 'loading' | 'empty' | 'error' = 'ready'
  let emptyMessage = 'Add at least 2 assets to scan pairwise lead/lag relationships.'
  if (selectedTickers.length < 2) {
    status = 'empty'
  } else if (isLoading) {
    status = 'loading'
  } else if (isError) {
    status = 'error'
  } else if (tested === 0 || pairs.length === 0) {
    status = 'empty'
    emptyMessage = 'Not enough overlapping observations across selected assets to scan lead/lag pairs.'
  }

  const isTruncated = tested > pairs.length
  const subtitle =
    status === 'ready'
      ? `${tested} ${tested === 1 ? 'pair' : 'pairs'} tested${isTruncated && showNonSignificant ? ` (top ${visibleRows.length} shown)` : ''} · max lag ${maxLag} obs · historical, not predictive`
      : 'Historical, not predictive'

  return (
    <Card
      title="Lead/Lag Scanner"
      subtitle={subtitle}
      actions={
        selectedTickers.length >= 2 ? (
          <div className="scanner-toolbar">
            <div className="segmented" role="group" aria-label="Max lag observations">
              {MAX_LAG_OPTIONS.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  className="segmented-btn"
                  aria-pressed={maxLag === opt}
                  onClick={() => setMaxLag(opt)}
                >
                  ±{opt}
                </button>
              ))}
            </div>

            {status === 'ready' ? (
              <div className="segmented" role="group" aria-label="Filter scanner rows by significance">
                <button
                  type="button"
                  className="segmented-btn"
                  aria-pressed={!showNonSignificant}
                  onClick={() => setShowNonSignificant(false)}
                >
                  Sig ({significantTotal})
                </button>
                <button
                  type="button"
                  className="segmented-btn"
                  aria-pressed={showNonSignificant}
                  onClick={() => setShowNonSignificant(true)}
                >
                  {isTruncated ? `Top ${pairs.length}` : `All (${pairs.length})`}
                </button>
              </div>
            ) : null}
          </div>
        ) : null
      }
      status={status}
      loadingMessage="Scanning lagged cross-correlations across pairs…"
      emptyMessage={emptyMessage}
      errorMessage={error instanceof Error ? error.message : 'Failed to scan lead/lag pairs.'}
      onRetry={() => void refetch()}
      awaitingData={awaiting.length > 0}
      updating={isPlaceholderData}
    >
      {visibleRows.length === 0 ? (
        <div className="scanner-filtered-empty" role="status">
          <p>
            No pairs cleared the Bonferroni-corrected significance threshold across{' '}
            <span className="mono">{tested}</span> tested {tested === 1 ? 'pair' : 'pairs'} (lags
            1–{maxLag} obs).
          </p>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowNonSignificant(true)}
          >
            {isTruncated
              ? `Show top ${pairs.length} non-significant rows`
              : `Show all ${pairs.length} non-significant rows`}
          </button>
        </div>
      ) : (
        <div
          className="table-scroll scanner-table-scroll"
          role="region"
          aria-label="Lead/lag scanner results"
          tabIndex={0}
        >
          <table className="stats-table scanner-table">
            <thead>
              <tr>
                <th scope="col">Leader → Follower</th>
                <th scope="col" className="is-num">
                  Lag (obs)
                </th>
                <th scope="col" className="is-num">
                  Corr (ρ)
                </th>
                <th scope="col" className="is-num">
                  Obs
                </th>
                <th scope="col" className="is-num">
                  Bonferroni
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => {
                const selected = isLeadLagPairSelected(row, focusPair)
                const corrClass =
                  row.corr > 0
                    ? 'tone-positive'
                    : row.corr < 0
                      ? 'tone-negative'
                      : 'tone-neutral'

                return (
                  <tr
                    key={`${row.leader}-${row.follower}-${row.lag}`}
                    className={selected ? 'scanner-row is-selected' : 'scanner-row'}
                    onClick={() => selectPair({ a: row.leader, b: row.follower })}
                  >
                    <td>
                      <button
                        type="button"
                        className="scanner-pair-btn mono"
                        aria-pressed={selected}
                        aria-label={`${row.leader} ${row.follower} — leader to follower at lag ${formatLagObs(row.lag)}, correlation ${formatSignedCorr(row.corr)}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          selectPair({ a: row.leader, b: row.follower })
                        }}
                      >
                        <span>{row.leader}</span>
                        <span className="scanner-arrow" aria-hidden="true">
                          →
                        </span>
                        <span>{row.follower}</span>
                      </button>
                    </td>
                    <td className="is-num mono">{formatLagObs(row.lag)}</td>
                    <td className={`is-num mono ${corrClass}`}>{formatSignedCorr(row.corr)}</td>
                    <td className="is-num mono">{row.n}</td>
                    <td className="is-num">
                      {row.significant ? (
                        <span className="scanner-status scanner-status--sig">
                          <span className="status-dot status-dot--good" aria-hidden="true" />
                          Significant
                        </span>
                      ) : (
                        <span className="scanner-status scanner-status--ns">Not sig.</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {!showNonSignificant && significantTotal > visibleRows.length ? (
        <p className="table-footnote">
          Showing the strongest {visibleRows.length} of {significantTotal} significant pairs.
        </p>
      ) : null}

      <p className="table-footnote">
        Historical, not predictive. 1-obs leads can reflect differing market close times rather
        than a genuine lead. Click any row to inspect the pair.
      </p>

      <MethodDisclosure>
        <p>Lags count common observations (months when either series is monthly).</p>
      </MethodDisclosure>
    </Card>
  )
}
