import React from 'react'
import { useCointegration } from '../api/marketApi.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import Card from './Card.tsx'

function formatMetric(value: number | null | undefined, digits: number, suffix = ''): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—'
  return `${value.toFixed(digits)}${suffix}`
}

export default function CointegrationCard() {
  const focusPair = useMarketStore((s) => s.focusPair)
  const dateRange = useResolvedDateRange()

  const { data, isLoading, isError, error, refetch } = useCointegration(
    focusPair?.a ?? null,
    focusPair?.b ?? null,
    dateRange.start,
    dateRange.end
  )

  let status: 'ready' | 'loading' | 'empty' | 'error' = 'ready'
  if (!focusPair) {
    status = 'empty'
  } else if (isLoading) {
    status = 'loading'
  } else if (isError) {
    status = 'error'
  } else if (!data) {
    status = 'empty'
  }

  let pillClass = 'status-pill status-pill--neutral'
  let dotClass = ''
  let pillLabel = 'Unavailable'
  if (data) {
    if (data.is_cointegrated) {
      pillClass = 'status-pill status-pill--good'
      dotClass = 'status-dot status-dot--good'
      pillLabel = 'Cointegrated (p < 0.05)'
    } else if (data.p_value !== null && data.p_value < 0.1) {
      pillClass = 'status-pill status-pill--warning'
      dotClass = 'status-dot status-dot--warning'
      pillLabel = 'Weak evidence (p < 0.10)'
    } else if (data.p_value !== null) {
      pillClass = 'status-pill status-pill--neutral'
      pillLabel = 'Not cointegrated'
    } else {
      pillClass = 'status-pill status-pill--warning'
      dotClass = 'status-dot status-dot--warning'
      pillLabel = 'Insufficient data'
    }
  }

  return (
    <Card
      title="Engle-Granger Cointegration"
      subtitle={focusPair ? `${focusPair.a} on ${focusPair.b}` : undefined}
      actions={
        status === 'ready' && data ? (
          <span className={pillClass}>
            {dotClass ? <span className={dotClass} aria-hidden="true" /> : null}
            {pillLabel}
          </span>
        ) : null
      }
      status={status}
      loadingMessage="Running Engle-Granger test…"
      emptyMessage="Select a pair to run the Engle-Granger cointegration test."
      errorMessage={error instanceof Error ? error.message : 'Failed to run cointegration test.'}
      onRetry={() => void refetch()}
    >
      {data ? (
        <>
          <div className="metrics-grid">
            <div className="metric-box">
              <span className="metric-label">p-value</span>
              <span className="metric-value">{formatMetric(data.p_value, 4)}</span>
            </div>
            <div className="metric-box">
              <span className="metric-label">Hedge ratio</span>
              <span className="metric-value">{formatMetric(data.hedge_ratio, 4)}</span>
            </div>
            <div className="metric-box">
              <span className="metric-label">Half-life</span>
              <span className="metric-value">
                {data.half_life !== null ? formatMetric(data.half_life, 1, ' obs') : '—'}
              </span>
            </div>
          </div>

          {data.interpretation ? (
            <p className="interpretation-text">{data.interpretation}</p>
          ) : null}
        </>
      ) : null}
    </Card>
  )
}
