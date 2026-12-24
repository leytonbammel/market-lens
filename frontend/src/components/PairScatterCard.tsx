import React, { useMemo } from 'react'
import { usePairScatter } from '../api/marketApi.ts'
import { useChartTokens } from '../hooks/useTheme.ts'
import { useAwaitingTickers } from '../hooks/useAwaitingTickers.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import {
  computeRegressionLine,
  formatR2,
  formatRegressionAlpha,
  formatRegressionBeta,
} from '../utils/scatter.ts'
import { buildScatterAlt } from '../utils/chartAlt.ts'
import Card from './Card.tsx'
import ChartDataTable from './ChartDataTable.tsx'
import Plot from './Plot.tsx'

export default function PairScatterCard() {
  const focusPair = useMarketStore((s) => s.focusPair)
  const dateRange = useResolvedDateRange()
  const tokens = useChartTokens()

  const { data, isLoading, isFetching, isPlaceholderData, isError, error, refetch } = usePairScatter(
    focusPair?.a ?? null,
    focusPair?.b ?? null,
    dateRange.start,
    dateRange.end
  )
  const awaiting = useAwaitingTickers(focusPair ? [focusPair.a, focusPair.b] : [], isFetching)

  const regression = useMemo(
    () => (data ? computeRegressionLine(data.points, data.alpha, data.beta) : null),
    [data]
  )

  const { plotData, plotLayout } = useMemo(() => {
    if (!focusPair || !data || data.points.length === 0) {
      return { plotData: [], plotLayout: {} }
    }

    const xs = data.points.map((pt) => pt.x)
    const ys = data.points.map((pt) => pt.y)
    const dates = data.points.map((pt) => pt.date)

    const traces: Record<string, unknown>[] = [
      {
        type: 'scatter',
        mode: 'markers',
        name: 'Observations',
        x: xs,
        y: ys,
        customdata: dates,
        marker: {
          color: tokens.series[0],
          size: 5,
          opacity: 0.65,
        },
        hovertemplate: `%{customdata}<br>${focusPair.b}: %{x:.4~g}<br>${focusPair.a}: %{y:.4~g}<extra></extra>`,
      },
    ]

    if (regression) {
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: `OLS fit (β = ${formatRegressionBeta(data.beta)})`,
        x: regression.x,
        y: regression.y,
        line: {
          color: tokens.series[1],
          width: 2,
        },
        hoverinfo: 'skip',
      })
    }

    return {
      plotData: traces,
      plotLayout: {
        margin: { l: 56, r: 16, t: traces.length >= 2 ? 48 : 12, b: 44 },
        xaxis: {
          title: {
            text: data.x_label,
            font: { size: 11, color: tokens.textMuted },
          },
          showgrid: true,
          zeroline: true,
          zerolinewidth: 1,
        },
        yaxis: {
          title: {
            text: data.y_label,
            font: { size: 11, color: tokens.textMuted },
          },
          showgrid: true,
          zeroline: true,
          zerolinewidth: 1,
        },
        showlegend: traces.length >= 2,
        legend: {
          orientation: 'h',
          x: 0,
          y: 1.03,
          yanchor: 'bottom',
          font: { family: tokens.fontMono, size: 11, color: tokens.textPrimary },
        },
        hovermode: 'closest',
      },
    }
  }, [focusPair, data, regression, tokens])

  const chartAlt = useMemo(
    () => (focusPair && data && data.points.length > 0 ? buildScatterAlt(focusPair, data) : null),
    [focusPair, data]
  )

  let status: 'ready' | 'loading' | 'empty' | 'error' = 'ready'
  let emptyMessage = 'Select a pair to inspect period changes and OLS regression fit.'
  if (!focusPair) {
    status = 'empty'
  } else if (isLoading) {
    status = 'loading'
  } else if (isError) {
    status = 'error'
  } else if (!data || data.points.length === 0) {
    status = 'empty'
    emptyMessage = `Not enough overlapping observations to plot scatter for ${focusPair.a} vs ${focusPair.b}.`
  }

  return (
    <Card
      id="pair-scatter"
      title={focusPair ? `Return Scatter: ${focusPair.a} vs ${focusPair.b}` : 'Return Scatter'}
      subtitle={
        focusPair && data && data.points.length > 0
          ? `y = ${focusPair.a} on x = ${focusPair.b} · α = ${formatRegressionAlpha(data.alpha)} · n = ${data.n}`
          : undefined
      }
      actions={
        status === 'ready' && data ? (
          <div className="rolling-badges">
            <span className="pair-badge">β = {formatRegressionBeta(data.beta)}</span>
            <span className="pair-badge">R² = {formatR2(data.r2)}</span>
          </div>
        ) : null
      }
      status={status}
      loadingMessage="Computing pair scatter and regression…"
      emptyMessage={emptyMessage}
      errorMessage={error instanceof Error ? error.message : 'Failed to load pair scatter.'}
      onRetry={() => void refetch()}
      awaitingData={awaiting.length > 0}
      updating={isPlaceholderData}
    >
      <Plot
        data={plotData}
        layout={plotLayout}
        className="ml-plot-wrap--scatter"
        ariaLabel={focusPair ? `Return scatter chart for ${focusPair.a} vs ${focusPair.b}` : 'Return scatter chart'}
        ariaDescription={chartAlt?.summary}
        revision={`scatter-${focusPair?.a ?? ''}-${focusPair?.b ?? ''}-${data?.n ?? 0}`}
      />
      <ChartDataTable alt={chartAlt} />
    </Card>
  )
}
