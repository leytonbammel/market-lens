import React from 'react'
import { useMarketStore } from '../store/useMarketStore.ts'
import { TickerIngestionStatus } from '../utils/ingestion.ts'

export interface TickerChipsProps {
  statuses: Record<string, TickerIngestionStatus>
  onRetryTicker: (ticker: string) => void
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
      </span>
    )
  }

  return (
    <span
      className="chip-status chip-status--critical"
      title={status.detail ?? 'Failed to load data.'}
    >
      <span className="status-dot status-dot--critical" aria-hidden="true" />
      Error
      <button
        type="button"
        className="chip-retry"
        onClick={() => onRetryTicker(ticker)}
        aria-label={`Retry loading ${ticker}`}
      >
        Retry
      </button>
    </span>
  )
}

export default function TickerChips({ statuses, onRetryTicker }: TickerChipsProps) {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const tickerNames = useMarketStore((s) => s.tickerNames)
  const removeTicker = useMarketStore((s) => s.removeTicker)
  const clearTickers = useMarketStore((s) => s.clearTickers)

  if (selectedTickers.length === 0) return null

  const errorItems = selectedTickers
    .map((ticker) => ({ ticker, status: statuses[ticker] }))
    .filter((item) => item.status?.state === 'error')

  return (
    <section className="chips-bar" aria-label="Selected assets">
      <div className="chips-list">
        {selectedTickers.map((ticker) => {
          const status = statuses[ticker]
          const name = tickerNames[ticker]
          const chipClass = [
            'ticker-chip',
            status?.state === 'error' ? 'is-error' : '',
            status?.state === 'no_data' ? 'is-warning' : '',
          ]
            .filter(Boolean)
            .join(' ')

          const tooltipParts = [name, status?.detail].filter(Boolean)

          return (
            <span
              key={ticker}
              className={chipClass}
              title={tooltipParts.length > 0 ? tooltipParts.join(' — ') : ticker}
            >
              <span className="ticker-chip-symbol">{ticker}</span>
              {renderStatus(ticker, status, onRetryTicker)}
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
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={clearTickers}
          aria-label="Clear all selected assets"
        >
          Clear all
        </button>
      </div>

      {errorItems.length > 0 && (
        <div className="chips-errors" role="alert">
          {errorItems.map(({ ticker, status }) => (
            <div key={ticker} className="chip-error-banner">
              <div>
                <span className="chip-error-banner-label">Error</span>
                <span className="mono">{ticker}</span>:{' '}
                {status?.detail ?? 'Data ingestion failed.'}
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onRetryTicker(ticker)}
              >
                Retry
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
