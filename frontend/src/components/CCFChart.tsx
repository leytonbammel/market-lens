import React, { useMemo } from 'react'
import { useCCF } from '../api/marketApi.ts'
import { useChartTokens } from '../hooks/useTheme.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import { describeCCFLeadLag } from '../utils/ccf.ts'
import Card from './Card.tsx'
import Plot from './Plot.tsx'

export default function CCFChart() {
  const focusPair = useMarketStore((s) => s.focusPair)
  const dateRange = useResolvedDateRange()
  const tokens = useChartTokens()

  const { data, isLoading, isError, error, refetch } = useCCF(
    focusPair?.a ?? null,
    focusPair?.b ?? null,
    dateRange.start,
    dateRange.end
  )

  const summary = useMemo(
    () => (focusPair ? describeCCFLeadLag(focusPair.a, focusPair.b, data) : null),
    [focusPair, data]
  )

  const { plotData, plotLayout } = useMemo(() => {
    if (!focusPair || !data || data.lags.length === 0) {
      return { plotData: [], plotLayout: {} }
    }

    const lagValues = data.lags.map((p) => p.lag)
    const corrValues = data.lags.map((p) => p.corr)
    const bound = data.bound

    const barColors = corrValues.map((c) => {
      if (c === null) return tokens.grid
      return c >= 0 ? tokens.corrPos : tokens.corrNeg
    })

    const barOpacities = corrValues.map((c) => {
      if (c === null) return 0.2
      if (bound === null) return 0.85
      return Math.abs(c) >= bound ? 0.95 : 0.45
    })

    const xMin = Math.min(...lagValues)
    const xMax = Math.max(...lagValues)

    const traces: Record<string, unknown>[] = [
      {
        type: 'bar',
        x: lagValues,
        y: corrValues,
        marker: {
          color: barColors,
          opacity: barOpacities,
        },
        name: 'CCF',
        showlegend: false,
        hovertemplate: 'Lag %{x}<br>ρ = %{y:.3f}<extra></extra>',
      },
    ]

    const shapes: Record<string, unknown>[] = [
      {
        type: 'line',
        x0: 0,
        x1: 0,
        y0: 0,
        y1: 1,
        yref: 'paper',
        line: { color: tokens.axis, width: 1, dash: 'dot' },
      },
    ]

    if (bound !== null) {
      traces.push(
        {
          type: 'scatter',
          x: [xMin, xMax],
          y: [bound, bound],
          mode: 'lines',
          line: { color: tokens.axis, dash: 'dash', width: 1.5 },
          showlegend: false,
          hoverinfo: 'skip',
        },
        {
          type: 'scatter',
          x: [xMin, xMax],
          y: [-bound, -bound],
          mode: 'lines',
          line: { color: tokens.axis, dash: 'dash', width: 1.5 },
          showlegend: false,
          hoverinfo: 'skip',
        }
      )
    }

    return {
      plotData: traces,
      plotLayout: {
        margin: { l: 48, r: 16, t: 12, b: 40 },
        bargap: 0.2,
        xaxis: {
          title: {
            text: `Lag (periods) · positive = ${focusPair.a} leads ${focusPair.b}`,
            font: { size: 11, color: tokens.textMuted },
          },
          showgrid: false,
          zeroline: false,
        },
        yaxis: {
          showgrid: true,
          zeroline: true,
          zerolinewidth: 1,
        },
        shapes,
      },
    }
  }, [focusPair, data, tokens])

  let status: 'ready' | 'loading' | 'empty' | 'error' = 'ready'
  let emptyMessage = 'Select a pair to compute lead/lag cross-correlation.'
  if (!focusPair) {
    status = 'empty'
  } else if (isLoading) {
    status = 'loading'
  } else if (isError) {
    status = 'error'
  } else if (!data || data.lags.length === 0) {
    status = 'empty'
    emptyMessage = `Not enough overlapping changes to compute cross-correlation for ${focusPair.a} and ${focusPair.b}.`
  }

  return (
    <Card
      title={focusPair ? `Cross-Correlation: ${focusPair.a} × ${focusPair.b}` : 'Cross-Correlation'}
      subtitle={
        focusPair && data?.bound !== null && data?.bound !== undefined
          ? `95% bound ±${data.bound.toFixed(3)} · n = ${data.n}`
          : undefined
      }
      status={status}
      loadingMessage="Computing cross-correlation…"
      emptyMessage={emptyMessage}
      errorMessage={error instanceof Error ? error.message : 'Failed to load cross-correlation.'}
      onRetry={() => void refetch()}
    >
      {summary ? (
        <div className="ccf-summary">
          <span
            className={
              summary.significant
                ? 'ccf-summary-label ccf-summary-label--sig'
                : 'ccf-summary-label'
            }
          >
            {summary.significant ? 'Lead / Lag' : 'Summary'}
          </span>
          <span>{summary.sentence}</span>
        </div>
      ) : null}

      <Plot
        data={plotData}
        layout={plotLayout}
        className="ml-plot-wrap--ccf"
        revision={`${focusPair?.a ?? ''}-${focusPair?.b ?? ''}-${data?.n ?? 0}`}
      />
    </Card>
  )
}
