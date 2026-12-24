import { formatRequestedRange } from '../utils/dates.ts'
import React, { useMemo } from 'react'
import {
  useAssetStats,
  useCorrelationMatrix,
  useDiversification,
} from '../api/marketApi.ts'
import { useAwaitingTickers } from '../hooks/useAwaitingTickers.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import { buildOverviewSummary, type SummarySegment } from '../utils/summary.ts'
import Card from './Card.tsx'

export default function SummaryCard() {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const windowDays = useMarketStore((s) => s.window)
  const selectPair = useMarketStore((s) => s.selectPair)
  const dateRange = useResolvedDateRange()

  const matrixQuery = useCorrelationMatrix(
    selectedTickers,
    dateRange.start,
    dateRange.end,
    windowDays
  )
  const statsQuery = useAssetStats(selectedTickers, dateRange.start, dateRange.end)
  const divQuery = useDiversification(
    selectedTickers,
    dateRange.start,
    dateRange.end,
    windowDays
  )

  const sentences = useMemo(
    () =>
      buildOverviewSummary({
        matrix: matrixQuery.data,
        stats: statsQuery.data,
        diversification: divQuery.data,
        range: { start: dateRange.start, end: dateRange.end },
      }),
    [matrixQuery.data, statsQuery.data, divQuery.data, dateRange.start, dateRange.end]
  )

  const isAnyInitialLoading =
    matrixQuery.isLoading || statsQuery.isLoading || divQuery.isLoading
  const isUpdating =
    matrixQuery.isPlaceholderData ||
    statsQuery.isPlaceholderData ||
    divQuery.isPlaceholderData
  const awaiting = useAwaitingTickers(
    selectedTickers,
    matrixQuery.isFetching || statsQuery.isFetching || divQuery.isFetching
  )
  const allErrored = matrixQuery.isError && statsQuery.isError && divQuery.isError

  let status: 'ready' | 'loading' | 'empty' | 'error' = 'ready'
  if (selectedTickers.length < 2) {
    status = 'empty'
  } else if (sentences.length > 0) {
    status = 'ready'
  } else if (isAnyInitialLoading) {
    status = 'loading'
  } else if (allErrored) {
    status = 'error'
  } else {
    status = 'empty'
  }

  const handleRetry = () => {
    void matrixQuery.refetch()
    void statsQuery.refetch()
    void divQuery.refetch()
  }

  const renderSegment = (seg: SummarySegment, index: number) => {
    if (seg.type === 'text') {
      return <React.Fragment key={index}>{seg.text}</React.Fragment>
    }
    if (seg.type === 'pair') {
      return (
        <button
          key={index}
          type="button"
          className="summary-pair-btn mono"
          aria-label={`${seg.a} × ${seg.b} — inspect pair`}
          onClick={() => selectPair({ a: seg.a, b: seg.b })}
        >
          {seg.a} × {seg.b}
        </button>
      )
    }
    if (seg.type === 'ticker') {
      return (
        <span key={index} className="summary-ticker mono">
          {seg.ticker}
        </span>
      )
    }
    const toneClass =
      seg.tone === 'positive'
        ? 'tone-positive'
        : seg.tone === 'negative'
          ? 'tone-negative'
          : 'summary-value-neutral'
    return (
      <span key={index} className={`summary-value mono ${toneClass}`}>
        {seg.text}
      </span>
    )
  }

  return (
    <Card
      id="overview-summary"
      title="Summary"
      subtitle={`${formatRequestedRange(dateRange.start, dateRange.end)} · ${windowDays}-observation window · Click any pair to inspect`}
      status={status}
      loadingMessage="Summarizing basket activity…"
      emptyMessage="Not enough overlapping data in this range to generate a summary."
      errorMessage={
        matrixQuery.error instanceof Error
          ? matrixQuery.error.message
          : 'Failed to load summary data.'
      }
      onRetry={handleRetry}
      awaitingData={awaiting.length > 0}
      updating={isUpdating}
      className="summary-card"
    >
      <ul className="summary-list">
        {sentences.map((sentence) => (
          <li key={sentence.id} className="summary-item">
            {sentence.segments.map((seg, idx) => renderSegment(seg, idx))}
          </li>
        ))}
      </ul>
    </Card>
  )
}
