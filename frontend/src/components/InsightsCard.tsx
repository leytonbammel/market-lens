import React, { useMemo } from 'react'
import { useCorrelationMatrix, useDiversification } from '../api/marketApi.ts'
import { useAwaitingTickers } from '../hooks/useAwaitingTickers.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import {
  computeMatrixInsights,
  PairInsight,
  summarizeDiversification,
} from '../utils/insights.ts'
import { formatSigned } from '../utils/numbers.ts'
import Card from './Card.tsx'

function formatSignedCorr(value: number): string {
  return formatSigned(value, 2)
}

function isPairSelected(
  focusPair: { a: string; b: string } | null,
  insight: PairInsight | null
): boolean {
  if (!focusPair || !insight) return false
  return (
    (focusPair.a === insight.a && focusPair.b === insight.b) ||
    (focusPair.a === insight.b && focusPair.b === insight.a)
  )
}

export default function InsightsCard() {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const windowDays = useMarketStore((s) => s.window)
  const focusPair = useMarketStore((s) => s.focusPair)
  const selectPair = useMarketStore((s) => s.selectPair)
  const dateRange = useResolvedDateRange()

  const { data, isLoading, isFetching, isPlaceholderData, isError, error, refetch } = useCorrelationMatrix(
    selectedTickers,
    dateRange.start,
    dateRange.end,
    windowDays
  )
  const awaiting = useAwaitingTickers(selectedTickers, isFetching)

  const {
    data: divData,
    isLoading: divLoading,
    isPlaceholderData: divPlaceholder,
    isError: divError,
    refetch: refetchDiv,
  } = useDiversification(selectedTickers, dateRange.start, dateRange.end, windowDays)

  const insights = useMemo(() => computeMatrixInsights(data), [data])
  const diversification = useMemo(() => summarizeDiversification(divData), [divData])

  const hasMatrix = Boolean(data && data.tickers.length >= 2)
  let status: 'ready' | 'loading' | 'empty' | 'error' = 'ready'
  if (selectedTickers.length < 2) {
    status = 'empty'
  } else if (isLoading) {
    status = 'loading'
  } else if (isError) {
    status = 'error'
  } else if (!hasMatrix) {
    status = 'empty'
  }

  const selectInsight = (insight: PairInsight | null) => {
    if (!insight) return
    selectPair({ a: insight.a, b: insight.b })
  }

  const cards: Array<{
    key: string
    label: string
    insight: PairInsight | null
    valueText: string
    valueTone: 'positive' | 'negative' | 'neutral'
    detailText: string
    emptyText: string
  }> = [
    {
      key: 'strongest-positive',
      label: 'Strongest Positive',
      insight: insights.strongestPositive,
      valueText: insights.strongestPositive
        ? `ρ = ${formatSignedCorr(insights.strongestPositive.value)}`
        : '—',
      valueTone: insights.strongestPositive ? 'positive' : 'neutral',
      detailText: insights.strongestPositive
        ? `n = ${insights.strongestPositive.observations} common obs`
        : '',
      emptyText: 'No positively correlated pair in this window',
    },
    {
      key: 'most-negative',
      label: 'Most Negative',
      insight: insights.mostNegative,
      valueText: insights.mostNegative
        ? `ρ = ${formatSignedCorr(insights.mostNegative.value)}`
        : '—',
      valueTone: insights.mostNegative ? 'negative' : 'neutral',
      detailText: insights.mostNegative
        ? `n = ${insights.mostNegative.observations} common obs`
        : '',
      emptyText: 'No negatively correlated pair in this window',
    },
    {
      key: 'biggest-change',
      label: 'Biggest Shift vs Prior',
      insight: insights.biggestChange,
      valueText: insights.biggestChange
        ? `Δρ = ${formatSignedCorr(insights.biggestChange.value)}`
        : '—',
      valueTone: insights.biggestChange
        ? insights.biggestChange.value > 0
          ? 'positive'
          : 'negative'
        : 'neutral',
      detailText:
        insights.biggestChange &&
        insights.biggestChange.priorCorr !== null &&
        insights.biggestChange.currentCorr !== null
          ? `${formatSignedCorr(insights.biggestChange.priorCorr)} → ${formatSignedCorr(insights.biggestChange.currentCorr)}`
          : '',
      emptyText: 'Need a longer date range to compare prior window',
    },
  ]

  return (
    <Card
      id="overview-insights"
      title="Pair Insights"
      subtitle={
        hasMatrix
          ? `Click a highlight to inspect that pair (${windowDays}-day window)`
          : undefined
      }
      status={status}
      loadingMessage="Scanning pairs for highlights…"
      emptyMessage="Need at least 2 assets with data to summarize pair relationships."
      errorMessage={error instanceof Error ? error.message : 'Failed to compute pair insights.'}
      onRetry={() => void refetch()}
      awaitingData={awaiting.length > 0}
      updating={isPlaceholderData || divPlaceholder}
    >
      <div className="insights-grid">
        {cards.map((item) => {
          const active = isPairSelected(focusPair, item.insight)
          const valueClass =
            item.valueTone === 'positive'
              ? 'insight-value tone-positive'
              : item.valueTone === 'negative'
                ? 'insight-value tone-negative'
                : 'insight-value tone-neutral'

          if (!item.insight) {
            return (
              <div key={item.key} className="insight-tile insight-tile--empty">
                <span className="insight-label">{item.label}</span>
                <span className="insight-empty">{item.emptyText}</span>
              </div>
            )
          }

          return (
            <button
              key={item.key}
              type="button"
              className={active ? 'insight-tile is-selected' : 'insight-tile'}
              aria-pressed={active}
              aria-label={`${item.label}: ${item.insight.a} and ${item.insight.b}, ${item.valueText}. Select pair.`}
              onClick={() => selectInsight(item.insight)}
            >
              <span className="insight-label">{item.label}</span>
              <span className="insight-pair mono">
                {item.insight.a} × {item.insight.b}
              </span>
              <span className={`${valueClass} mono`}>{item.valueText}</span>
              {item.detailText ? (
                <span className="insight-detail mono">{item.detailText}</span>
              ) : null}
            </button>
          )
        })}

        <div className="insight-tile insight-tile--stat" aria-label="Portfolio diversification">
          <span className="insight-label">Diversification</span>
          {divLoading ? (
            <span className="insight-empty">Computing effective bets…</span>
          ) : divError ? (
            <>
              <span className="insight-empty">Failed to load diversification.</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void refetchDiv()}
              >
                Retry
              </button>
            </>
          ) : diversification.hasValue ? (
            <>
              <span className="insight-pair mono">{diversification.subheadText}</span>
              <span className="insight-value insight-value--accent mono">
                {diversification.primaryText}
              </span>
              <span className="insight-detail mono">{diversification.detailText}</span>
            </>
          ) : (
            <>
              {diversification.subheadText ? (
                <span className="insight-pair mono">{diversification.subheadText}</span>
              ) : null}
              <span className="insight-empty">{diversification.emptyText}</span>
            </>
          )}
        </div>
      </div>
    </Card>
  )
}
