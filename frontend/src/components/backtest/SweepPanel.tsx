import React, { useEffect, useId, useMemo, useState } from 'react'
import type { CheckParam, SweepCell, SweepResponse } from '../../api/backtestApi.ts'
import { useChartTokens } from '../../hooks/useTheme.ts'
import {
  countSweepCombinations,
  describeOverfitShare,
  findBestSweepCell,
  isCellMatchingParams,
  MAX_SWEEP_COMBINATIONS,
  parseSweepValuesInput,
  suggestSweepValues,
  SWEEP_METRICS,
  type SweepMetricKey,
} from '../../utils/backtest/holdUp.ts'
import { escapePlotlyText } from '../../utils/backtest/plotlyText.ts'
import {
  describeBacktestProblem,
  formatBacktestNumber,
  formatBacktestPct,
  HOLDING_LABEL,
} from '../../utils/backtest/results.ts'
import Plot from '../Plot.tsx'

export interface SweepPanelProps {
  params: readonly CheckParam[]
  currentParams: Readonly<Record<string, number>>
  selectedAssetCount: number
  sweep: SweepResponse | null
  isLoading: boolean
  error: Error | null
  canUseParams?: boolean
  useParamsDisabledReason?: string | null
  onRun: (grid: Record<string, number[]>) => void
  onUseParams: (values: Record<string, number>) => void
}

function formatValuesList(values: readonly number[]): string {
  return values.join(', ')
}

