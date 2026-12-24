import React from 'react'
import type { CompactMetrics, StressResponse } from '../../api/backtestApi.ts'
import { getSignedTone } from '../../utils/assetStats.ts'
import { summarizeStressGroup } from '../../utils/backtest/holdUp.ts'
import {
  describeBacktestProblem,
  formatBacktestNumber,
  formatBacktestPct,
} from '../../utils/backtest/results.ts'

export interface StressPanelProps {
  stress: StressResponse | null
  isLoading: boolean
  error: Error | null
  onRun: () => void
}

const GROUP_TITLES: Record<string, string> = {
  costs: 'Trading costs',
  delay: 'Execution delay',
  schedule: 'Rebalancing day',
  period: 'Sub-periods',
  assets: 'Leave one asset out',
}

function AnnReturnBar({
  value,
  maxAbs,
}: {
  value: number | null
  maxAbs: number
}) {
  const tone = getSignedTone(value)
  const widthPct =
    value !== null && Number.isFinite(value) && maxAbs > 0
      ? Math.min(100, (Math.abs(value) / maxAbs) * 100)
      : 0

  return (
    <div className="bt-inline-bar-cell">
      <span className={`mono tone-${tone}`}>{formatBacktestPct(value, 1, true)}</span>
      <span className="bt-inline-bar-track" aria-hidden="true">
        <span
          className={`bt-inline-bar-fill tone-bg-${tone}`}
          style={{ width: `${widthPct.toFixed(1)}%` }}
        />
      </span>
    </div>
  )
}

function renderMetricsRow(
  key: string,
  label: string,
  row: CompactMetrics,
  maxAbs: number,
  isBase = false
) {
  return (
    <tr key={key} className={isBase ? 'bt-stress-base-row' : undefined}>
      <th scope="row">{label}</th>
      <td className="is-num">
        <AnnReturnBar value={row.ann_return} maxAbs={maxAbs} />
      </td>
      <td className={`is-num mono tone-${getSignedTone(row.sharpe)}`}>
        {formatBacktestNumber(row.sharpe, 2, false)}
      </td>
      <td className="is-num mono tone-negative">
        {formatBacktestPct(row.max_drawdown, 1, false)}
      </td>
      <td className="is-num mono">{row.trades}</td>
    </tr>
  )
}

export default function StressPanel({
  stress,
  isLoading,
  error,
  onRun,
}: StressPanelProps) {
  const problem = stress && stress.reason !== null ? describeBacktestProblem(stress) : null

  return (
    <div className="bt-holdup-panel">
      <div className="bt-holdup-intro">
        <p className="bt-holdup-explain">
          Tests whether the strategy still works under higher trading costs, delayed fills,
          separate time stretches, and removing one asset at a time.
        </p>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={isLoading}
          onClick={onRun}
        >
          {isLoading ? (
            <>
              <span className="spinner" aria-hidden="true" />
              <span>Running…</span>
            </>
          ) : stress && stress.reason === null ? (
            'Re-run check'
          ) : (
            'Run assumptions check'
          )}
        </button>
      </div>

      {error ? (
        <div className="bt-notice bt-notice--critical" role="alert">
          <span>Could not run assumptions check: {error.message}</span>
          <button type="button" className="btn btn-sm" disabled={isLoading} onClick={onRun}>
            Retry
          </button>
        </div>
      ) : null}

      {problem ? (
        <div className="bt-problem-box" role="alert">
          <p className="bt-problem-detail">{problem.detail}</p>
          <p className="bt-problem-next">{problem.nextStep}</p>
        </div>
      ) : null}

      {stress && stress.reason === null ? (
        <div className="bt-stress-groups">
          {stress.groups.map((group) => {
            const allAnn = [stress.base.ann_return, ...group.rows.map((r) => r.ann_return)]
              .filter((v): v is number => v !== null && Number.isFinite(v))
              .map((v) => Math.abs(v))
            const maxAbs = Math.max(0.05, ...allAnn)
            const sentence = summarizeStressGroup(group, stress.base)

            return (
              <div key={group.id} className="bt-stress-group">
                <div className="bt-stress-group-head">
                  <h4 className="bt-stress-group-title">
                    {GROUP_TITLES[group.id] ?? group.id}
                  </h4>
                  <p className="bt-stress-summary">{sentence}</p>
                </div>
                <div className="bt-table-wrap">
                  <table className="bt-table bt-stress-table">
                    <thead>
                      <tr>
                        <th scope="col">Scenario</th>
                        <th scope="col" className="is-num">
                          Yearly return
                        </th>
                        <th scope="col" className="is-num">
                          Sharpe
                        </th>
                        <th scope="col" className="is-num">
                          Worst fall
                        </th>
                        <th scope="col" className="is-num">
                          Trades
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {renderMetricsRow('base', 'Base run', stress.base, maxAbs, true)}
                      {group.rows.map((row) =>
                        renderMetricsRow(row.label, row.label, row, maxAbs, false)
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          })}
        </div>
      ) : !isLoading && !error && !problem ? (
        <p className="bt-empty-note">
          Click <strong>Run assumptions check</strong> above to test costs, delays, periods, and
          single-asset sensitivity.
        </p>
      ) : null}
    </div>
  )
}
