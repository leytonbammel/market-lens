import React, { useMemo } from 'react'
import type { SweepResponse } from '../../api/backtestApi.ts'
import { useChartTokens } from '../../hooks/useTheme.ts'
import { getSignedTone } from '../../utils/assetStats.ts'
import {
  formatBacktestNumber,
  formatBacktestPct,
  HOLDING_EXPLANATION,
  HOLDING_LABEL,
} from '../../utils/backtest/results.ts'
import Plot from '../Plot.tsx'

export interface WalkForwardPanelProps {
  sweep: SweepResponse | null
  onGoToSweep: () => void
}

function formatParamCombo(params: Readonly<Record<string, number>>): string {
  return Object.entries(params)
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ')
}

export default function WalkForwardPanel({ sweep, onGoToSweep }: WalkForwardPanelProps) {
  const tokens = useChartTokens()
  const wf = sweep && sweep.reason === null ? sweep.walk_forward : null

  const traces = useMemo(() => {
    if (!wf) return []
    return [
      {
        type: 'scatter',
        mode: 'lines',
        name: 'Walk-forward',
        x: wf.dates,
        y: wf.values,
        line: { color: tokens.accent, width: 2 },
        hovertemplate: '%{x}<br>Walk-forward: %{y:.1f}<extra></extra>',
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: HOLDING_LABEL,
        x: wf.dates,
        y: wf.hold_values,
        opacity: 0.78,
        line: { color: tokens.series[1], width: 1.5 },
        hovertemplate: `%{x}<br>${HOLDING_LABEL}: %{y:.1f}<extra></extra>`,
      },
    ]
  }, [wf, tokens])

  const layout = useMemo(
    () => ({
      margin: { l: 54, r: 16, t: 16, b: 38 },
      hovermode: 'x unified',
      showlegend: true,
      legend: { orientation: 'h', yanchor: 'bottom', y: 1.02, xanchor: 'left', x: 0 },
      xaxis: { showgrid: true, zeroline: false },
      yaxis: {
        title: { text: 'Index (start = 100)', font: { size: 11, color: tokens.textMuted } },
        showgrid: true,
        zeroline: false,
      },
    }),
    [tokens]
  )

  return (
    <div className="bt-holdup-panel">
      <div className="bt-holdup-intro">
        <p className="bt-holdup-explain">
          Settings picked only on earlier data, then tested on the next stretch, chained together.{' '}
          <span className="bt-muted-inline">({HOLDING_LABEL}: {HOLDING_EXPLANATION}.)</span>
        </p>
        {!sweep || sweep.reason !== null ? (
          <button type="button" className="btn btn-sm" onClick={onGoToSweep}>
            Go to Parameters
          </button>
        ) : null}
      </div>

      {!sweep || sweep.reason !== null ? (
        <p className="bt-empty-note">
          Run a parameter sweep in the <strong>Parameters</strong> tab first to generate the
          walk-forward test.
        </p>
      ) : !wf ? (
        <div className="bt-notice bt-notice--info" role="status">
          <span>
            Walk-forward needs a longer date range (enough trading days for 5 out-of-sample
            folds) and at least 2 valid parameter combinations.
          </span>
        </div>
      ) : (
        <>
          <div className="bt-mini-stats-row">
            <div className="bt-mini-stat">
              <span className="bt-mini-stat-label">Walk-forward yearly return</span>
              <span className={`bt-mini-stat-val mono tone-${getSignedTone(wf.metrics.ann_return)}`}>
                {formatBacktestPct(wf.metrics.ann_return, 1, true)}
              </span>
              <span className="bt-mini-stat-sub mono">
                {HOLDING_LABEL}: {formatBacktestPct(wf.hold_metrics.ann_return, 1, true)}
              </span>
            </div>
            <div className="bt-mini-stat">
              <span className="bt-mini-stat-label">Walk-forward Sharpe</span>
              <span className={`bt-mini-stat-val mono tone-${getSignedTone(wf.metrics.sharpe)}`}>
                {formatBacktestNumber(wf.metrics.sharpe, 2, false)}
              </span>
              <span className="bt-mini-stat-sub mono">
                {HOLDING_LABEL}: {formatBacktestNumber(wf.hold_metrics.sharpe, 2, false)}
              </span>
            </div>
            <div className="bt-mini-stat">
              <span className="bt-mini-stat-label">Walk-forward worst fall</span>
              <span className="bt-mini-stat-val mono tone-negative">
                {formatBacktestPct(wf.metrics.max_drawdown, 1, false)}
              </span>
              <span className="bt-mini-stat-sub mono">
                {HOLDING_LABEL}: {formatBacktestPct(wf.hold_metrics.max_drawdown, 1, false)}
              </span>
            </div>
          </div>

          <Plot
            data={traces}
            layout={layout}
            className="bt-sub-plot"
            ariaLabel="Walk-forward chained performance vs Holding"
            revision={`wf-${wf.dates.length}`}
          />

          <div className="bt-table-wrap">
            <table className="bt-table">
              <thead>
                <tr>
                  <th scope="col">Fold stretch</th>
                  <th scope="col">Chosen settings</th>
                  <th scope="col" className="is-num">
                    Strategy return
                  </th>
                  <th scope="col" className="is-num">
                    Sharpe
                  </th>
                  <th scope="col" className="is-num">
                    {HOLDING_LABEL} return
                  </th>
                </tr>
              </thead>
              <tbody>
                {wf.folds.map((fold, idx) => (
                  <tr key={`${fold.start}-${idx}`}>
                    <td className="mono">
                      {fold.start} to {fold.end}
                    </td>
                    <td className="mono">{formatParamCombo(fold.params)}</td>
                    <td className={`is-num mono tone-${getSignedTone(fold.total_return)}`}>
                      {formatBacktestPct(fold.total_return, 1, true)}
                    </td>
                    <td className={`is-num mono tone-${getSignedTone(fold.sharpe)}`}>
                      {formatBacktestNumber(fold.sharpe, 2, false)}
                    </td>
                    <td className={`is-num mono tone-${getSignedTone(fold.hold_return)}`}>
                      {formatBacktestPct(fold.hold_return, 1, true)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
