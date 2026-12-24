import React, { useEffect, useMemo, useState } from 'react'
import { useChartTokens } from '../../hooks/useTheme.ts'
import type { BacktestRunHistoryItem } from '../../store/useBacktestRunStore.ts'
import { getSignedTone } from '../../utils/assetStats.ts'
import { rebaseRunsToCommonDate } from '../../utils/backtest/compare.ts'
import { mixRuns } from '../../utils/backtest/mix.ts'
import { escapePlotlyText } from '../../utils/backtest/plotlyText.ts'
import {
  formatAssetCostsSummary,
  formatBacktestMoney,
  formatBacktestNumber,
  formatBacktestPct,
} from '../../utils/backtest/results.ts'
import Card from '../Card.tsx'
import Plot from '../Plot.tsx'
import RunMixPanel from './RunMixPanel.tsx'

export interface BacktestCompareProps {
  history: readonly BacktestRunHistoryItem[]
  totalRunCount: number
  onTogglePin: (id: string) => void
  onRename: (id: string, name: string) => void
  onRemove: (id: string) => void
  onRestore: (item: BacktestRunHistoryItem) => void
}

function formatRunTime(iso: string): string {
  try {
    const d = new Date(iso)
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  } catch {
    return ''
  }
}

export default function BacktestCompare({
  history,
  totalRunCount,
  onTogglePin,
  onRename,
  onRemove,
  onRestore,
}: BacktestCompareProps) {
  const tokens = useChartTokens()
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [editingId, setEditingId] = useState<string | null>(null)
  const [nameDraft, setNameDraft] = useState('')

  // Auto-select the latest 2 runs as runs arrive until the user has at least 2 selected
  useEffect(() => {
    const validIds = new Set(history.map((h) => h.id))
    setSelectedIds((prev) => {
      const kept = prev.filter((id) => validIds.has(id))
      if (kept.length >= 2) return kept
      if (history.length >= 2) {
        const next = [...kept]
        for (const h of history) {
          if (!next.includes(h.id)) next.push(h.id)
          if (next.length >= 2) break
        }
        return next
      }
      if (history.length === 1) return [history[0].id]
      return []
    })
  }, [history])

  const selectedRuns = useMemo(
    () => history.filter((item) => selectedIds.includes(item.id)),
    [history, selectedIds]
  )

  const rebased = useMemo(() => rebaseRunsToCommonDate(selectedRuns), [selectedRuns])

  // Runs in different currencies cannot share one account.
  const sameCurrency = new Set(selectedRuns.map((r) => r.baseCurrency)).size === 1
  const mix = useMemo(
    () => (sameCurrency ? mixRuns(selectedRuns) : null),
    [selectedRuns, sameCurrency]
  )

  const traces = useMemo(() => {
    const palette = tokens.series
    const lines: Record<string, unknown>[] = rebased.series.map((s, idx) => {
      const safeName = escapePlotlyText(s.name)
      return {
        type: 'scatter',
        mode: 'lines',
        name: safeName,
        x: rebased.dates,
        y: s.values,
        line: { color: palette[idx % palette.length], width: 2 },
        hovertemplate: `%{x}<br>${safeName}: %{y:.1f}<extra></extra>`,
      }
    })
    if (mix && mix.start === rebased.commonStart) {
      const safeMixName = escapePlotlyText(mix.mix.name)
      lines.push({
        type: 'scatter',
        mode: 'lines',
        name: safeMixName,
        x: mix.dates,
        y: mix.values,
        line: { color: tokens.textMuted, width: 2, dash: 'dash' },
        hovertemplate: `%{x}<br>${safeMixName}: %{y:.1f}<extra></extra>`,
      })
    }
    return lines
  }, [rebased, tokens, mix])

  const layout = useMemo(
    () => ({
      margin: { l: 54, r: 16, t: 16, b: 38 },
      hovermode: 'x unified',
      showlegend: traces.length >= 1,
      legend: { orientation: 'h', yanchor: 'bottom', y: 1.02, xanchor: 'left', x: 0 },
      xaxis: { showgrid: true, zeroline: false },
      yaxis: {
        title: { text: 'Rebased value (100)', font: { size: 11, color: tokens.textMuted } },
        showgrid: true,
        zeroline: false,
      },
    }),
    [tokens, traces.length]
  )

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    )
  }

  const startRename = (item: BacktestRunHistoryItem) => {
    setEditingId(item.id)
    setNameDraft(item.name)
  }

  const commitRename = (id: string) => {
    if (nameDraft.trim()) {
      onRename(id, nameDraft.trim())
    }
    setEditingId(null)
  }

  return (
    <section id="bt-sec-compare" className="bt-compare-section" aria-label="Compare runs">
      <Card
        title="Compare Runs"
        subtitle="Tick runs from this session (last 12 kept in memory) to overlay their value lines and compare metrics side by side."
      >
        <p className="bt-variations-note" role="status">
          You have tried <strong className="mono">{totalRunCount}</strong>{' '}
          {totalRunCount === 1 ? 'variation' : 'variations'}: the more you try, the more a good
          result may be luck.
        </p>

        {history.length === 0 ? (
          <p className="bt-empty-note">Run at least one backtest to start comparing variations.</p>
        ) : (
          <>
            <div className="bt-table-wrap">
              <table className="bt-table bt-compare-list-table">
                <thead>
                  <tr>
                    <th scope="col">Compare</th>
                    <th scope="col">Run</th>
                    <th scope="col" className="is-num">
                      Yearly
                    </th>
                    <th scope="col" className="is-num">
                      Sharpe
                    </th>
                    <th scope="col" className="is-num">
                      Worst fall
                    </th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((item) => {
                    const checked = selectedIds.includes(item.id)
                    const paramSummary = Object.entries(item.params)
                      .map(([k, v]) => `${k}=${v}`)
                      .join(', ')

                    return (
                      <tr key={item.id}>
                        <td className="bt-cmp-check">
                          <input
                            type="checkbox"
                            aria-label={`Compare ${item.name}`}
                            checked={checked}
                            onChange={() => toggleSelect(item.id)}
                          />
                        </td>
                        <td className="bt-cmp-run">
                          {editingId === item.id ? (
                            <div className="bt-inline-rename">
                              <input
                                type="text"
                                className="bt-input bt-input--compact"
                                aria-label="Rename run"
                                value={nameDraft}
                                autoFocus
                                onChange={(e) => setNameDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') commitRename(item.id)
                                  if (e.key === 'Escape') setEditingId(null)
                                }}
                              />
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => commitRename(item.id)}
                              >
                                Save
                              </button>
                            </div>
                          ) : (
                            <div className="bt-run-name-cell">
                              <span className="bt-run-name">
                                {item.pinned ? (
                                  <span className="bt-pin-badge" title="Pinned">
                                    Pinned
                                  </span>
                                ) : null}
                                {item.name}
                              </span>
                              <span className="bt-run-meta mono">
                                {formatRunTime(item.ranAt)} · {item.start}–{item.end}
                                {paramSummary ? ` · ${paramSummary}` : ''}
                              </span>
                              {item.diffFromPrevious ? (
                                <span className="bt-run-diff mono">{item.diffFromPrevious}</span>
                              ) : null}
                            </div>
                          )}
                        </td>
                        <td
                          className={`bt-cmp-metric is-num mono tone-${getSignedTone(item.metrics.ann_return)}`}
                          data-label="Yearly"
                        >
                          {formatBacktestPct(item.metrics.ann_return, 1, true)}
                        </td>
                        <td
                          className={`bt-cmp-metric is-num mono tone-${getSignedTone(item.metrics.sharpe)}`}
                          data-label="Sharpe"
                        >
                          {formatBacktestNumber(item.metrics.sharpe, 2, false)}
                        </td>
                        <td
                          className="bt-cmp-metric is-num mono tone-negative"
                          data-label="Worst fall"
                        >
                          {formatBacktestPct(item.metrics.max_drawdown, 1, false)}
                        </td>
                        <td className="bt-cmp-actions">
                          <div className="bt-run-row-actions">
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              aria-pressed={item.pinned}
                              onClick={() => onTogglePin(item.id)}
                            >
                              {item.pinned ? 'Unpin' : 'Pin'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => startRename(item)}
                            >
                              Rename
                            </button>
                            {item.strategy ? (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => onRestore(item)}
                              >
                                Restore
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => onRemove(item.id)}
                            >
                              Remove
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {selectedRuns.length >= 2 ? (
              <div className="bt-compare-output">
                {rebased.commonStart ? (
                  <>
                    <p className="bt-holdup-explain">
                      Overlay rebased to <span className="mono">100</span> on{' '}
                      <span className="mono">{rebased.commonStart}</span> (first common date).
                    </p>
                    <Plot
                      data={traces}
                      layout={layout}
                      className="bt-sub-plot"
                      ariaLabel="Comparison of rebased strategy value lines"
                      revision={`cmp-${selectedIds.join(',')}`}
                    />
                  </>
                ) : (
                  <p className="bt-empty-note">
                    Selected runs do not share a common trading date to rebase onto the same chart.
                  </p>
                )}

                <div className="bt-table-wrap">
                  <table className="bt-table bt-compare-metrics-table">
                    <thead>
                      <tr>
                        <th scope="col">Metric</th>
                        {selectedRuns.map((run) => (
                          <th key={run.id} scope="col" className="is-num">
                            {run.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <th scope="row">Total return</th>
                        {selectedRuns.map((r) => (
                          <td
                            key={r.id}
                            className={`is-num mono tone-${getSignedTone(r.metrics.total_return)}`}
                          >
                            {formatBacktestPct(r.metrics.total_return, 1, true)}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <th scope="row">Yearly return</th>
                        {selectedRuns.map((r) => (
                          <td
                            key={r.id}
                            className={`is-num mono tone-${getSignedTone(r.metrics.ann_return)}`}
                          >
                            {formatBacktestPct(r.metrics.ann_return, 1, true)}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <th scope="row">Worst fall</th>
                        {selectedRuns.map((r) => (
                          <td key={r.id} className="is-num mono tone-negative">
                            {formatBacktestPct(r.metrics.max_drawdown, 1, false)}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <th scope="row">Sharpe ratio</th>
                        {selectedRuns.map((r) => (
                          <td
                            key={r.id}
                            className={`is-num mono tone-${getSignedTone(r.metrics.sharpe)}`}
                          >
                            {formatBacktestNumber(r.metrics.sharpe, 2, false)}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <th scope="row">Volatility</th>
                        {selectedRuns.map((r) => (
                          <td key={r.id} className="is-num mono">
                            {formatBacktestPct(r.metrics.ann_vol, 1, false)}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <th scope="row">Beta (vs Holding)</th>
                        {selectedRuns.map((r) => (
                          <td key={r.id} className="is-num mono">
                            {formatBacktestNumber(r.holdAgainst?.beta ?? null, 2, false)}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <th scope="row">Alpha / yr (vs Holding)</th>
                        {selectedRuns.map((r) => (
                          <td
                            key={r.id}
                            className={`is-num mono tone-${getSignedTone(r.holdAgainst?.alpha ?? null)}`}
                          >
                            {formatBacktestPct(r.holdAgainst?.alpha ?? null, 1, true)}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <th scope="row">Holding at same risk</th>
                        {selectedRuns.map((r) => (
                          <td
                            key={r.id}
                            className={`is-num mono tone-${getSignedTone(r.holdAgainst?.same_risk_return ?? null)}`}
                          >
                            {formatBacktestPct(r.holdAgainst?.same_risk_return ?? null, 1, true)}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <th scope="row">Time invested</th>
                        {selectedRuns.map((r) => (
                          <td key={r.id} className="is-num mono">
                            {formatBacktestPct(r.metrics.time_in_market, 0, false)}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <th scope="row">Closed trades</th>
                        {selectedRuns.map((r) => (
                          <td key={r.id} className="is-num mono">
                            {r.tradeSummary.closed}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <th scope="row">Costs paid</th>
                        {selectedRuns.map((r) => (
                          <td key={r.id} className="is-num mono">
                            {formatBacktestMoney(r.metrics.costs, r.baseCurrency)}
                          </td>
                        ))}
                      </tr>
                      {selectedRuns.some(
                        (r) => Object.keys(r.settings.asset_costs ?? {}).length > 0
                      ) ? (
                        <tr>
                          <th scope="row">Custom asset costs</th>
                          {selectedRuns.map((r) => (
                            <td key={r.id} className="is-num mono">
                              {formatAssetCostsSummary(r.settings.asset_costs) || 'Usual'}
                            </td>
                          ))}
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
                {mix ? (
                  <RunMixPanel mix={mix} />
                ) : (
                  <p className="bt-empty-note">
                    A mix of these runs is not shown:{' '}
                    {sameCurrency
                      ? 'they share fewer than 60 days, or one of them lost everything.'
                      : 'they use different base currencies.'}
                  </p>
                )}
              </div>
            ) : (
              <p className="bt-empty-note">Tick two or more runs above to overlay and compare them.</p>
            )}
          </>
        )}
      </Card>
    </section>
  )
}
