import { formatRequestedRange } from '../utils/dates.ts'
import React, { useEffect, useMemo, useState } from 'react'
import { useAssetSeries } from '../api/marketApi.ts'
import { useChartTokens } from '../hooks/useTheme.ts'
import { useAwaitingTickers } from '../hooks/useAwaitingTickers.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import {
  computeDrawdownYRange,
  extractPriceSeries,
  getSeriesLineStyle,
  PerformanceViewMode,
  shouldHidePerformanceWeekends,
  toDrawdownPercent,
} from '../utils/performance.ts'
import { buildPerformanceAlt } from '../utils/chartAlt.ts'
import { shouldDefaultLogScale } from '../utils/backtest/pricePositions.ts'
import Card from './Card.tsx'
import ChartDataTable from './ChartDataTable.tsx'
import Plot from './Plot.tsx'

export default function PerformanceCard() {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const dateRange = useResolvedDateRange()
  const tokens = useChartTokens()
  const [mode, setMode] = useState<PerformanceViewMode>('index')
  const [containerWidth, setContainerWidth] = useState(0)
  const [plotWrapEl, setPlotWrapEl] = useState<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!plotWrapEl) return
    const update = () => setContainerWidth(Math.round(plotWrapEl.getBoundingClientRect().width))
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(plotWrapEl)
    return () => observer.disconnect()
  }, [plotWrapEl])

  const { data, isLoading, isFetching, isPlaceholderData, isError, error, refetch } = useAssetSeries(
    selectedTickers,
    dateRange.start,
    dateRange.end
  )
  const awaiting = useAwaitingTickers(selectedTickers, isFetching)

  const { series, excluded, missingTickers: absentTickers } = useMemo(
    () => extractPriceSeries(selectedTickers, data),
    [selectedTickers, data]
  )

  const missingTickers = absentTickers.filter((ticker) => !awaiting.includes(ticker))

  const { plotData, plotLayout } = useMemo(() => {
    if (series.length === 0) {
      return { plotData: [], plotLayout: {} }
    }

    const hideWeekends = shouldHidePerformanceWeekends(series)
    const isDrawdown = mode === 'drawdown'
    // Over decades a normal scale flattens every asset but the one that grew most.
    const isLog = !isDrawdown && series.some((item) => shouldDefaultLogScale(item.index, 10))

    const traces = series.map((item, idx) => {
      const style = getSeriesLineStyle(idx, tokens.series)
      return {
        x: item.dates,
        y: isDrawdown ? toDrawdownPercent(item.drawdown) : item.index,
        name: item.ticker,
        type: 'scatter',
        mode: 'lines',
        line: {
          color: style.color,
          width: 2,
          dash: style.dash,
        },
        connectgaps: false,
        hovertemplate: isDrawdown
          ? `${item.ticker}: %{y:.1f}%<extra></extra>`
          : `${item.ticker}: %{y:.2f}<extra></extra>`,
      }
    })

    const xaxis: Record<string, unknown> = {
      type: 'date',
      showgrid: true,
      zeroline: false,
    }
    if (hideWeekends) {
      xaxis.rangebreaks = [{ bounds: ['sat', 'mon'] }]
    }

    const yaxis: Record<string, unknown> = isDrawdown
      ? {
          range: computeDrawdownYRange(series),
          ticksuffix: '%',
          title: {
            text: 'Drawdown (%)',
            font: { size: 11, color: tokens.textMuted },
          },
          showgrid: true,
          zeroline: true,
          zerolinewidth: 1,
        }
      : {
          title: {
            text: isLog ? 'Base 100 (log scale)' : 'Base 100',
            font: { size: 11, color: tokens.textMuted },
          },
          type: isLog ? 'log' : 'linear',
          showgrid: true,
          zeroline: false,
        }

    const shapes: Record<string, unknown>[] = isDrawdown
      ? []
      : [
          {
            type: 'line',
            xref: 'paper',
            x0: 0,
            x1: 1,
            y0: 100,
            y1: 100,
            line: { color: tokens.axis, width: 1, dash: 'dot' },
          },
        ]

    const itemsPerRow = containerWidth > 0 && containerWidth < 520 ? 2 : 6
    const legendRows = series.length >= 2 ? Math.ceil(series.length / itemsPerRow) : 0
    const topMargin = legendRows > 0 ? 14 + legendRows * 22 : 12

    return {
      plotData: traces,
      plotLayout: {
        margin: { l: 56, r: 16, t: topMargin, b: 36 },
        xaxis,
        yaxis,
        shapes,
        showlegend: series.length >= 2,
        legend: {
          orientation: 'h',
          x: 0,
          y: 1.03,
          yanchor: 'bottom',
          font: { family: tokens.fontMono, size: 11, color: tokens.textPrimary },
        },
        hovermode: 'x unified',
      },
    }
  }, [series, mode, tokens, containerWidth])

  let status: 'ready' | 'loading' | 'empty' | 'error' = 'ready'
  let emptyMessage = 'Add price assets to compare rebased performance and drawdowns.'
  if (selectedTickers.length === 0) {
    status = 'empty'
  } else if (isLoading) {
    status = 'loading'
  } else if (isError) {
    status = 'error'
  } else if (series.length === 0) {
    status = 'empty'
    if (excluded.length > 0 && missingTickers.length === 0) {
      emptyMessage = `Only rates, spreads, indexes or economic levels selected (${excluded.join(', ')}). Rebased performance and drawdown apply to investable assets.`
    } else {
      emptyMessage = 'No price-asset observations available in the selected date range.'
    }
  }

  const subtitle =
    series.length > 0
      ? mode === 'drawdown'
        ? `${series.length} price ${series.length === 1 ? 'asset' : 'assets'} · peak-to-trough decline · ${formatRequestedRange(dateRange.start, dateRange.end)}`
        : `${series.length} price ${series.length === 1 ? 'asset' : 'assets'} rebased to 100 at start · ${formatRequestedRange(dateRange.start, dateRange.end)}`
      : undefined

  const chartAlt = useMemo(
    () =>
      series.length > 0
        ? buildPerformanceAlt(series, mode, dateRange.start, dateRange.end)
        : null,
    [series, mode, dateRange.start, dateRange.end]
  )

  return (
    <Card
      id="overview-performance"
      title={mode === 'drawdown' ? 'Drawdown Comparison' : 'Normalized Performance'}
      subtitle={subtitle}
      actions={
        status === 'ready' ? (
          <div className="segmented" role="group" aria-label="Performance view mode">
            <button
              type="button"
              className="segmented-btn"
              aria-pressed={mode === 'index'}
              onClick={() => setMode('index')}
            >
              Rebased 100
            </button>
            <button
              type="button"
              className="segmented-btn"
              aria-pressed={mode === 'drawdown'}
              onClick={() => setMode('drawdown')}
            >
              Drawdown
            </button>
          </div>
        ) : null
      }
      status={status}
      loadingMessage="Loading normalized asset series…"
      emptyMessage={emptyMessage}
      errorMessage={error instanceof Error ? error.message : 'Failed to load performance series.'}
      onRetry={() => void refetch()}
      awaitingData={awaiting.length > 0}
      updating={isPlaceholderData}
    >
      {missingTickers.length > 0 && !isPlaceholderData && (
        <div className="notice-banner" role="status">
          <span className="notice-banner-tag">No data</span>
          <span>
            No observations in range for <span className="mono">{missingTickers.join(', ')}</span>.
          </span>
        </div>
      )}

      {excluded.length > 0 && (
        <div className="notice-banner" role="status">
          <span className="notice-banner-tag">Excluded</span>
          <span>
            Rates, spreads, indexes and economic levels (
            <span className="mono">{excluded.join(', ')}</span>) cannot be held, so they are
            omitted from base-100 performance and drawdown.
          </span>
        </div>
      )}

      <div ref={setPlotWrapEl}>
        <Plot
          data={plotData}
          layout={plotLayout}
          className="ml-plot-wrap--performance"
          ariaLabel={mode === 'drawdown' ? 'Drawdown comparison chart' : 'Normalized performance chart'}
          ariaDescription={chartAlt?.summary}
          revision={`perf-${mode}-${containerWidth < 520 ? 'sm' : 'lg'}-${series.map((s) => `${s.ticker}:${s.dates.length}`).join(',')}`}
        />
      </div>
      <ChartDataTable alt={chartAlt} />
    </Card>
  )
}
