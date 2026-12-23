import React, { useMemo } from 'react'
import { useCorrelationMatrix, usePairChart } from '../api/marketApi.ts'
import { useChartTokens } from '../hooks/useTheme.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import { isSingleAxisPair, shouldHideWeekends } from '../utils/pairChart.ts'
import Card from './Card.tsx'
import Plot from './Plot.tsx'

export default function PairChart() {
  const focusPair = useMarketStore((s) => s.focusPair)
  const swapFocusPair = useMarketStore((s) => s.swapFocusPair)
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const windowDays = useMarketStore((s) => s.window)
  const dateRange = useResolvedDateRange()
  const tokens = useChartTokens()

  const { data, isLoading, isPlaceholderData, isError, error, refetch } = usePairChart(
    focusPair?.a ?? null,
    focusPair?.b ?? null,
    dateRange.start,
    dateRange.end
  )

  // Subscribe to cached matrix correlation when already fetched, without triggering
  // a network request when the Overview view is inactive.
  const { data: matrixData } = useCorrelationMatrix(
    selectedTickers,
    dateRange.start,
    dateRange.end,
    windowDays,
    false
  )

  const singleAxis = data ? isSingleAxisPair(data.a_kind, data.b_kind) : true

  const { plotData, plotLayout } = useMemo(() => {
    if (!focusPair || !data || data.dates.length === 0) {
      return { plotData: [], plotLayout: {} }
    }

    const hideWeekends = shouldHideWeekends(data.dates)
    const xaxis: Record<string, unknown> = {
      type: 'date',
      showgrid: true,
      zeroline: false,
      anchor: singleAxis ? 'y' : 'y2',
    }
    if (hideWeekends) {
      xaxis.rangebreaks = [{ bounds: ['sat', 'mon'] }]
    }

    if (singleAxis) {
      return {
        plotData: [
          {
            x: data.dates,
            y: data.a,
            name: focusPair.a,
            type: 'scatter',
            mode: 'lines',
            line: { color: tokens.series[0], width: 2 },
            connectgaps: false,
            hovertemplate: `${focusPair.a}: %{y:.2f}<extra></extra>`,
          },
          {
            x: data.dates,
            y: data.b,
            name: focusPair.b,
            type: 'scatter',
            mode: 'lines',
            line: { color: tokens.series[1], width: 2 },
            connectgaps: false,
            hovertemplate: `${focusPair.b}: %{y:.2f}<extra></extra>`,
          },
        ],
        plotLayout: {
          margin: { l: 52, r: 16, t: 32, b: 36 },
          xaxis,
          yaxis: {
            title: {
              text: 'Base 100',
              font: { size: 11, color: tokens.textMuted },
            },
            showgrid: true,
            zeroline: false,
          },
          legend: {
            orientation: 'h',
            x: 0,
            y: 1.12,
            font: { family: tokens.fontMono, size: 11, color: tokens.textPrimary },
          },
          hovermode: 'x unified',
        },
      }
    }

    const aUnit = data.a_kind === 'price' ? 'Base 100' : 'Level'
    const bUnit = data.b_kind === 'price' ? 'Base 100' : 'Level'

    return {
      plotData: [
        {
          x: data.dates,
          y: data.a,
          name: `${focusPair.a} (${aUnit})`,
          type: 'scatter',
          mode: 'lines',
          xaxis: 'x',
          yaxis: 'y',
          line: { color: tokens.series[0], width: 2 },
          connectgaps: false,
          hovertemplate: `${focusPair.a}: %{y:.2f}<extra></extra>`,
        },
        {
          x: data.dates,
          y: data.b,
          name: `${focusPair.b} (${bUnit})`,
          type: 'scatter',
          mode: 'lines',
          xaxis: 'x',
          yaxis: 'y2',
          line: { color: tokens.series[1], width: 2 },
          connectgaps: false,
          hovertemplate: `${focusPair.b}: %{y:.2f}<extra></extra>`,
        },
      ],
      plotLayout: {
        margin: { l: 56, r: 16, t: 34, b: 36 },
        xaxis,
        yaxis: {
          domain: [0.55, 1.0],
          title: {
            text: `${focusPair.a} (${aUnit})`,
            font: { size: 11, color: tokens.textMuted },
          },
          showgrid: true,
          zeroline: false,
        },
        yaxis2: {
          domain: [0.0, 0.43],
          anchor: 'x',
          title: {
            text: `${focusPair.b} (${bUnit})`,
            font: { size: 11, color: tokens.textMuted },
          },
          showgrid: true,
          zeroline: false,
        },
        legend: {
          orientation: 'h',
          x: 0,
          y: 1.11,
          font: { family: tokens.fontMono, size: 11, color: tokens.textPrimary },
        },
        hovermode: 'x unified',
      },
    }
  }, [focusPair, data, singleAxis, tokens])

  const corr = focusPair ? matrixData?.matrix?.[focusPair.a]?.[focusPair.b] : null
  const obs = focusPair ? matrixData?.observations?.[focusPair.a]?.[focusPair.b] : null

  let status: 'ready' | 'loading' | 'empty' | 'error' = 'ready'
  let emptyMessage = 'Choose Asset A and Asset B above, or select a pair from the Correlation Matrix or Scanner.'
  if (!focusPair) {
    status = 'empty'
  } else if (isLoading) {
    status = 'loading'
  } else if (isError) {
    status = 'error'
  } else if (!data || data.dates.length === 0) {
    status = 'empty'
    emptyMessage = `No overlapping observations found for ${focusPair.a} and ${focusPair.b} in this range.`
  }

  const subtitle = focusPair
    ? singleAxis
      ? 'Rebased to 100 at first common positive observation'
      : 'Stacked panels (mixed price / rate units — no dual y-axis)'
    : undefined

  return (
    <Card
      title={focusPair ? `Pair Series: ${focusPair.a} vs ${focusPair.b}` : 'Pair Series'}
      subtitle={subtitle}
      actions={
        focusPair ? (
          <>
            {corr !== null && corr !== undefined ? (
              <span className="pair-badge">
                ρ = {corr.toFixed(3)}
                {obs ? ` · n=${obs}` : ''}
              </span>
            ) : null}
            <button
              type="button"
              className="btn btn-sm"
              onClick={swapFocusPair}
              aria-label={`Swap ${focusPair.a} and ${focusPair.b}`}
            >
              Swap A/B
            </button>
          </>
        ) : null
      }
      status={status}
      loadingMessage="Loading pair series…"
      emptyMessage={emptyMessage}
      errorMessage={error instanceof Error ? error.message : 'Failed to load pair series.'}
      onRetry={() => void refetch()}
      updating={isPlaceholderData}
    >
      <Plot
        data={plotData}
        layout={plotLayout}
        className={singleAxis ? 'ml-plot-wrap--pair' : 'ml-plot-wrap--pair-stacked'}
        revision={`${focusPair?.a ?? ''}-${focusPair?.b ?? ''}-${data?.dates.length ?? 0}`}
      />
    </Card>
  )
}
