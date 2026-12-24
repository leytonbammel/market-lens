import React, { useId, useMemo, useState } from 'react'
import type { BacktestSuccessResponse } from '../../api/backtestApi.ts'
import { useChartTokens } from '../../hooks/useTheme.ts'
import { computeDrawdownSeries, formatExitReason } from '../../utils/backtest/results.ts'
import Card from '../Card.tsx'
import Plot from '../Plot.tsx'

export type BacktestChartMode = 'value' | 'drawdown' | 'exposure' | 'weights'

export interface BacktestChartProps {
  result: BacktestSuccessResponse
  strategyName: string
  baseCurrency: string | null
}

const CHART_MODES: ReadonlyArray<{ id: BacktestChartMode; label: string }> = [
  { id: 'value', label: 'Value' },
  { id: 'drawdown', label: 'Drawdown' },
  { id: 'exposure', label: 'Exposure' },
  { id: 'weights', label: 'Weights' },
]

export default function BacktestChart({
  result,
  strategyName,
  baseCurrency,
}: BacktestChartProps) {
  const [mode, setMode] = useState<BacktestChartMode>('value')
  const [logScale, setLogScale] = useState(false)
  const logId = useId()
  const tokens = useChartTokens()

  const equityByDate = useMemo(() => {
    const map = new Map<string, number>()
    for (let i = 0; i < result.dates.length; i += 1) {
      map.set(result.dates[i], result.equity[i])
    }
    return map
  }, [result.dates, result.equity])

  const showTradeMarkers =
    mode === 'value' && result.trades.length > 0 && result.trades.length <= 60

  const traces = useMemo(() => {
    const palette = tokens.series
    const name = strategyName.trim() || 'Strategy'

    if (mode === 'value') {
      const list: Record<string, unknown>[] = [
        {
          type: 'scatter',
          mode: 'lines',
          name,
          x: result.dates,
          y: result.equity,
          line: { color: tokens.accent, width: 2 },
          hovertemplate: `%{x}<br>${name}: %{y:,.2f}<extra></extra>`,
        },
      ]

      result.comparisons.forEach((comp, idx) => {
        list.push({
          type: 'scatter',
          mode: 'lines',
          name: comp.label,
          x: result.dates,
          y: comp.values,
          opacity: 0.72,
          line: {
            color: palette[(idx + 1) % palette.length],
            width: 1.4,
          },
          hovertemplate: `%{x}<br>${comp.label}: %{y:,.2f}<extra></extra>`,
        })
      })

      if (showTradeMarkers) {
        const entryX: string[] = []
        const entryY: number[] = []
        const entryText: string[] = []
        const exitX: string[] = []
        const exitY: number[] = []
        const exitText: string[] = []

        for (const trade of result.trades) {
          const ey = equityByDate.get(trade.entry)
          if (ey !== undefined) {
            entryX.push(trade.entry)
            entryY.push(ey)
            entryText.push(`Enter ${trade.side} ${trade.ticker}`)
          }
          if (trade.exit) {
            const xy = equityByDate.get(trade.exit)
            if (xy !== undefined) {
              exitX.push(trade.exit)
              exitY.push(xy)
              exitText.push(
                `Exit ${trade.side} ${trade.ticker} (${formatExitReason(trade.exit_reason)})`
              )
            }
          }
        }

        if (entryX.length > 0) {
          list.push({
            type: 'scatter',
            mode: 'markers',
            name: 'Entries',
            x: entryX,
            y: entryY,
            text: entryText,
            marker: { symbol: 'triangle-up', size: 8, color: tokens.statusGood },
            hovertemplate: '%{x}<br>%{text}<extra></extra>',
          })
        }
        if (exitX.length > 0) {
          list.push({
            type: 'scatter',
            mode: 'markers',
            name: 'Exits',
            x: exitX,
            y: exitY,
            text: exitText,
            marker: { symbol: 'triangle-down', size: 8, color: tokens.statusCritical },
            hovertemplate: '%{x}<br>%{text}<extra></extra>',
          })
        }
      }

      return list
    }

    if (mode === 'drawdown') {
      const stratDd = computeDrawdownSeries(result.equity).map((v) =>
        v === null ? null : v * 100
      )
      const list: Record<string, unknown>[] = [
        {
          type: 'scatter',
          mode: 'lines',
          name,
          x: result.dates,
          y: stratDd,
          line: { color: tokens.accent, width: 2 },
          fill: 'tozeroy',
          fillcolor:
            tokens.theme === 'dark' ? 'rgba(51, 140, 237, 0.14)' : 'rgba(37, 125, 224, 0.12)',
          hovertemplate: `%{x}<br>${name}: %{y:.1f}%<extra></extra>`,
        },
      ]
      result.comparisons.forEach((comp, idx) => {
        const dd = computeDrawdownSeries(comp.values).map((v) => (v === null ? null : v * 100))
        list.push({
          type: 'scatter',
          mode: 'lines',
          name: comp.label,
          x: result.dates,
          y: dd,
          opacity: 0.72,
          line: {
            color: palette[(idx + 1) % palette.length],
            width: 1.4,
          },
          hovertemplate: `%{x}<br>${comp.label}: %{y:.1f}%<extra></extra>`,
        })
      })
      return list
    }

    if (mode === 'exposure') {
      return [
        {
          type: 'scatter',
          mode: 'lines',
          name: 'Gross exposure',
          x: result.dates,
          y: result.gross.map((v) => v * 100),
          line: { color: tokens.accent, width: 2 },
          fill: 'tozeroy',
          fillcolor:
            tokens.theme === 'dark' ? 'rgba(51, 140, 237, 0.16)' : 'rgba(37, 125, 224, 0.14)',
          hovertemplate: '%{x}<br>Exposure: %{y:.1f}%<extra></extra>',
        },
      ]
    }

    // Stacked area of weights
    const tickers = Object.keys(result.weights)
    return tickers.map((ticker, idx) => ({
      type: 'scatter',
      mode: 'lines',
      stackgroup: 'weights',
      name: ticker,
      x: result.dates,
      y: result.weights[ticker].map((w) => w * 100),
      line: { color: palette[idx % palette.length], width: 1.5 },
      hovertemplate: `%{x}<br>${ticker}: %{y:.1f}%<extra></extra>`,
    }))
  }, [mode, result, strategyName, tokens, showTradeMarkers, equityByDate])

  const layout = useMemo(() => {
    const shapes: Record<string, unknown>[] = []
    const annotations: Record<string, unknown>[] = []

    if (result.split?.date && result.dates.length > 0) {
      const endDate = result.dates[result.dates.length - 1]
      shapes.push({
        type: 'rect',
        xref: 'x',
        yref: 'paper',
        x0: result.split.date,
        x1: endDate,
        y0: 0,
        y1: 1,
        fillcolor: tokens.theme === 'dark' ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.04)',
        line: { width: 0 },
        layer: 'below',
      })
      shapes.push({
        type: 'line',
        xref: 'x',
        yref: 'paper',
        x0: result.split.date,
        x1: result.split.date,
        y0: 0,
        y1: 1,
        line: { color: tokens.axis, width: 1, dash: 'dot' },
      })
      annotations.push({
        xref: 'x',
        yref: 'paper',
        x: result.split.date,
        y: 1,
        xanchor: 'left',
        yanchor: 'top',
        text: ' Out-of-sample',
        showarrow: false,
        font: { size: 11, color: tokens.textMuted },
      })
    }

    const valueUnit = baseCurrency ?? '$'
    const yAxisTitle =
      mode === 'value'
        ? `Value (${valueUnit})`
        : mode === 'drawdown'
          ? 'Fall from peak (%)'
          : mode === 'exposure'
            ? 'Gross exposure (%)'
            : 'Asset weight (%)'

    return {
      margin: { l: 58, r: 18, t: 18, b: 42 },
      hovermode: 'x unified',
      showlegend: traces.length >= 2,
      legend: {
        orientation: 'h',
        yanchor: 'bottom',
        y: 1.02,
        xanchor: 'left',
        x: 0,
      },
      xaxis: {
        showgrid: true,
        zeroline: false,
      },
      yaxis: {
        title: { text: yAxisTitle, font: { size: 11, color: tokens.textMuted } },
        type: mode === 'value' && logScale ? 'log' : 'linear',
        ticksuffix: mode === 'value' ? '' : '%',
        showgrid: true,
        zeroline: mode === 'drawdown' || mode === 'weights',
      },
      shapes,
      annotations,
    }
  }, [mode, logScale, baseCurrency, result.split, result.dates, tokens, traces.length])

  const subtitle =
    mode === 'value'
      ? `Account value over time${showTradeMarkers ? ' with entry/exit markers' : ''}`
      : mode === 'drawdown'
        ? 'Percentage decline from each prior peak'
        : mode === 'exposure'
          ? 'Total invested share of equity each day'
          : 'Share of equity held in each asset over time'

  return (
    <Card
      title="Strategy Performance"
      subtitle={subtitle}
      actions={
        <div className="bt-chart-actions">
          <div className="segmented" role="group" aria-label="Chart view">
            {CHART_MODES.map((item) => (
              <button
                key={item.id}
                type="button"
                className="segmented-btn"
                aria-pressed={mode === item.id}
                onClick={() => setMode(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          {mode === 'value' ? (
            <label htmlFor={logId} className="bt-log-toggle">
              <input
                id={logId}
                type="checkbox"
                checked={logScale}
                onChange={(e) => setLogScale(e.target.checked)}
              />
              <span>Log scale</span>
            </label>
          ) : null}
        </div>
      }
    >
      <Plot
        data={traces}
        layout={layout}
        className="bt-main-plot"
        ariaLabel={`Backtest ${mode} chart from ${result.start} to ${result.end}`}
        revision={`${mode}-${logScale}-${result.start}-${result.end}`}
      />
    </Card>
  )
}
