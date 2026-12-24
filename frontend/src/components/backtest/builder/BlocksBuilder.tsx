import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  compileBlocks,
  describeBlocks,
  validateBlocks,
  type BlockStrategy,
} from '../../../utils/backtest/blocks.ts'
import { createDefaultGroup } from '../../../utils/backtest/blocksMeta.ts'
import ConditionGroupEditor from './ConditionGroupEditor.tsx'
import OperandPicker from './OperandPicker.tsx'
import SizingAndStops from './SizingAndStops.tsx'

export interface BlocksBuilderProps {
  strategy: BlockStrategy
  onChange: (next: BlockStrategy) => void
}

const MAX_HISTORY = 50

const STYLE_CARDS: readonly {
  id: BlockStrategy['style']
  title: string
  description: string
}[] = [
  {
    id: 'rules',
    title: 'Rules',
    description: 'Enter and exit each asset on conditions.',
  },
  {
    id: 'rotation',
    title: 'Rotation',
    description: 'Keep holding the N strongest.',
  },
  {
    id: 'mix',
    title: 'Fixed mix',
    description: 'Hold everything with chosen weights.',
  },
]

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  )
}

export default function BlocksBuilder({ strategy, onChange }: BlocksBuilderProps) {
  const rotKeepId = useId()
  const rotOrderId = useId()
  const rotFilterId = useId()
  const mixMethodId = useId()
  const mixNId = useId()
  const mixVolId = useId()
  const shortToggleId = useId()
  const shortExitToggleId = useId()

  const [past, setPast] = useState<BlockStrategy[]>([])
  const [future, setFuture] = useState<BlockStrategy[]>([])
  const [previewOpen, setPreviewOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  const latestRef = useRef(strategy)
  latestRef.current = strategy

  const commit = useCallback(
    (next: BlockStrategy) => {
      setPast((prev) => [...prev.slice(-(MAX_HISTORY - 1)), latestRef.current])
      setFuture([])
      onChange(next)
    },
    [onChange]
  )

  const undo = useCallback(() => {
    setPast((prev) => {
      if (prev.length === 0) return prev
      const previous = prev[prev.length - 1]
      setFuture((f) => [latestRef.current, ...f.slice(0, MAX_HISTORY - 1)])
      onChange(previous)
      return prev.slice(0, -1)
    })
  }, [onChange])

  const redo = useCallback(() => {
    setFuture((prev) => {
      if (prev.length === 0) return prev
      const [next, ...rest] = prev
      setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), latestRef.current])
      onChange(next)
      return rest
    })
  }, [onChange])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isEditableElement(e.target)) return
      if (!(e.ctrlKey || e.metaKey)) return
      const key = e.key.toLowerCase()
      if (key === 'z' && !e.shiftKey) {
        if (past.length > 0) {
          e.preventDefault()
          undo()
        }
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        if (future.length > 0) {
          e.preventDefault()
          redo()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [past.length, future.length, undo, redo])

  const summary = useMemo(() => describeBlocks(strategy), [strategy])
  const issues = useMemo(() => validateBlocks(strategy), [strategy])
  const generatedScript = useMemo(() => compileBlocks(strategy), [strategy])

  const rotIssues = issues.filter((i) => i.id === 'rotation')
  const mixIssues = issues.filter((i) => i.id === 'mix')
  const generalIssues = issues.filter((i) => i.id === 'strategy')

  const handleCopyScript = async () => {
    try {
      await navigator.clipboard.writeText(generatedScript)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="bt-blocks">
      <div className="bt-blocks-summary-bar">
        <p className="bt-blocks-summary" aria-live="polite">
          {summary}
        </p>
        <div className="bt-undo-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={past.length === 0}
            title="Undo (Ctrl/⌘+Z)"
            onClick={undo}
          >
            Undo
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={future.length === 0}
            title="Redo (Ctrl/⌘+Shift+Z)"
            onClick={redo}
          >
            Redo
          </button>
        </div>
      </div>

      {generalIssues.length > 0 ? (
        <ul className="bt-inline-errors" role="alert">
          {generalIssues.map((iss, idx) => (
            <li key={idx}>{iss.message}</li>
          ))}
        </ul>
      ) : null}

      <div className="bt-style-grid" role="radiogroup" aria-label="Strategy style">
        {STYLE_CARDS.map((card) => {
          const active = strategy.style === card.id
          return (
            <button
              key={card.id}
              type="button"
              role="radio"
              aria-checked={active}
              className={active ? 'bt-style-card is-active' : 'bt-style-card'}
              onClick={() => {
                if (active) return
                commit({
                  ...strategy,
                  style: card.id,
                  rebalance:
                    card.id === 'rules'
                      ? 'signal'
                      : strategy.rebalance === 'signal'
                        ? 'monthly'
                        : strategy.rebalance,
                })
              }}
            >
              <span className="bt-style-card-title">{card.title}</span>
              <span className="bt-style-card-desc">{card.description}</span>
            </button>
          )
        })}
      </div>

      {strategy.style === 'rules' ? (
        <div className="bt-builder-stack">
          <section className="bt-builder-section">
            <h4 className="bt-builder-heading">Enter a long position when</h4>
            <ConditionGroupEditor
              group={strategy.enter}
              depth={1}
              issues={issues}
              onChange={(enter) => commit({ ...strategy, enter })}
            />
          </section>

          <section className="bt-builder-section">
            <div className="bt-section-head">
              <h4 className="bt-builder-heading">Exit long position</h4>
              <div className="segmented" role="group" aria-label="Exit condition mode">
                <button
                  type="button"
                  className={strategy.exit === null ? 'segmented-btn is-active' : 'segmented-btn'}
                  aria-pressed={strategy.exit === null}
                  onClick={() => commit({ ...strategy, exit: null })}
                >
                  When entry ends
                </button>
                <button
                  type="button"
                  className={strategy.exit !== null ? 'segmented-btn is-active' : 'segmented-btn'}
                  aria-pressed={strategy.exit !== null}
                  onClick={() =>
                    commit({
                      ...strategy,
                      exit: strategy.exit ?? createDefaultGroup('exit-root'),
                    })
                  }
                >
                  Own conditions
                </button>
              </div>
            </div>
            {strategy.exit === null ? (
              <p className="bt-field-note">
                Positions close automatically as soon as the entry condition stops holding.
              </p>
            ) : (
              <ConditionGroupEditor
                group={strategy.exit}
                depth={1}
                issues={issues}
                onChange={(exit) => commit({ ...strategy, exit })}
              />
            )}
          </section>

          <section className="bt-builder-section">
            <label htmlFor={shortToggleId} className="bt-mini-check">
              <input
                id={shortToggleId}
                type="checkbox"
                checked={strategy.short !== null}
                onChange={(e) =>
                  commit({
                    ...strategy,
                    short: e.target.checked
                      ? { enter: createDefaultGroup('short-enter-root'), exit: null }
                      : null,
                  })
                }
              />
              <span>Also enter short positions (requires Short positions enabled below)</span>
            </label>

            {strategy.short ? (
              <div className="bt-short-box">
                <ConditionGroupEditor
                  group={strategy.short.enter}
                  depth={1}
                  title="Short when"
                  issues={issues}
                  onChange={(enter) =>
                    commit({
                      ...strategy,
                      short: strategy.short ? { ...strategy.short, enter } : null,
                    })
                  }
                />

                <label htmlFor={shortExitToggleId} className="bt-mini-check">
                  <input
                    id={shortExitToggleId}
                    type="checkbox"
                    checked={strategy.short.exit !== null}
                    onChange={(e) => {
                      if (!strategy.short) return
                      commit({
                        ...strategy,
                        short: {
                          ...strategy.short,
                          exit: e.target.checked
                            ? createDefaultGroup('short-exit-root')
                            : null,
                        },
                      })
                    }}
                  />
                  <span>Use own short exit conditions</span>
                </label>

                {strategy.short.exit ? (
                  <ConditionGroupEditor
                    group={strategy.short.exit}
                    depth={1}
                    title="Exit short when"
                    issues={issues}
                    onChange={(exit) =>
                      commit({
                        ...strategy,
                        short: strategy.short ? { ...strategy.short, exit } : null,
                      })
                    }
                  />
                ) : null}
              </div>
            ) : null}
          </section>
        </div>
      ) : null}

      {strategy.style === 'rotation' ? (
        <section className="bt-builder-section">
          <h4 className="bt-builder-heading">Rotation ranking</h4>
          <div className="bt-rotation-grid">
            <div className="bt-field">
              <span className="bt-label">Rank assets by</span>
              <OperandPicker
                operand={strategy.rotation.score}
                label="Rotation score"
                perAssetOnly
                onChange={(score) =>
                  commit({ ...strategy, rotation: { ...strategy.rotation, score } })
                }
              />
            </div>

            <div className="bt-rotation-inline">
              <div className="bt-field">
                <label htmlFor={rotOrderId} className="bt-label">
                  Pick the
                </label>
                <select
                  id={rotOrderId}
                  className="bt-select"
                  value={strategy.rotation.order}
                  onChange={(e) =>
                    commit({
                      ...strategy,
                      rotation: {
                        ...strategy.rotation,
                        order: e.target.value as 'highest' | 'lowest',
                      },
                    })
                  }
                >
                  <option value="highest">Highest</option>
                  <option value="lowest">Lowest</option>
                </select>
              </div>

              <div className="bt-field">
                <label htmlFor={rotKeepId} className="bt-label">
                  Number of assets
                </label>
                <input
                  id={rotKeepId}
                  type="number"
                  className="bt-input bt-input--num mono"
                  min={1}
                  max={50}
                  step={1}
                  value={strategy.rotation.keep}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (Number.isFinite(v)) {
                      commit({
                        ...strategy,
                        rotation: { ...strategy.rotation, keep: Math.round(v) },
                      })
                    }
                  }}
                />
              </div>
            </div>
          </div>

          <div className="bt-rot-filter">
            <label htmlFor={rotFilterId} className="bt-mini-check">
              <input
                id={rotFilterId}
                type="checkbox"
                checked={strategy.rotation.onlyIf !== null}
                onChange={(e) =>
                  commit({
                    ...strategy,
                    rotation: {
                      ...strategy.rotation,
                      onlyIf: e.target.checked
                        ? createDefaultGroup('rot-filter-root', [
                            {
                              id: 'rot-f1',
                              type: 'condition',
                              left: { kind: 'roc', n: 126 },
                              op: '>',
                              right: { kind: 'number', value: 0 },
                            },
                          ])
                        : null,
                    },
                  })
                }
              />
              <span>Only hold picked assets if a condition holds (unused slots stay in cash)</span>
            </label>

            {strategy.rotation.onlyIf ? (
              <ConditionGroupEditor
                group={strategy.rotation.onlyIf}
                depth={1}
                issues={issues}
                onChange={(onlyIf) =>
                  commit({ ...strategy, rotation: { ...strategy.rotation, onlyIf } })
                }
              />
            ) : null}
          </div>

          {rotIssues.length > 0 ? (
            <ul className="bt-inline-errors" role="alert">
              {rotIssues.map((iss, idx) => (
                <li key={idx}>{iss.message}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {strategy.style === 'mix' ? (
        <section className="bt-builder-section">
          <h4 className="bt-builder-heading">Fixed mix weights</h4>
          <div className="bt-mix-grid">
            <div className="bt-field">
              <label htmlFor={mixMethodId} className="bt-label">
                Weighting method
              </label>
              <select
                id={mixMethodId}
                className="bt-select"
                value={strategy.mix.method}
                onChange={(e) =>
                  commit({
                    ...strategy,
                    mix: {
                      ...strategy.mix,
                      method: e.target.value as BlockStrategy['mix']['method'],
                    },
                  })
                }
              >
                <option value="equal">Equal weights</option>
                <option value="inverse_volatility">Inverse volatility</option>
                <option value="fixed_volatility">Fixed volatility target</option>
              </select>
            </div>

            {strategy.mix.method !== 'equal' ? (
              <div className="bt-field">
                <label htmlFor={mixNId} className="bt-label">
                  Volatility window (bars)
                </label>
                <input
                  id={mixNId}
                  type="number"
                  className="bt-input bt-input--num mono"
                  min={2}
                  max={2000}
                  step={1}
                  value={strategy.mix.n}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (Number.isFinite(v)) {
                      commit({ ...strategy, mix: { ...strategy.mix, n: Math.round(v) } })
                    }
                  }}
                />
              </div>
            ) : null}

            {strategy.mix.method === 'fixed_volatility' ? (
              <div className="bt-field">
                <label htmlFor={mixVolId} className="bt-label">
                  Target yearly volatility (%)
                </label>
                <input
                  id={mixVolId}
                  type="number"
                  className="bt-input bt-input--num mono"
                  min={1}
                  max={500}
                  step={1}
                  value={Number((strategy.mix.volatility * 100).toFixed(2))}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (Number.isFinite(v)) {
                      commit({
                        ...strategy,
                        mix: { ...strategy.mix, volatility: Math.max(0.01, v / 100) },
                      })
                    }
                  }}
                />
              </div>
            ) : null}
          </div>

          {mixIssues.length > 0 ? (
            <ul className="bt-inline-errors" role="alert">
              {mixIssues.map((iss, idx) => (
                <li key={idx}>{iss.message}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      <SizingAndStops strategy={strategy} issues={issues} onChange={commit} />

      <div className="bt-preview-box">
        <div className="bt-preview-head">
          <button
            type="button"
            className="btn btn-ghost btn-sm bt-ref-toggle"
            aria-expanded={previewOpen}
            onClick={() => setPreviewOpen((p) => !p)}
          >
            <span>Generated script</span>
            <span aria-hidden="true">{previewOpen ? '▴' : '▾'}</span>
          </button>
          {previewOpen ? (
            <button type="button" className="btn btn-sm" onClick={handleCopyScript}>
              {copied ? 'Copied' : 'Copy script'}
            </button>
          ) : null}
        </div>
        {previewOpen ? (
          <pre className="bt-script-preview mono">
            <code>{generatedScript}</code>
          </pre>
        ) : null}
      </div>
    </div>
  )
}
