import { shouldDefaultLogScale } from '../../utils/backtest/pricePositions.ts'
import React, { useId, useMemo, useState } from 'react'
import type { BacktestSuccessResponse } from '../../api/backtestApi.ts'
import { useChartTokens } from '../../hooks/useTheme.ts'
import { escapePlotlyText } from '../../utils/backtest/plotlyText.ts'
import {
  computeDrawdownSeries,
  formatExitReason,
  getComparisonLabel,
  HOLDING_LABEL,
} from '../../utils/backtest/results.ts'
import Card from '../Card.tsx'
import Plot from '../Plot.tsx'

export type BacktestChartMode = 'value' | 'account' | 'drawdown' | 'exposure' | 'weights'

export interface BacktestChartProps {
  result: BacktestSuccessResponse
  strategyName: string
  baseCurrency: string | null
}

const BASE_CHART_MODES: ReadonlyArray<{ id: BacktestChartMode; label: string }> = [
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
  const [logChoice, setLogChoice] = useState<boolean | null>(null)
  // Over decades a normal scale flattens everything but the last years.
  const logByDefault = useMemo(
    () =>
      [result.equity, ...result.comparisons.map((c) => c.values)].some((v) =>
        shouldDefaultLogScale(v, 10)
      ) && result.equity.every((v) => v === null || v > 0),
    [result.equity, result.comparisons]
  )
  const logScale = logChoice ?? logByDefault
  const logId = useId()
  const tokens = useChartTokens()

  const equityByDate = useMemo(() => {
    const map = new Map<string, number>()
    for (let i = 0; i < result.dates.length; i += 1) {
      map.set(result.dates[i], result.equity[i])
    }
    return map
  }, [result.dates, result.equity])

  const hasAccount = Boolean(result.account)
  const effectiveMode: BacktestChartMode = mode === 'account' && !hasAccount ? 'value' : mode

  const chartModes = useMemo(() => {
    if (!hasAccount) return BASE_CHART_MODES
    return [
      BASE_CHART_MODES[0],
      { id: 'account' as const, label: 'Account' },
      ...BASE_CHART_MODES.slice(1),
    ]
  }, [hasAccount])

  const showTradeMarkers =
    effectiveMode === 'value' && result.trades.length > 0 && result.trades.length <= 60

  const traces = useMemo(() => {
    const palette = tokens.series
    const name = escapePlotlyText(strategyName.trim() || 'Strategy')

    if (effectiveMode === 'account' && result.account) {
      return [
        {
          type: 'scatter',
          mode: 'lines',
          name,
          x: result.dates,
          y: result.account.values,
          line: { color: tokens.accent, width: 2 },
          hovertemplate: `%{x}<br>${name}: %{y:,.2f}<extra></extra>`,
        },
        {
          type: 'scatter',
          mode: 'lines',
          name: HOLDING_LABEL,
          x: result.dates,
          y: result.account.hold_values,
          opacity: 0.78,
          line: { color: palette[1], width: 1.5 },
          hovertemplate: `%{x}<br>${HOLDING_LABEL}: %{y:,.2f}<extra></extra>`,
        },
        {
          type: 'scatter',
          mode: 'lines',
          name: 'Paid in',
          x: result.dates,
          y: result.account.paid_in,
          line: { color: tokens.textMuted, width: 1.5, dash: 'dash' },
          hovertemplate: '%{x}<br>Paid in: %{y:,.2f}<extra></extra>',
        },
      ]
    }

    if (effectiveMode === 'value') {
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

      let otherIdx = 2
      result.comparisons.forEach((comp) => {
        const compLabel = escapePlotlyText(getComparisonLabel(comp))
        const color =
          comp.id === 'hold' ? palette[1] : palette[otherIdx++ % palette.length]
        list.push({
          type: 'scatter',
          mode: 'lines',
          name: compLabel,
          x: result.dates,
          y: comp.values,
          opacity: 0.78,
          line: {
            color,
            width: 1.5,
          },
          hovertemplate: `%{x}<br>${compLabel}: %{y:,.2f}<extra></extra>`,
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
          const safeTicker = escapePlotlyText(trade.ticker)
          const ey = equityByDate.get(trade.entry)
          if (ey !== undefined) {
            entryX.push(trade.entry)
            entryY.push(ey)
            entryText.push(`Enter ${trade.side} ${safeTicker}`)
          }
          if (trade.exit) {
            const xy = equityByDate.get(trade.exit)
            if (xy !== undefined) {
              exitX.push(trade.exit)
              exitY.push(xy)
              exitText.push(
                `Exit ${trade.side} ${safeTicker} (${escapePlotlyText(formatExitReason(trade.exit_reason))})`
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

    if (effectiveMode === 'drawdown') {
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
      let otherIdx = 2
      result.comparisons.forEach((comp) => {
        const compLabel = escapePlotlyText(getComparisonLabel(comp))
        const color =
          comp.id === 'hold' ? palette[1] : palette[otherIdx++ % palette.length]
        const dd = computeDrawdownSeries(comp.values).map((v) => (v === null ? null : v * 100))
        list.push({
          type: 'scatter',
          mode: 'lines',
          name: compLabel,
          x: result.dates,
          y: dd,
          opacity: 0.78,
          line: {
            color,
            width: 1.5,
          },
          hovertemplate: `%{x}<br>${compLabel}: %{y:.1f}%<extra></extra>`,
        })
      })
      return list
    }

    if (effectiveMode === 'exposure') {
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
    return tickers.map((ticker, idx) => {
      const safeTicker = escapePlotlyText(ticker)
      return {
        type: 'scatter',
        mode: 'lines',
        stackgroup: 'weights',
        name: safeTicker,
        x: result.dates,
        y: result.weights[ticker].map((w) => w * 100),
        line: { color: palette[idx % palette.length], width: 1.5 },
        hovertemplate: `%{x}<br>${safeTicker}: %{y:.1f}%<extra></extra>`,
      }
    })
  }, [effectiveMode, result, strategyName, tokens, showTradeMarkers, equityByDate])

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

    const valueUnit = escapePlotlyText(baseCurrency ?? '$')
    const yAxisTitle =
      effectiveMode === 'value' || effectiveMode === 'account'
        ? `Value (${valueUnit})`
        : effectiveMode === 'drawdown'
          ? 'Fall from peak (%)'
          : effectiveMode === 'exposure'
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
        type: (effectiveMode === 'value' || effectiveMode === 'account') && logScale ? 'log' : 'linear',
        ticksuffix: effectiveMode === 'value' || effectiveMode === 'account' ? '' : '%',
        showgrid: true,
        zeroline: effectiveMode === 'drawdown' || effectiveMode === 'weights',
      },
      shapes,
      annotations,
    }
  }, [effectiveMode, logScale, baseCurrency, result.split, result.dates, tokens, traces.length])

  const subtitle =
    effectiveMode === 'account'
      ? 'Account balance with monthly deposits, compared to Holding and total paid in'
      : effectiveMode === 'value'
        ? `Time-weighted value over time${showTradeMarkers ? ' with entry/exit markers' : ''}`
        : effectiveMode === 'drawdown'
          ? 'Percentage decline from each prior peak'
          : effectiveMode === 'exposure'
            ? 'Total invested share of equity each day'
            : 'Share of equity held in each asset over time'

  return (
    <div id="bt-sec-chart">
    <Card
      title="Strategy Performance"
      subtitle={subtitle}
      actions={
        <div className="bt-chart-actions">
          <div className="segmented" role="group" aria-label="Chart view">
            {chartModes.map((item) => (
              <button
                key={item.id}
                type="button"
                className="segmented-btn"
                aria-pressed={effectiveMode === item.id}
                onClick={() => setMode(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          {effectiveMode === 'value' || effectiveMode === 'account' ? (
            <label htmlFor={logId} className="bt-log-toggle">
              <input
                id={logId}
                type="checkbox"
                checked={logScale}
                onChange={(e) => setLogChoice(e.target.checked)}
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
        ariaLabel={`Backtest ${effectiveMode} chart from ${result.start} to ${result.end}`}
        revision={`${effectiveMode}-${logScale}-${result.start}-${result.end}`}
      />
    </Card>
    </div>
  )
}
