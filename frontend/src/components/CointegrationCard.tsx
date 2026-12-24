import React, { useMemo } from 'react'
import { useCointegration } from '../api/marketApi.ts'
import { useChartTokens } from '../hooks/useTheme.ts'
import { useAwaitingTickers } from '../hooks/useAwaitingTickers.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import { buildSpreadAlt } from '../utils/chartAlt.ts'
import { formatSigned, formatSmall } from '../utils/numbers.ts'
import { shouldHideWeekends } from '../utils/pairChart.ts'
import Card from './Card.tsx'
import ChartDataTable from './ChartDataTable.tsx'
import MethodDisclosure from './MethodDisclosure.tsx'
import Plot from './Plot.tsx'

function formatMetric(value: number | null | undefined, digits: number, suffix = ''): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—'
  return `${formatSmall(value, digits)}${suffix}`
}

function latestFinite(values: (number | null)[] | undefined): number | null {
  if (!values) return null
  for (let i = values.length - 1; i >= 0; i -= 1) {
    const v = values[i]
    if (typeof v === 'number' && Number.isFinite(v)) return v
  }
  return null
}

export default function CointegrationCard() {
  const focusPair = useMarketStore((s) => s.focusPair)
  const dateRange = useResolvedDateRange()
  const tokens = useChartTokens()

  const { data, isLoading, isFetching, isPlaceholderData, isError, error, refetch } = useCointegration(
    focusPair?.a ?? null,
    focusPair?.b ?? null,
    dateRange.start,
    dateRange.end
  )
  const awaiting = useAwaitingTickers(focusPair ? [focusPair.a, focusPair.b] : [], isFetching)

  const latestZ = useMemo(() => latestFinite(data?.spread?.z), [data?.spread?.z])
  const hasSpread = Boolean(data?.spread && data.spread.dates.length > 0)

  const { spreadPlotData, spreadPlotLayout } = useMemo(() => {
    if (!focusPair || !data?.spread || data.spread.dates.length === 0) {
      return { spreadPlotData: [], spreadPlotLayout: {} }
    }

    const dates = data.spread.dates
    const zValues = data.spread.z
    const hideWeekends = shouldHideWeekends(dates)

    const xaxis: Record<string, unknown> = {
      type: 'date',
      showgrid: true,
      zeroline: false,
    }
    if (hideWeekends) {
      xaxis.rangebreaks = [{ bounds: ['sat', 'mon'] }]
    }

    const finiteVals = zValues.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    const maxAbs = finiteVals.reduce((acc, v) => Math.max(acc, Math.abs(v)), 2.2)
    const yLimit = Math.max(2.6, Math.ceil((maxAbs + 0.3) * 2) / 2)

    return {
      spreadPlotData: [
        {
          x: dates,
          y: zValues,
          name: 'Spread z-score',
          type: 'scatter',
          mode: 'lines',
          line: { color: tokens.series[0], width: 2 },
          connectgaps: false,
          showlegend: false,
          hovertemplate: 'z = %{y:.2f}σ<extra></extra>',
        },
      ],
      spreadPlotLayout: {
        margin: { l: 48, r: 16, t: 10, b: 32 },
        xaxis,
        yaxis: {
          range: [-yLimit, yLimit],
          title: {
            text: 'z (σ)',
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
            y0: 2,
            y1: 2,
            line: { color: tokens.axis, width: 1.5, dash: 'dash' },
          },
          {
            type: 'line',
            xref: 'paper',
            x0: 0,
            x1: 1,
            y0: -2,
            y1: -2,
            line: { color: tokens.axis, width: 1.5, dash: 'dash' },
          },
        ],
        hovermode: 'x unified',
      },
    }
  }, [focusPair, data, tokens])

  const spreadAlt = useMemo(
    () => (focusPair && data && hasSpread ? buildSpreadAlt(focusPair, data) : null),
    [focusPair, data, hasSpread]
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
      id="pair-cointegration"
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
      awaitingData={awaiting.length > 0}
      updating={isPlaceholderData}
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

          {hasSpread ? (
            <div className="subchart-block">
              <div className="subchart-header">
                <span className="subchart-title">
                  Spread Z-Score (descriptive)
                </span>
                <span className="subchart-meta mono">
                  {latestZ !== null
                    ? `Latest: ${formatSigned(latestZ, 2)}σ · dashed ±2σ`
                    : 'Dashed lines at ±2σ'}
                </span>
              </div>
              <Plot
                data={spreadPlotData}
                layout={spreadPlotLayout}
                className="ml-plot-wrap--spread"
                ariaLabel={
                  focusPair
                    ? `Spread z-score chart for ${focusPair.a} on ${focusPair.b}`
                    : 'Spread z-score chart'
                }
                ariaDescription={spreadAlt?.summary}
                revision={`spread-${focusPair?.a ?? ''}-${focusPair?.b ?? ''}-${data.spread.dates.length}`}
              />
              <ChartDataTable alt={spreadAlt} />
              <p className="descriptive-note">
                In-sample residual; historical statistical measure only, not a trading signal.
              </p>
              <MethodDisclosure>
                <p>
                  Standardized residual from OLS fit on log prices (raw levels for rate series):
                  y<sub>A</sub> − (intercept + hedge × y<sub>B</sub>).
                </p>
              </MethodDisclosure>
            </div>
          ) : null}
        </>
      ) : null}
    </Card>
  )
}
