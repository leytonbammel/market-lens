import React, { useMemo } from 'react'
import { useRollingPair } from '../api/marketApi.ts'
import { useChartTokens } from '../hooks/useTheme.ts'
import { useAwaitingTickers } from '../hooks/useAwaitingTickers.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import { buildRollingPairAlt } from '../utils/chartAlt.ts'
import { formatSigned, formatSmall } from '../utils/numbers.ts'
import { shouldHideWeekends } from '../utils/pairChart.ts'
import Card from './Card.tsx'
import ChartDataTable from './ChartDataTable.tsx'
import Plot from './Plot.tsx'

function latestFinite(values: (number | null)[] | undefined): number | null {
  if (!values) return null
  for (let i = values.length - 1; i >= 0; i -= 1) {
    const v = values[i]
    if (typeof v === 'number' && Number.isFinite(v)) return v
  }
  return null
}

export default function RollingPairCard() {
  const focusPair = useMarketStore((s) => s.focusPair)
  const windowDays = useMarketStore((s) => s.window)
  const dateRange = useResolvedDateRange()
  const tokens = useChartTokens()

  const { data, isLoading, isFetching, isPlaceholderData, isError, error, refetch } = useRollingPair(
    focusPair?.a ?? null,
    focusPair?.b ?? null,
    dateRange.start,
    dateRange.end,
    windowDays
  )
  const awaiting = useAwaitingTickers(focusPair ? [focusPair.a, focusPair.b] : [], isFetching)

  const latestCorr = useMemo(() => latestFinite(data?.corr), [data?.corr])
  const latestBeta = useMemo(() => latestFinite(data?.beta), [data?.beta])

  const { corrPlotData, corrPlotLayout, betaPlotData, betaPlotLayout } = useMemo(() => {
    if (!focusPair || !data || data.dates.length === 0) {
      return {
        corrPlotData: [],
        corrPlotLayout: {},
        betaPlotData: [],
        betaPlotLayout: {},
      }
    }

    const hideWeekends = shouldHideWeekends(data.dates)
    const baseXAxis: Record<string, unknown> = {
      type: 'date',
      showgrid: true,
      zeroline: false,
    }
    if (hideWeekends) {
      baseXAxis.rangebreaks = [{ bounds: ['sat', 'mon'] }]
    }

    const corrTrace = {
      x: data.dates,
      y: data.corr,
      name: 'Rolling ρ',
      type: 'scatter',
      mode: 'lines',
      line: { color: tokens.series[0], width: 2 },
      connectgaps: false,
      showlegend: false,
      hovertemplate: 'ρ = %{y:.3f}<extra></extra>',
    }

    const corrLayout: Record<string, unknown> = {
      margin: { l: 48, r: 16, t: 10, b: 32 },
      xaxis: baseXAxis,
      yaxis: {
        range: [-1.05, 1.05],
        tickvals: [-1, -0.5, 0, 0.5, 1],
        title: {
          text: 'ρ',
          font: { size: 11, color: tokens.textMuted },
        },
        showgrid: true,
        zeroline: true,
        zerolinewidth: 1,
      },
      hovermode: 'x unified',
    }

    const betaTrace = {
      x: data.dates,
      y: data.beta,
      name: 'Rolling β',
      type: 'scatter',
      mode: 'lines',
      line: { color: tokens.series[1], width: 2 },
      connectgaps: false,
      showlegend: false,
      hovertemplate: `β (${focusPair.a} on ${focusPair.b}) = %{y:.4~g}<extra></extra>`,
    }

    const betaLayout: Record<string, unknown> = {
      margin: { l: 48, r: 16, t: 10, b: 32 },
      xaxis: baseXAxis,
      yaxis: {
        title: {
          text: 'β',
          font: { size: 11, color: tokens.textMuted },
        },
        showgrid: true,
        zeroline: true,
        zerolinewidth: 1,
      },
      shapes: [
        {
          type: 'line',
          xref: 'paper',
          x0: 0,
          x1: 1,
          y0: 1,
          y1: 1,
          line: { color: tokens.axis, width: 1, dash: 'dot' },
        },
      ],
      hovermode: 'x unified',
    }

    return {
      corrPlotData: [corrTrace],
      corrPlotLayout: corrLayout,
      betaPlotData: [betaTrace],
      betaPlotLayout: betaLayout,
    }
  }, [focusPair, data, tokens])

  const chartAlt = useMemo(
    () =>
      focusPair && data && data.dates.length > 0
        ? buildRollingPairAlt(focusPair, data, windowDays)
        : null,
    [focusPair, data, windowDays]
  )

  let status: 'ready' | 'loading' | 'empty' | 'error' = 'ready'
  let emptyMessage = 'Select a pair to inspect rolling correlation and beta.'
  if (!focusPair) {
    status = 'empty'
  } else if (isLoading) {
    status = 'loading'
  } else if (isError) {
    status = 'error'
  } else if (!data || data.dates.length === 0) {
    status = 'empty'
    emptyMessage = `Not enough overlapping changes to compute a ${windowDays}-day rolling series for ${focusPair.a} and ${focusPair.b}.`
  }

  return (
    <Card
      id="pair-rolling"
      title={
        focusPair
          ? `Rolling ${windowDays}-Day Correlation & Beta: ${focusPair.a} on ${focusPair.b}`
          : 'Rolling Correlation & Beta'
      }
      subtitle={
        focusPair && data && data.dates.length > 0
          ? `${data.dates.length} rolling points · separate panels (no dual y-axis)`
          : undefined
      }
      actions={
        status === 'ready' && (latestCorr !== null || latestBeta !== null) ? (
          <div className="rolling-badges">
            {latestCorr !== null ? (
              <span className="pair-badge">
                ρ = {formatSigned(latestCorr, 3)}
              </span>
            ) : null}
            {latestBeta !== null ? (
              <span className="pair-badge">β = {formatSmall(latestBeta, 2)}</span>
            ) : null}
          </div>
        ) : null
      }
      status={status}
      loadingMessage="Computing rolling correlation and beta…"
      emptyMessage={emptyMessage}
      errorMessage={error instanceof Error ? error.message : 'Failed to load rolling metrics.'}
      onRetry={() => void refetch()}
      awaitingData={awaiting.length > 0}
      updating={isPlaceholderData}
    >
      <div className="subchart-block">
        <div className="subchart-header">
          <span className="subchart-title">Rolling Correlation (ρ)</span>
          <span className="subchart-meta mono">Window {windowDays} obs</span>
        </div>
        <Plot
          data={corrPlotData}
          layout={corrPlotLayout}
          className="ml-plot-wrap--rolling-corr"
          ariaLabel={
            focusPair
              ? `Rolling correlation chart for ${focusPair.a} and ${focusPair.b}`
              : 'Rolling correlation chart'
          }
          ariaDescription={chartAlt?.corrSummary}
          revision={`corr-${focusPair?.a ?? ''}-${focusPair?.b ?? ''}-${windowDays}-${data?.dates.length ?? 0}`}
        />
      </div>

      <div className="subchart-block">
        <div className="subchart-header">
          <span className="subchart-title">
            Rolling Beta ({focusPair?.a} on {focusPair?.b})
          </span>
          <span className="subchart-meta">Dotted line at β = 1.0</span>
        </div>
        <Plot
          data={betaPlotData}
          layout={betaPlotLayout}
          className="ml-plot-wrap--rolling-beta"
          ariaLabel={
            focusPair
              ? `Rolling beta chart for ${focusPair.a} on ${focusPair.b}`
              : 'Rolling beta chart'
          }
          ariaDescription={chartAlt?.betaSummary}
          revision={`beta-${focusPair?.a ?? ''}-${focusPair?.b ?? ''}-${windowDays}-${data?.dates.length ?? 0}`}
        />
      </div>
      <ChartDataTable alt={chartAlt} />
    </Card>
  )
}
