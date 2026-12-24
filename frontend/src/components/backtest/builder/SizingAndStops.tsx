import React, { useId } from 'react'
import type {
  BlockStrategy,
  BlockValidationIssue,
} from '../../../utils/backtest/blocks.ts'
import { REBALANCE_OPTIONS } from '../../../utils/backtest/blocksMeta.ts'
import OperandPicker from './OperandPicker.tsx'

export interface SizingAndStopsProps {
  strategy: BlockStrategy
  issues: readonly BlockValidationIssue[]
  onChange: (next: BlockStrategy) => void
}

const SIZE_METHODS: readonly {
  value: BlockStrategy['size']['method']
  label: string
  meaning: string
}[] = [
  {
    value: 'slots',
    label: 'Equal slots (1/N per asset)',
    meaning: 'Each selected asset gets an equal slot; unheld assets sit in cash.',
  },
  {
    value: 'held',
    label: 'Divide across held assets',
    meaning: 'Equity is split evenly among whichever assets are currently held.',
  },
  {
    value: 'inverse_volatility',
    label: 'Inverse volatility',
    meaning: 'Calmer assets get larger positions and choppier assets get smaller ones.',
  },
]

function pctDisplay(fraction: number): number {
  return Number((fraction * 100).toFixed(2))
}

export default function SizingAndStops({ strategy, issues, onChange }: SizingAndStopsProps) {
  const sizeId = useId()
  const sizeNId = useId()
  const limitToggleId = useId()
  const limitCountId = useId()
  const limitByToggleId = useId()
  const rebId = useId()
  const driftToggleId = useId()
  const driftInputId = useId()
  const lossId = useId()
  const trailId = useId()
  const gainId = useId()
  const daysId = useId()

  const sizeIssues = issues.filter((i) => i.id === 'size' || i.id === 'limit')
  const rebIssues = issues.filter((i) => i.id === 'rebalance')
  const stopIssues = issues.filter((i) => i.id === 'stops')

  const activeSizeMeta =
    SIZE_METHODS.find((m) => m.value === strategy.size.method) ?? SIZE_METHODS[0]
  const activeRebMeta =
    REBALANCE_OPTIONS.find((r) => r.value === strategy.rebalance) ?? REBALANCE_OPTIONS[0]

  const driftEnabled = (strategy.rebalanceDrift ?? 0) > 0

  return (
    <div className="bt-builder-bottom">
      {strategy.style === 'rules' ? (
        <section className="bt-builder-section">
          <h4 className="bt-builder-heading">Position sizing &amp; limits</h4>

          <div className="bt-sizing-row">
            <div className="bt-field">
              <label htmlFor={sizeId} className="bt-label">
                Sizing method
              </label>
              <select
                id={sizeId}
                className="bt-select"
                value={strategy.size.method}
                onChange={(e) =>
                  onChange({
                    ...strategy,
                    size: {
                      ...strategy.size,
                      method: e.target.value as BlockStrategy['size']['method'],
                    },
                  })
                }
              >
                {SIZE_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
              <span className="bt-field-note">{activeSizeMeta.meaning}</span>
            </div>

            {strategy.size.method === 'inverse_volatility' ? (
              <div className="bt-field">
                <label htmlFor={sizeNId} className="bt-label">
                  Volatility window (bars)
                </label>
                <input
                  id={sizeNId}
                  type="number"
                  className="bt-input bt-input--num mono"
                  min={2}
                  max={2000}
                  step={1}
                  value={strategy.size.n}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (Number.isFinite(v)) {
                      onChange({ ...strategy, size: { ...strategy.size, n: Math.round(v) } })
                    }
                  }}
                />
              </div>
            ) : null}
          </div>

          <div className="bt-limit-box">
            <label htmlFor={limitToggleId} className="bt-mini-check">
              <input
                id={limitToggleId}
                type="checkbox"
                checked={strategy.limit !== null}
                onChange={(e) =>
                  onChange({
                    ...strategy,
                    limit: e.target.checked ? { count: 3, by: null } : null,
                  })
                }
              />
              <span>Limit maximum open positions</span>
            </label>

            {strategy.limit ? (
              <div className="bt-limit-controls">
                <label htmlFor={limitCountId} className="bt-inline-num-wrap">
                  <span className="bt-inline-text">Hold at most</span>
                  <input
                    id={limitCountId}
                    type="number"
                    className="bt-input bt-input--compact mono"
                    min={1}
                    max={50}
                    step={1}
                    value={strategy.limit.count}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      if (Number.isFinite(v) && strategy.limit) {
                        onChange({
                          ...strategy,
                          limit: { ...strategy.limit, count: Math.round(v) },
                        })
                      }
                    }}
                  />
                  <span className="bt-inline-text">positions</span>
                </label>

                <label htmlFor={limitByToggleId} className="bt-mini-check">
                  <input
                    id={limitByToggleId}
                    type="checkbox"
                    checked={strategy.limit.by !== null}
                    onChange={(e) => {
                      if (!strategy.limit) return
                      onChange({
                        ...strategy,
                        limit: {
                          ...strategy.limit,
                          by: e.target.checked ? { kind: 'roc', n: 63 } : null,
                        },
                      })
                    }}
                  />
                  <span>Pick highest by</span>
                </label>

                {strategy.limit.by ? (
                  <OperandPicker
                    operand={strategy.limit.by}
                    label="Position ranking indicator"
                    perAssetOnly
                    onChange={(by) => {
                      if (!strategy.limit) return
                      onChange({ ...strategy, limit: { ...strategy.limit, by } })
                    }}
                  />
                ) : null}
              </div>
            ) : null}
          </div>

          {sizeIssues.length > 0 ? (
            <ul className="bt-inline-errors" role="alert">
              {sizeIssues.map((iss, idx) => (
                <li key={idx}>{iss.message}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      <section className="bt-builder-section">
        <h4 className="bt-builder-heading">Rebalance schedule</h4>
        <div className="bt-rebalance-row">
          <div className="bt-field">
            <label htmlFor={rebId} className="bt-label">
              Rebalance
            </label>
            <select
              id={rebId}
              className="bt-select"
              value={strategy.rebalance}
              onChange={(e) => {
                const nextReb = e.target.value as BlockStrategy['rebalance']
                onChange({
                  ...strategy,
                  rebalance: nextReb,
                  rebalanceDrift: nextReb === 'signal' ? 0 : strategy.rebalanceDrift,
                })
              }}
            >
              {REBALANCE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <span className="bt-field-note">{activeRebMeta.meaning}</span>
          </div>

          {strategy.rebalance !== 'signal' ? (
            <div className="bt-drift-wrap">
              <label htmlFor={driftToggleId} className="bt-mini-check">
                <input
                  id={driftToggleId}
                  type="checkbox"
                  checked={driftEnabled}
                  onChange={(e) =>
                    onChange({
                      ...strategy,
                      rebalanceDrift: e.target.checked ? 0.05 : 0,
                    })
                  }
                />
                <span>Only if a weight is off by</span>
              </label>
              {driftEnabled ? (
                <label htmlFor={driftInputId} className="bt-inline-num-wrap">
                  <input
                    id={driftInputId}
                    type="number"
                    className="bt-input bt-input--compact mono"
                    aria-label="Rebalance drift threshold in percentage points"
                    min={0.5}
                    max={95}
                    step={0.5}
                    value={pctDisplay(strategy.rebalanceDrift ?? 0.05)}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      if (Number.isFinite(v)) {
                        onChange({
                          ...strategy,
                          rebalanceDrift: Math.max(0.005, Math.min(0.95, v / 100)),
                        })
                      }
                    }}
                  />
                  <span className="bt-inline-text">points</span>
                </label>
              ) : null}
            </div>
          ) : null}
        </div>
        {rebIssues.length > 0 ? (
          <ul className="bt-inline-errors" role="alert">
            {rebIssues.map((iss, idx) => (
              <li key={idx}>{iss.message}</li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="bt-builder-section">
        <h4 className="bt-builder-heading">Optional protections</h4>
        <div className="bt-stops-grid">
          <div className="bt-stop-item">
            <label htmlFor={lossId} className="bt-mini-check">
              <input
                id={lossId}
                type="checkbox"
                checked={strategy.stops.loss > 0}
                onChange={(e) =>
                  onChange({
                    ...strategy,
                    stops: { ...strategy.stops, loss: e.target.checked ? 0.1 : 0 },
                  })
                }
              />
              <span>Stop loss</span>
            </label>
            {strategy.stops.loss > 0 ? (
              <div className="bt-inline-num-wrap">
                <input
                  type="number"
                  aria-label="Stop loss percent"
                  className="bt-input bt-input--compact mono"
                  min={0.5}
                  max={95}
                  step={0.5}
                  value={pctDisplay(strategy.stops.loss)}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (Number.isFinite(v)) {
                      onChange({
                        ...strategy,
                        stops: { ...strategy.stops, loss: Math.max(0.005, Math.min(0.95, v / 100)) },
                      })
                    }
                  }}
                />
                <span className="bt-inline-text">%</span>
              </div>
            ) : null}
          </div>

          <div className="bt-stop-item">
            <label htmlFor={trailId} className="bt-mini-check">
              <input
                id={trailId}
                type="checkbox"
                checked={strategy.stops.trail > 0}
                onChange={(e) =>
                  onChange({
                    ...strategy,
                    stops: { ...strategy.stops, trail: e.target.checked ? 0.12 : 0 },
                  })
                }
              />
              <span>Trailing stop</span>
            </label>
            {strategy.stops.trail > 0 ? (
              <div className="bt-inline-num-wrap">
                <input
                  type="number"
                  aria-label="Trailing stop percent"
                  className="bt-input bt-input--compact mono"
                  min={0.5}
                  max={95}
                  step={0.5}
                  value={pctDisplay(strategy.stops.trail)}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (Number.isFinite(v)) {
                      onChange({
                        ...strategy,
                        stops: { ...strategy.stops, trail: Math.max(0.005, Math.min(0.95, v / 100)) },
                      })
                    }
                  }}
                />
                <span className="bt-inline-text">%</span>
              </div>
            ) : null}
          </div>

          <div className="bt-stop-item">
            <label htmlFor={gainId} className="bt-mini-check">
              <input
                id={gainId}
                type="checkbox"
                checked={strategy.stops.gain > 0}
                onChange={(e) =>
                  onChange({
                    ...strategy,
                    stops: { ...strategy.stops, gain: e.target.checked ? 0.2 : 0 },
                  })
                }
              />
              <span>Take profit</span>
            </label>
            {strategy.stops.gain > 0 ? (
              <div className="bt-inline-num-wrap">
                <input
                  type="number"
                  aria-label="Take profit percent"
                  className="bt-input bt-input--compact mono"
                  min={1}
                  max={5000}
                  step={1}
                  value={pctDisplay(strategy.stops.gain)}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (Number.isFinite(v)) {
                      onChange({
                        ...strategy,
                        stops: { ...strategy.stops, gain: Math.max(0.01, Math.min(99, v / 100)) },
                      })
                    }
                  }}
                />
                <span className="bt-inline-text">%</span>
              </div>
            ) : null}
          </div>

          <div className="bt-stop-item">
            <label htmlFor={daysId} className="bt-mini-check">
              <input
                id={daysId}
                type="checkbox"
                checked={strategy.stops.days > 0}
                onChange={(e) =>
                  onChange({
                    ...strategy,
                    stops: { ...strategy.stops, days: e.target.checked ? 20 : 0 },
                  })
                }
              />
              <span>Longest holding time</span>
            </label>
            {strategy.stops.days > 0 ? (
              <div className="bt-inline-num-wrap">
                <input
                  type="number"
                  aria-label="Longest holding time in bars"
                  className="bt-input bt-input--compact mono"
                  min={1}
                  max={100000}
                  step={1}
                  value={strategy.stops.days}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (Number.isFinite(v)) {
                      onChange({
                        ...strategy,
                        stops: { ...strategy.stops, days: Math.max(1, Math.round(v)) },
                      })
                    }
                  }}
                />
                <span className="bt-inline-text">bars</span>
              </div>
            ) : null}
          </div>
        </div>
        {stopIssues.length > 0 ? (
          <ul className="bt-inline-errors" role="alert">
            {stopIssues.map((iss, idx) => (
              <li key={idx}>{iss.message}</li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  )
}