export default function SweepPanel({
  params,
  currentParams,
  selectedAssetCount,
  sweep,
  isLoading,
  error,
  canUseParams = true,
  useParamsDisabledReason = null,
  onRun,
  onUseParams,
}: SweepPanelProps) {
  const baseId = useId()
  const tokens = useChartTokens()

  const [paramA, setParamA] = useState<string>(params[0]?.name ?? '')
  const [paramB, setParamB] = useState<string>(params.length >= 2 ? params[1].name : '')
  const [textA, setTextA] = useState<string>('')
  const [textB, setTextB] = useState<string>('')
  const [metric, setMetric] = useState<SweepMetricKey>('sharpe')
  const [selectedCell, setSelectedCell] = useState<SweepCell | null>(null)

  const paramNamesKey = params.map((p) => p.name).join('|')

  useEffect(() => {
    if (params.length === 0) {
      setParamA('')
      setParamB('')
      setTextA('')
      setTextB('')
      return
    }
    const nextA = params.some((p) => p.name === paramA) ? paramA : params[0].name
    const nextB =
      params.length >= 2
        ? paramB && paramB !== nextA && params.some((p) => p.name === paramB)
          ? paramB
          : params.find((p) => p.name !== nextA)?.name ?? ''
        : ''
    setParamA(nextA)
    setParamB(nextB)
    const specA = params.find((p) => p.name === nextA)
    const specB = params.find((p) => p.name === nextB)
    setTextA(
      specA
        ? formatValuesList(suggestSweepValues(specA, nextB ? 8 : 9, selectedAssetCount))
        : ''
    )
    setTextB(
      specB ? formatValuesList(suggestSweepValues(specB, 8, selectedAssetCount)) : ''
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramNamesKey, selectedAssetCount])

  const specA = params.find((p) => p.name === paramA) ?? null
  const specB = params.find((p) => p.name === paramB) ?? null

  const valuesA = useMemo(
    () => (specA ? parseSweepValuesInput(textA, specA.whole) : []),
    [specA, textA]
  )
  const valuesB = useMemo(
    () => (specB ? parseSweepValuesInput(textB, specB.whole) : []),
    [specB, textB]
  )

  const comboCount = useMemo(() => {
    if (!specA) return 0
    return specB ? countSweepCombinations([valuesA, valuesB]) : countSweepCombinations([valuesA])
  }, [specA, specB, valuesA, valuesB])

  const tooMany = comboCount > MAX_SWEEP_COMBINATIONS
  const canRun = !isLoading && Boolean(specA) && valuesA.length >= 1 && (!specB || valuesB.length >= 1) && !tooMany

  const handleSelectA = (name: string) => {
    setParamA(name)
    const nextSpecA = params.find((p) => p.name === name)
    let nextB = paramB
    if (nextB === name) {
      nextB = ''
      setParamB('')
      setTextB('')
    }
    if (nextSpecA) {
      setTextA(
        formatValuesList(suggestSweepValues(nextSpecA, nextB ? 8 : 9, selectedAssetCount))
      )
    }
  }

  const handleSelectB = (name: string) => {
    setParamB(name)
    const nextSpecB = params.find((p) => p.name === name)
    if (nextSpecB) {
      setTextB(formatValuesList(suggestSweepValues(nextSpecB, 8, selectedAssetCount)))
      if (specA && valuesA.length > 10) {
        setTextA(formatValuesList(suggestSweepValues(specA, 8, selectedAssetCount)))
      }
    } else {
      setTextB('')
    }
  }

  const handleRun = () => {
    if (!canRun || !specA) return
    const grid: Record<string, number[]> = { [specA.name]: valuesA }
    if (specB) grid[specB.name] = valuesB
    setSelectedCell(null)
    onRun(grid)
  }

  const metricSpec = SWEEP_METRICS.find((m) => m.key === metric) ?? SWEEP_METRICS[0]
  const problem = sweep && sweep.reason !== null ? describeBacktestProblem(sweep) : null
  const validSweep = sweep && sweep.reason === null ? sweep : null

  const bestCell = useMemo(
    () => (validSweep ? findBestSweepCell(validSweep.cells, metric) : null),
    [validSweep, metric]
  )

  const gridKeys = validSweep ? Object.keys(validSweep.grid) : []
  const is2D = gridKeys.length === 2

  const effectiveSelectedCell = useMemo(() => {
    if (!validSweep) return null
    if (selectedCell && validSweep.cells.includes(selectedCell)) return selectedCell
    return bestCell ?? validSweep.cells.find((c) => c.error === null) ?? null
  }, [validSweep, selectedCell, bestCell])

  // Build Plotly traces & layout for 1D line or 2D heatmap
  const chartModel = useMemo(() => {
    if (!validSweep || gridKeys.length === 0) return null
    const holdVal = validSweep.hold[metric]

    if (!is2D) {
      const pName = gridKeys[0]
      const safePName = escapePlotlyText(pName)
      const xs = validSweep.grid[pName]
      const cellByX = new Map<number, SweepCell>()
      for (const c of validSweep.cells) cellByX.set(c.params[pName], c)

      const ys = xs.map((x) => {
        const val = cellByX.get(x)?.[metric] ?? null
        return val === null ? null : metric === 'sharpe' ? val : val * 100
      })
      const currentCell = validSweep.cells.find((c) => isCellMatchingParams(c, currentParams))
      const traces: Record<string, unknown>[] = [
        {
          type: 'scatter',
          mode: 'lines+markers',
          name: metricSpec.label,
          x: xs,
          y: ys,
          line: { color: tokens.accent, width: 2 },
          marker: { size: 7, color: tokens.accent },
          hovertemplate: `${safePName}=%{x}<br>${metricSpec.label}: %{y:.2f}${metric === 'sharpe' ? '' : '%'}<extra></extra>`,
        },
      ]
      if (currentCell && currentCell[metric] !== null) {
        const cy = metric === 'sharpe' ? currentCell[metric]! : currentCell[metric]! * 100
        traces.push({
          type: 'scatter',
          mode: 'markers',
          name: 'Current setting',
          x: [currentCell.params[pName]],
          y: [cy],
          marker: { size: 12, symbol: 'diamond', color: tokens.statusWarning, line: { width: 1.5, color: tokens.surface } },
        })
      }
      if (bestCell && bestCell[metric] !== null) {
        const by = metric === 'sharpe' ? bestCell[metric]! : bestCell[metric]! * 100
        traces.push({
          type: 'scatter',
          mode: 'markers',
          name: 'Best cell',
          x: [bestCell.params[pName]],
          y: [by],
          marker: { size: 12, symbol: 'star', color: tokens.statusGood, line: { width: 1.5, color: tokens.surface } },
        })
      }
      const shapes: Record<string, unknown>[] = []
      if (holdVal !== null && Number.isFinite(holdVal)) {
        const hy = metric === 'sharpe' ? holdVal : holdVal * 100
        shapes.push({
          type: 'line',
          xref: 'paper',
          yref: 'y',
          x0: 0,
          x1: 1,
          y0: hy,
          y1: hy,
          line: { color: tokens.series[1], width: 1.5, dash: 'dash' },
        })
      }
      return {
        traces,
        layout: {
          margin: { l: 56, r: 16, t: 16, b: 44 },
          showlegend: true,
          legend: { orientation: 'h', yanchor: 'bottom', y: 1.02, xanchor: 'left', x: 0 },
          xaxis: { title: { text: safePName, font: { size: 11, color: tokens.textMuted } }, showgrid: true },
          yaxis: {
            title: { text: metricSpec.label, font: { size: 11, color: tokens.textMuted } },
            ticksuffix: metric === 'sharpe' ? '' : '%',
            showgrid: true,
          },
          shapes,
        },
      }
    }

    // 2D heatmap — explicit category axes so cells are evenly spaced and markers align
    const [pX, pY] = gridKeys
    const safePX = escapePlotlyText(pX)
    const safePY = escapePlotlyText(pY)
    const xs = validSweep.grid[pX]
    const ys = validSweep.grid[pY]
    const xCats = xs.map(String)
    const yCats = ys.map(String)
    const lookup = new Map<string, SweepCell>()
    for (const c of validSweep.cells) {
      lookup.set(`${c.params[pX]}|${c.params[pY]}`, c)
    }

    const z: (number | null)[][] = []
    const text: string[][] = []
    const allNums: number[] = []
    for (const yv of ys) {
      const rowZ: (number | null)[] = []
      const rowT: string[] = []
      for (const xv of xs) {
        const cell = lookup.get(`${xv}|${yv}`)
        const raw = cell && cell.error === null ? cell[metric] : null
        const val = raw === null ? null : metric === 'sharpe' ? raw : raw * 100
        rowZ.push(val)
        rowT.push(cell && cell.error === null ? metricSpec.format(raw) : '–')
        if (val !== null && Number.isFinite(val)) allNums.push(val)
      }
      z.push(rowZ)
      text.push(rowT)
    }

    const mid =
      holdVal !== null && Number.isFinite(holdVal)
        ? metric === 'sharpe'
          ? holdVal
          : holdVal * 100
        : allNums.length > 0
          ? allNums.reduce((a, b) => a + b, 0) / allNums.length
          : 0
    const maxDist = Math.max(0.01, ...allNums.map((v) => Math.abs(v - mid)))

    const showCellText = xs.length <= 10 && ys.length <= 10
    const neutral = tokens.theme === 'dark' ? '#383838' : '#efefef'
    const traces: Record<string, unknown>[] = [
      {
        type: 'heatmap',
        x: xCats,
        y: yCats,
        z,
        text,
        ...(showCellText ? { texttemplate: '%{text}', textfont: { size: 10 } } : {}),
        zmin: mid - maxDist,
        zmax: mid + maxDist,
        zmid: mid,
        colorscale: [
          [0, '#eb6263'],
          [0.5, neutral],
          [1, '#338ced'],
        ],
        hovertemplate: `${safePX}=%{x}, ${safePY}=%{y}<br>${metricSpec.label}: %{text}<extra></extra>`,
        colorbar: {
          title: { text: metricSpec.label, side: 'right' },
          thickness: 12,
        },
      },
    ]

    // Plotly reads an annotation's place on a category axis as a slot number, not a label.
    const slot = (cell: SweepCell) => ({
      x: xs.indexOf(cell.params[pX]),
      y: ys.indexOf(cell.params[pY]),
    })
    const annotations: Record<string, unknown>[] = []
    const currentCell = validSweep.cells.find((c) => isCellMatchingParams(c, currentParams))
    if (currentCell) {
      annotations.push({
        ...slot(currentCell),
        xref: 'x',
        yref: 'y',
        text: '●',
        showarrow: false,
        yanchor: 'bottom',
        xshift: -6,
        yshift: 4,
        font: { size: 11, color: tokens.statusWarning },
      })
    }
    if (bestCell) {
      annotations.push({
        ...slot(bestCell),
        xref: 'x',
        yref: 'y',
        text: '★',
        showarrow: false,
        yanchor: 'bottom',
        xshift: 6,
        yshift: 4,
        font: { size: 11, color: tokens.statusGood },
      })
    }

    return {
      traces,
      layout: {
        margin: { l: 64, r: 54, t: 18, b: 48 },
        xaxis: {
          title: { text: safePX, font: { size: 11, color: tokens.textMuted } },
          type: 'category',
          categoryorder: 'array',
          categoryarray: xCats,
        },
        yaxis: {
          title: { text: safePY, font: { size: 11, color: tokens.textMuted } },
          type: 'category',
          categoryorder: 'array',
          categoryarray: yCats,
        },
        annotations,
      },
    }
  }, [validSweep, gridKeys, is2D, metric, metricSpec, currentParams, bestCell, tokens])

  const handlePlotClick = (event: unknown) => {
    if (!validSweep || gridKeys.length === 0) return
    const pt = (event as { points?: Array<{ x?: unknown; y?: unknown }> })?.points?.[0]
    if (!pt) return
    if (!is2D) {
      const pName = gridKeys[0]
      const xVal = Number(pt.x)
      const match = validSweep.cells.find(
        (c) => c.error === null && Math.abs(c.params[pName] - xVal) < 1e-6
      )
      if (match) setSelectedCell(match)
    } else {
      const [pX, pY] = gridKeys
      const xVal = Number(pt.x)
      const yVal = Number(pt.y)
      const match = validSweep.cells.find(
        (c) =>
          c.error === null &&
          Math.abs(c.params[pX] - xVal) < 1e-6 &&
          Math.abs(c.params[pY] - yVal) < 1e-6
      )
      if (match) setSelectedCell(match)
    }
  }

  return (
    <div className="bt-holdup-panel">
      <div className="bt-holdup-intro">
        <p className="bt-holdup-explain">
          Tests nearby parameter settings over the same dates to see whether results depend on one
          lucky number or hold across a wider plateau.
        </p>
      </div>

      {params.length === 0 ? (
        <p className="bt-empty-note">
          This strategy has no numeric <code className="mono">param()</code> inputs to sweep.
        </p>
      ) : (
        <>
          <div className="bt-sweep-form">
            <div className="bt-sweep-axis">
              <div className="bt-field">
                <label htmlFor={`${baseId}-pa`} className="bt-label">
                  Parameter 1
                </label>
                <select
                  id={`${baseId}-pa`}
                  className="bt-select"
                  value={paramA}
                  onChange={(e) => handleSelectA(e.target.value)}
                >
                  {params.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="bt-field">
                <label htmlFor={`${baseId}-va`} className="bt-label">
                  Values ({valuesA.length})
                </label>
                <input
                  id={`${baseId}-va`}
                  type="text"
                  className="bt-input mono"
                  value={textA}
                  onChange={(e) => setTextA(e.target.value)}
                />
              </div>
            </div>

            {params.length >= 2 ? (
              <div className="bt-sweep-axis">
                <div className="bt-field">
                  <label htmlFor={`${baseId}-pb`} className="bt-label">
                    Parameter 2 (optional)
                  </label>
                  <select
                    id={`${baseId}-pb`}
                    className="bt-select"
                    value={paramB}
                    onChange={(e) => handleSelectB(e.target.value)}
                  >
                    <option value="">None (1D line)</option>
                    {params
                      .filter((p) => p.name !== paramA)
                      .map((p) => (
                        <option key={p.name} value={p.name}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </div>
                {paramB ? (
                  <div className="bt-field">
                    <label htmlFor={`${baseId}-vb`} className="bt-label">
                      Values ({valuesB.length})
                    </label>
                    <input
                      id={`${baseId}-vb`}
                      type="text"
                      className="bt-input mono"
                      value={textB}
                      onChange={(e) => setTextB(e.target.value)}
                    />
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="bt-sweep-run-row">
              <span className={`bt-sweep-count mono${tooMany ? ' tone-negative' : ''}`}>
                {comboCount} / {MAX_SWEEP_COMBINATIONS} combinations
              </span>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!canRun}
                onClick={handleRun}
              >
                {isLoading ? (
                  <>
                    <span className="spinner" aria-hidden="true" />
                    <span>Sweeping…</span>
                  </>
                ) : (
                  'Run parameter sweep'
                )}
              </button>
            </div>
          </div>

          {error ? (
            <div className="bt-notice bt-notice--critical" role="alert">
              <span>Sweep failed: {error.message}</span>
            </div>
          ) : null}

          {problem ? (
            <div className="bt-problem-box" role="alert">
              <p className="bt-problem-detail">{problem.detail}</p>
              <p className="bt-problem-next">{problem.nextStep}</p>
            </div>
          ) : null}

          {validSweep && chartModel ? (
            <div className="bt-sweep-results">
              <div className="bt-sweep-toolbar">
                <div className="segmented" role="group" aria-label="Sweep metric">
                  {SWEEP_METRICS.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      className="segmented-btn"
                      aria-pressed={metric === item.key}
                      onClick={() => setMetric(item.key)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <span className="bt-sweep-legend-note mono">
                  {HOLDING_LABEL} ({metricSpec.label}): {metricSpec.format(validSweep.hold[metric])} · ● Current · ★ Best
                </span>
              </div>

              <Plot
                data={chartModel.traces}
                layout={chartModel.layout}
                className="bt-sub-plot"
                ariaLabel={`Parameter sweep ${is2D ? 'heatmap' : 'line chart'} for ${metricSpec.label}`}
                onClick={handlePlotClick}
                revision={`sweep-${metric}-${validSweep.cells.length}`}
              />

              {/* Keyboard-accessible cell selector & inspector */}
              {effectiveSelectedCell ? (
                <div className="bt-sweep-inspector">
                  <div className="bt-sweep-inspector-info">
                    <span className="bt-label">Selected cell</span>
                    <span className="mono">
                      {Object.entries(effectiveSelectedCell.params)
                        .map(([k, v]) => `${k} = ${v}`)
                        .join(' · ')}
                    </span>
                    <span className="bt-sweep-inspector-metrics mono">
                      Sharpe {formatBacktestNumber(effectiveSelectedCell.sharpe, 2, false)} · Yearly{' '}
                      {formatBacktestPct(effectiveSelectedCell.ann_return, 1, true)} · Worst fall{' '}
                      {formatBacktestPct(effectiveSelectedCell.max_drawdown, 1, false)} ·{' '}
                      {effectiveSelectedCell.trades} trades
                    </span>
                  </div>
                  <div className="bt-sweep-inspector-actions">
                    <select
                      aria-label="Choose tested cell"
                      className="bt-select bt-select--compact mono"
                      value={validSweep.cells.indexOf(effectiveSelectedCell)}
                      onChange={(e) => {
                        const cell = validSweep.cells[Number(e.target.value)]
                        if (cell && cell.error === null) setSelectedCell(cell)
                      }}
                    >
                      {validSweep.cells.map((cell, idx) =>
                        cell.error === null ? (
                          <option key={idx} value={idx}>
                            {Object.entries(cell.params)
                              .map(([k, v]) => `${k}=${v}`)
                              .join(', ')}{' '}
                            ({metricSpec.format(cell[metric])})
                          </option>
                        ) : null
                      )}
                    </select>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={!canUseParams}
                      title={useParamsDisabledReason ?? undefined}
                      onClick={() => onUseParams(effectiveSelectedCell.params)}
                    >
                      Use these values
                    </button>
                  </div>
                  {!canUseParams && useParamsDisabledReason ? (
                    <p className="bt-disabled-reason" role="status">
                      {useParamsDisabledReason}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="bt-sweep-diagnostics">
                <div className="bt-sweep-diag-item">
                  <span className="bt-label">
                    Best Sharpe expected by luck from {validSweep.cells.filter((c) => c.error === null).length} tries
                  </span>
                  <span className="mono bt-sweep-diag-val">
                    {formatBacktestNumber(validSweep.luck_sharpe, 2, false)}
                  </span>
                </div>
                <div className="bt-sweep-diag-item">
                  <span className="bt-label">
                    How often the best setting of one half did worse than the median in the other half
                  </span>
                  <span className="mono bt-sweep-diag-val">
                    {formatBacktestPct(validSweep.overfit_share, 0, false)}
                    <span className="bt-muted-inline"> (50% is what picking at random gives)</span>
                  </span>
                  <p className="bt-sweep-diag-note">
                    {describeOverfitShare(validSweep.overfit_share)}
                  </p>
                </div>
                <p className="bt-sweep-caution">
                  Caution: picking the best cell makes the past look better than the future.
                  Neighbouring cells with similar results are a better sign than one bright cell.
                </p>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
