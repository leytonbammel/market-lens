import React, { useMemo } from 'react'
import type { BacktestSuccessResponse } from '../../api/backtestApi.ts'
import { useChartTokens } from '../../hooks/useTheme.ts'
import { getSignedTone } from '../../utils/assetStats.ts'
import {
  buildConditionsSummary,
  CONDITIONS_METHOD_LINE,
} from '../../utils/backtest/holdUp.ts'
import { escapePlotlyText } from '../../utils/backtest/plotlyText.ts'
import {
  formatBacktestPct,
  HOLDING_EXPLANATION,
  HOLDING_LABEL,
} from '../../utils/backtest/results.ts'
import Plot from '../Plot.tsx'

export interface FallsAndRollingPanelProps {
  result: BacktestSuccessResponse
  strategyName: string
}

export default function FallsAndRollingPanel({
  result,
  strategyName,
}: FallsAndRollingPanelProps) {
  const tokens = useChartTokens()
  const falls = result.falls ?? []
  const rolling = result.rolling_year ?? null
  const conditionPairs = useMemo(
    () => buildConditionsSummary(result.conditions),
    [result.conditions]
  )
  const name = strategyName.trim() || 'Strategy'
  const safeName = escapePlotlyText(name)

  const rollingTraces = useMemo(() => {
    if (!rolling) return []
    return [
      {
        type: 'scatter',
        mode: 'lines',
        name: safeName,
        x: rolling.dates,
        y: rolling.strategy.map((v) => (v === null ? null : v * 100)),
        line: { color: tokens.accent, width: 2 },
        hovertemplate: `%{x}<br>${safeName}: %{y:+.1f}%<extra></extra>`,
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: HOLDING_LABEL,
        x: rolling.dates,
        y: rolling.hold.map((v) => (v === null ? null : v * 100)),
        opacity: 0.78,
        line: { color: tokens.series[1], width: 1.5 },
        hovertemplate: `%{x}<br>${HOLDING_LABEL}: %{y:+.1f}%<extra></extra>`,
      },
    ]
  }, [rolling, safeName, tokens])

  const rollingLayout = useMemo(
    () => ({
      margin: { l: 54, r: 16, t: 16, b: 38 },
      hovermode: 'x unified',
      showlegend: true,
      legend: { orientation: 'h', yanchor: 'bottom', y: 1.02, xanchor: 'left', x: 0 },
      xaxis: { showgrid: true, zeroline: false },
      yaxis: {
        title: { text: '1-year return (%)', font: { size: 11, color: tokens.textMuted } },
        ticksuffix: '%',
        showgrid: true,
        zeroline: true,
      },
    }),
    [tokens]
  )

  return (
    <div className="bt-holdup-panel">
      <div className="bt-holdup-section-block">
        <h4 className="bt-stress-group-title">When it worked</h4>
        <p className="bt-holdup-explain">{CONDITIONS_METHOD_LINE}</p>

        {!conditionPairs ? (
          <p className="bt-empty-note">
            Not enough trading history to split results by market conditions (needs over 200 days
            of history and at least 60 days in a group).
          </p>
        ) : (
          <div className="bt-conditions-pairs">
            {conditionPairs.map((pair) => (
              <div key={pair.id} className="bt-conditions-pair">
                <p className="bt-luck-note">{pair.sentence}</p>
                <div className="bt-table-wrap">
                  <table className="bt-table">
                    <thead>
                      <tr>
                        <th scope="col">{pair.title}</th>
                        <th scope="col" className="is-num">
                          Days
                        </th>
                        <th scope="col" className="is-num">
                          Share
                        </th>
                        <th scope="col" className="is-num">
                          Strategy / yr
                        </th>
                        <th scope="col" className="is-num">
                          {HOLDING_LABEL} / yr
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {pair.rows.map((row) => (
                        <tr key={row.id}>
                          <td>{row.label}</td>
                          <td className="is-num mono">
                            {row.days}
                            {row.isShortSample ? (
                              <span
                                className="bt-short-sample"
                                title="Under two years of trading days"
                              >
                                {' '}
                                (short sample)
                              </span>
                            ) : null}
                          </td>
                          <td className="is-num mono">
                            {formatBacktestPct(row.share, 0, false)}
                          </td>
                          <td
                            className={`is-num mono tone-${getSignedTone(row.strategy)}`}
                            title={
                              row.strategy === null ? 'Fewer than 60 trading days' : undefined
                            }
                          >
                            {formatBacktestPct(row.strategy, 1, true)}
                          </td>
                          <td
                            className={`is-num mono tone-${getSignedTone(row.hold)}`}
                            title={row.hold === null ? 'Fewer than 60 trading days' : undefined}
                          >
                            {formatBacktestPct(row.hold, 1, true)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="bt-holdup-section-block">
        <h4 className="bt-stress-group-title">When markets fell</h4>
        <p className="bt-holdup-explain">
          Up to 5 deepest declines of {HOLDING_LABEL} ({HOLDING_EXPLANATION.toLowerCase()}), and
          what the strategy did from top to bottom.
        </p>

        {falls.length === 0 ? (
          <p className="bt-empty-note">
            No falls of 5% or more occurred in {HOLDING_LABEL} during this period.
          </p>
        ) : (
          <div className="bt-table-wrap">
            <table className="bt-table">
              <thead>
                <tr>
                  <th scope="col">Peak to trough</th>
                  <th scope="col">Recovered</th>
                  <th scope="col" className="is-num">
                    {HOLDING_LABEL}
                  </th>
                  <th scope="col" className="is-num">
                    Strategy (peak to trough)
                  </th>
                  <th scope="col" className="is-num">
                    Strategy worst
                  </th>
                </tr>
              </thead>
              <tbody>
                {falls.map((f, idx) => (
                  <tr key={`${f.start}-${f.low}-${idx}`}>
                    <td className="mono">
                      {f.start} → {f.low}
                    </td>
                    <td className="mono">{f.end ?? 'Not yet'}</td>
                    <td className="is-num mono tone-negative">
                      {formatBacktestPct(f.hold, 1, false)}
                    </td>
                    <td className={`is-num mono tone-${getSignedTone(f.strategy)}`}>
                      {formatBacktestPct(f.strategy, 1, true)}
                    </td>
                    <td className="is-num mono tone-negative">
                      {formatBacktestPct(f.strategy_worst, 1, false)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bt-holdup-section-block">
        <h4 className="bt-stress-group-title">Rolling one-year returns</h4>
        <p className="bt-holdup-explain">
          Return over every trailing 12-month stretch, comparing {name} against {HOLDING_LABEL}.
        </p>

        {!rolling ? (
          <p className="bt-empty-note">
            Rolling one-year returns need more than about a year of test history.
          </p>
        ) : (
          <>
            <p className="bt-luck-note">
              Had you started on any day and held for a year, it was ahead of {HOLDING_LABEL}{' '}
              <strong className="mono">{formatBacktestPct(rolling.ahead_share, 0, false)}</strong>{' '}
              of the time.
            </p>

            <div className="bt-mini-stats-row">
              <div className="bt-mini-stat">
                <span className="bt-mini-stat-label">Worst 1-year</span>
                <span
                  className={`bt-mini-stat-val mono tone-${getSignedTone(rolling.summary.strategy.worst)}`}
                >
                  {formatBacktestPct(rolling.summary.strategy.worst, 1, true)}
                </span>
                <span className="bt-mini-stat-sub mono">
                  {HOLDING_LABEL}: {formatBacktestPct(rolling.summary.hold.worst, 1, true)}
                </span>
              </div>
              <div className="bt-mini-stat">
                <span className="bt-mini-stat-label">Median 1-year</span>
                <span
                  className={`bt-mini-stat-val mono tone-${getSignedTone(rolling.summary.strategy.median)}`}
                >
                  {formatBacktestPct(rolling.summary.strategy.median, 1, true)}
                </span>
                <span className="bt-mini-stat-sub mono">
                  {HOLDING_LABEL}: {formatBacktestPct(rolling.summary.hold.median, 1, true)}
                </span>
              </div>
              <div className="bt-mini-stat">
                <span className="bt-mini-stat-label">Best 1-year</span>
                <span
                  className={`bt-mini-stat-val mono tone-${getSignedTone(rolling.summary.strategy.best)}`}
                >
                  {formatBacktestPct(rolling.summary.strategy.best, 1, true)}
                </span>
                <span className="bt-mini-stat-sub mono">
                  {HOLDING_LABEL}: {formatBacktestPct(rolling.summary.hold.best, 1, true)}
                </span>
              </div>
            </div>

            <Plot
              data={rollingTraces}
              layout={rollingLayout}
              className="bt-sub-plot"
              ariaLabel="Rolling one-year returns: strategy vs Holding"
              revision={`rolling-${rolling.dates.length}`}
            />
          </>
        )}
      </div>
    </div>
  )
}
