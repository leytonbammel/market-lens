import React, { useId } from 'react'
import {
  DEFAULT_VOL_STOP_WINDOW,
  hasAnyStops,
  MAX_TAKE_PROFIT,
  MAX_VOL_STOP_MULT,
  MAX_VOL_STOP_WINDOW,
  MIN_VOL_STOP_MULT,
  MIN_VOL_STOP_WINDOW,
  type BlockStrategy,
  type BlockValidationIssue,
  type StopUnit,
} from '../../../utils/backtest/blocks.ts'
import { REBALANCE_OPTIONS } from '../../../utils/backtest/blocksMeta.ts'
import NumberField from '../NumberField.tsx'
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

  const sectionIssues = issues.filter(
    (i) => i.id === 'size' || i.id === 'limit' || i.id === 'rebalance' || i.id === 'stops'
  )
  const activeSizeMeta =
    SIZE_METHODS.find((m) => m.value === strategy.size.method) ?? SIZE_METHODS[0]
  const activeRebMeta =
    REBALANCE_OPTIONS.find((r) => r.value === strategy.rebalance) ?? REBALANCE_OPTIONS[0]
  const driftEnabled = (strategy.rebalanceDrift ?? 0) > 0

  if (strategy.style === 'pair') {
    const hadSavedStops = hasAnyStops(strategy.stops)
    return (
      <section className="bt-builder-section bt-compact-section">
        <h4 className="bt-builder-heading">Protections</h4>
        <p className="bt-field-note">
          Stops are unavailable in Pair mode because stopping one leg would reopen it on the next
          bar and leave the other leg unhedged.
        </p>
        {hadSavedStops ? (
          <p className="bt-inline-warn" role="status">
            Saved stop protections on this pair strategy are ignored because a stopped leg would
            reopen next day and leave the other leg alone.
          </p>
        ) : null}
      </section>
    )
  }

  return (
    <section className="bt-builder-section bt-compact-section">
      <h4 className="bt-builder-heading">How much and when</h4>

      {strategy.style === 'rules' ? (
        <div className="bt-compact-row">
          <div className="bt-compact-inline">
            <label htmlFor={sizeId} className="bt-label">
              Sizing
            </label>
            <select
              id={sizeId}
              className="bt-select bt-select--inline"
              value={strategy.size.method}
              title={activeSizeMeta.meaning}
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

            {strategy.size.method === 'inverse_volatility' ? (
              <label htmlFor={sizeNId} className="bt-inline-num-wrap">
                <NumberField
                  id={sizeNId}
                  ariaLabel="Sizing volatility bars"
                  value={strategy.size.n}
                  min={2}
                  max={2000}
                  step={5}
                  whole
                  clamp={false}
                  onCommit={(n) => onChange({ ...strategy, size: { ...strategy.size, n } })}
                />
                <span className="bt-inline-text">bars</span>
              </label>
            ) : null}
          </div>
          <span className="bt-field-note">{activeSizeMeta.meaning}</span>

          <div className="bt-compact-inline">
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
              <span>Cap positions</span>
            </label>

            {strategy.limit ? (
              <>
                <label htmlFor={limitCountId} className="bt-inline-num-wrap">
                  <NumberField
                    id={limitCountId}
                    ariaLabel="Maximum open positions"
                    value={strategy.limit.count}
                    min={1}
                    max={50}
                    step={1}
                    whole
                    clamp={false}
                    onCommit={(count) =>
                      strategy.limit &&
                      onChange({ ...strategy, limit: { ...strategy.limit, count } })
                    }
                  />
                  <span className="bt-inline-text">max</span>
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
              </>
            ) : null}
          </div>

          {strategy.limit?.by ? (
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

      <div className="bt-compact-row">
        <div className="bt-compact-inline">
          <label htmlFor={rebId} className="bt-label">
            Rebalance
          </label>
          <select
            id={rebId}
            className="bt-select bt-select--inline"
            value={strategy.rebalance}
            title={activeRebMeta.meaning}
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

          {strategy.rebalance !== 'signal' ? (
            <>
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
                <span>Only if off by</span>
              </label>
              {driftEnabled ? (
                <label htmlFor={driftInputId} className="bt-inline-num-wrap">
                  <NumberField
                    id={driftInputId}
                    ariaLabel="Rebalance drift threshold in percentage points"
                    value={pctDisplay(strategy.rebalanceDrift ?? 0.05)}
                    min={0.5}
                    max={95}
                    step={0.5}
                    clamp={false}
                    onCommit={(pts) =>
                      onChange({ ...strategy, rebalanceDrift: pts / 100 })
                    }
                  />
                  <span className="bt-inline-text">pts</span>
                </label>
              ) : null}
            </>
          ) : null}
        </div>
        <span className="bt-field-note">{activeRebMeta.meaning}</span>
      </div>

      <div className="bt-compact-row">
        <span className="bt-label">Protections</span>
        <div className="bt-stops-compact">
          {(
            [
              {
                key: 'loss' as const,
                unitKey: 'lossUnit' as const,
                winKey: 'lossWindow' as const,
                id: lossId,
                label: 'Stop loss',
                defaultPct: 0.1,
                defaultVol: 3,
                pctMin: 0.5,
                pctMax: 95,
                pctStep: 1,
              },
              {
                key: 'trail' as const,
                unitKey: 'trailUnit' as const,
                winKey: 'trailWindow' as const,
                id: trailId,
                label: 'Trailing stop',
                defaultPct: 0.12,
                defaultVol: 3,
                pctMin: 0.5,
                pctMax: 95,
                pctStep: 1,
              },
              {
                key: 'gain' as const,
                unitKey: 'gainUnit' as const,
                winKey: 'gainWindow' as const,
                id: gainId,
                label: 'Take profit',
                defaultPct: 0.2,
                defaultVol: 4,
                pctMin: 1,
                pctMax: MAX_TAKE_PROFIT * 100,
                pctStep: 5,
              },
            ] as const
          ).map((cfg) => {
            const val = strategy.stops[cfg.key]
            const unit: StopUnit = strategy.stops[cfg.unitKey] === 'vol' ? 'vol' : 'pct'
            const win = strategy.stops[cfg.winKey] ?? DEFAULT_VOL_STOP_WINDOW
            const enabled = val > 0
            return (
              <div key={cfg.key} className="bt-stop-chip">
                <label htmlFor={cfg.id} className="bt-mini-check">
                  <input
                    id={cfg.id}
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => {
                      if (e.target.checked) {
                        onChange({
                          ...strategy,
                          stops: {
                            ...strategy.stops,
                            [cfg.key]: unit === 'vol' ? cfg.defaultVol : cfg.defaultPct,
                            ...(unit === 'vol' ? { [cfg.winKey]: win } : {}),
                          },
                        })
                      } else {
                        onChange({
                          ...strategy,
                          stops: { ...strategy.stops, [cfg.key]: 0 },
                        })
                      }
                    }}
                  />
                  <span>{cfg.label}</span>
                </label>

                {enabled ? (
                  <div className="bt-stop-controls">
                    {unit === 'vol' ? (
                      <NumberField
                        ariaLabel={`${cfg.label} volatility multiple`}
                        value={val}
                        min={MIN_VOL_STOP_MULT}
                        max={MAX_VOL_STOP_MULT}
                        step={0.5}
                        clamp={false}
                        onCommit={(nextVal) =>
                          onChange({
                            ...strategy,
                            stops: { ...strategy.stops, [cfg.key]: nextVal },
                          })
                        }
                      />
                    ) : (
                      <NumberField
                        ariaLabel={`${cfg.label} percent`}
                        value={pctDisplay(val)}
                        min={cfg.pctMin}
                        max={cfg.pctMax}
                        step={cfg.pctStep}
                        clamp={false}
                        onCommit={(v) =>
                          onChange({
                            ...strategy,
                            stops: { ...strategy.stops, [cfg.key]: v / 100 },
                          })
                        }
                      />
                    )}

                    <select
                      aria-label={`${cfg.label} unit`}
                      className="bt-select bt-select--inline bt-select--compact"
                      value={unit}
                      onChange={(e) => {
                        const nextUnit = (e.target.value === 'vol' ? 'vol' : 'pct') as StopUnit
                        if (nextUnit === unit) return
                        const nextStops = { ...strategy.stops }
                        if (nextUnit === 'vol') {
                          nextStops[cfg.unitKey] = 'vol'
                          nextStops[cfg.key] = cfg.defaultVol
                          nextStops[cfg.winKey] = win
                        } else {
                          delete nextStops[cfg.unitKey]
                          delete nextStops[cfg.winKey]
                          nextStops[cfg.key] = cfg.defaultPct
                        }
                        onChange({ ...strategy, stops: nextStops })
                      }}
                    >
                      <option value="pct">%</option>
                      <option value="vol">x daily volatility</option>
                    </select>

                    {unit === 'vol' ? (
                      <span className="bt-inline-num-wrap">
                        <span className="bt-inline-text">over</span>
                        <NumberField
                          ariaLabel={`${cfg.label} volatility window in bars`}
                          value={win}
                          min={MIN_VOL_STOP_WINDOW}
                          max={MAX_VOL_STOP_WINDOW}
                          step={5}
                          whole
                          clamp={false}
                          onCommit={(nextWin) =>
                            onChange({
                              ...strategy,
                              stops: { ...strategy.stops, [cfg.winKey]: nextWin },
                            })
                          }
                        />
                        <span className="bt-inline-text">bars</span>
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )
          })}

          <div className="bt-stop-chip">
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
              <span>Max hold</span>
            </label>
            {strategy.stops.days > 0 ? (
              <span className="bt-inline-num-wrap">
                <NumberField
                  ariaLabel="Longest holding time in bars"
                  value={strategy.stops.days}
                  min={1}
                  max={100000}
                  step={5}
                  whole
                  clamp={false}
                  onCommit={(days) =>
                    onChange({ ...strategy, stops: { ...strategy.stops, days } })
                  }
                />
                <span className="bt-inline-text">bars</span>
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {sectionIssues.length > 0 ? (
        <ul className="bt-inline-errors" role="alert">
          {sectionIssues.map((iss, idx) => (
            <li key={idx}>{iss.message}</li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
