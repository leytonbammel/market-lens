import React, { useMemo } from 'react'
import { useAssetCoverage, type AssetCoverage } from '../api/marketApi.ts'
import { useMarketStore } from '../store/useMarketStore.ts'
import { isCsvTicker } from '../utils/presets.ts'
import { formatChipTooltip, latestCoverageDate } from '../utils/coverage.ts'
import { summarizeIngestionErrors, TickerIngestionStatus } from '../utils/ingestion.ts'

export interface TickerChipsProps {
  statuses: Record<string, TickerIngestionStatus>
  onRetryTicker: (ticker: string) => void
  onRetryAllFailed: () => void
  onImportCsv: () => void
}

function renderStatus(
  ticker: string,
  status: TickerIngestionStatus | undefined,
  onRetryTicker: (ticker: string) => void
) {
  if (!status) return null

  if (status.state === 'pending' || status.state === 'running') {
    return (
      <span className="chip-status chip-status--loading" role="status">
        <span className="spinner" aria-hidden="true" />
        Loading
      </span>
    )
  }

  if (status.state === 'retrying') {
    return (
      <span
        className="chip-status chip-status--warning"
        role="status"
        title={status.detail ?? 'The data provider failed; trying again shortly.'}
      >
        <span className="spinner" aria-hidden="true" />
        Retrying
      </span>
    )
  }

  const retryButton = (
    <button
      type="button"
      className="chip-retry"
      onClick={() => onRetryTicker(ticker)}
      aria-label={`Retry loading ${ticker}`}
    >
      Retry
    </button>
  )

  if (status.state === 'ok') {
    return (
      <span className="chip-status chip-status--good">
        <span className="status-dot status-dot--good" aria-hidden="true" />
        OK
      </span>
    )
  }

  if (status.state === 'no_data') {
    return (
      <span
        className="chip-status chip-status--warning"
        title={status.detail ?? 'No market observations returned for this date range.'}
      >
        <span className="status-dot status-dot--warning" aria-hidden="true" />
        No data
        {retryButton}
      </span>
    )
  }

  return (
    <span
      className="chip-status chip-status--critical"
      title={status.detail ?? 'Failed to load market data.'}
    >
      <span className="status-dot status-dot--critical" aria-hidden="true" />
      Error
      {retryButton}
    </span>
  )
}

/** Imported series have no ingestion job: they are either stored or not. */
function renderCsvStatus(isMissing: boolean, onImportCsv: () => void) {
  if (!isMissing) return <span className="chip-kind">Imported</span>
  return (
    <span className="chip-status chip-status--warning">
      <span className="status-dot status-dot--warning" aria-hidden="true" />
      Not imported
      <button type="button" className="chip-retry" onClick={onImportCsv}>
        Import
      </button>
    </span>
  )
}

export default function TickerChips({
  statuses,
  onRetryTicker,
  onRetryAllFailed,
  onImportCsv,
}: TickerChipsProps) {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const tickerNames = useMarketStore((s) => s.tickerNames)
  const removeTicker = useMarketStore((s) => s.removeTicker)
  const clearTickers = useMarketStore((s) => s.clearTickers)
  const { data: coverageRows, isPlaceholderData } = useAssetCoverage(selectedTickers)

  const coverageByTicker = useMemo(() => {
    const map = new Map<string, AssetCoverage>()
    for (const row of coverageRows ?? []) {
      map.set(row.ticker, row)
    }
    return map
  }, [coverageRows])

  const latestDate = latestCoverageDate(
    coverageRows?.filter((row) => selectedTickers.includes(row.ticker))
  )

  if (selectedTickers.length === 0) return null

  const errorItems = selectedTickers
    .filter((ticker) => statuses[ticker]?.state === 'error')
    .map((ticker) => ({
      ticker,
      detail: statuses[ticker]?.detail ?? null,
    }))

  const errorSummary = summarizeIngestionErrors(errorItems)

  return (
    <section className="chips-bar" aria-label="Selected assets">
      <div className="chips-list">
        {selectedTickers.map((ticker) => {
          const status = statuses[ticker]
          const name = tickerNames[ticker]
          const isMissingCsv =
            isCsvTicker(ticker) &&
            coverageRows !== undefined &&
            !isPlaceholderData &&
            !coverageByTicker.has(ticker)
          const chipClass = [
            'ticker-chip',
            status?.state === 'error' ? 'is-error' : '',
            status?.state === 'no_data' || isMissingCsv ? 'is-warning' : '',
          ]
            .filter(Boolean)
            .join(' ')

          const lastDate = coverageByTicker.get(ticker)?.last
          const tooltip = formatChipTooltip(
            ticker,
            name,
            coverageByTicker.get(ticker),
            isMissingCsv
              ? 'This series is not stored here: it was deleted, or the link came from another computer'
              : status?.detail
          )

          return (
            <span
              key={ticker}
              className={chipClass}
              title={tooltip}
            >
              <span className="ticker-chip-symbol">{ticker}</span>
              {isCsvTicker(ticker)
                ? renderCsvStatus(isMissingCsv, onImportCsv)
                : renderStatus(ticker, status, onRetryTicker)}
              {lastDate && lastDate !== latestDate ? (
                <span className="chip-asof mono">to {lastDate}</span>
              ) : null}
              <button
                type="button"
                className="chip-remove"
                onClick={() => removeTicker(ticker)}
                aria-label={`Remove ${ticker}`}
                title={`Remove ${ticker}`}
              >
                ×
              </button>
            </span>
          )
        })}
      </div>

      <div className="chips-actions">
        {latestDate ? (
          <span className="chips-asof">
            Data as of <time dateTime={latestDate} className="mono">{latestDate}</time>
          </span>
        ) : null}
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={clearTickers}
          aria-label="Clear all selected assets"
        >
          Clear all
        </button>
      </div>

      {errorSummary ? (
        <div className="chips-errors" role="alert">
          <div className="chip-error-banner">
            <div>
              <span className="chip-error-banner-label">Error</span>
              <span>{errorSummary}</span>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={onRetryAllFailed}
            >
              {errorItems.length > 1 ? 'Retry all' : 'Retry'}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  )
}
