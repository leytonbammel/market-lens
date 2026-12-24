import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useMarketStore } from '../../../store/useMarketStore.ts'
import {
  compileBlocks,
  DEFAULT_PAIR_CONFIG,
  describeBlocks,
  MIN_PAIR_EXIT_Z,
  validateBlocks,
  type BlockStrategy,
} from '../../../utils/backtest/blocks.ts'
import { createDefaultGroup } from '../../../utils/backtest/blocksMeta.ts'
import NumberField from '../NumberField.tsx'
import ConditionGroupEditor from './ConditionGroupEditor.tsx'
import OperandPicker from './OperandPicker.tsx'
import SizingAndStops from './SizingAndStops.tsx'

export interface BlocksBuilderProps {
  strategy: BlockStrategy
  canUndo: boolean
  canRedo: boolean
  onChange: (next: BlockStrategy) => void
  onUndo: () => void
  onRedo: () => void
}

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
  {
    id: 'pair',
    title: 'Pair',
    description: 'Hold one asset against another on spread.',
  },
]

const TEXT_INPUT_TYPES = new Set([
  'text',
  'number',
  'search',
  'email',
  'url',
  'tel',
  'password',
])

function isTextEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  if (target.tagName === 'TEXTAREA') return true
  if (target.tagName === 'INPUT') {
    const type = ((target as HTMLInputElement).type || 'text').toLowerCase()
    return TEXT_INPUT_TYPES.has(type)
  }
  return false
}

export default function BlocksBuilder({
  strategy,
  canUndo,
  canRedo,
  onChange,
  onUndo,
  onRedo,
}: BlocksBuilderProps) {
  const rotKeepId = useId()
  const rotOrderId = useId()
  const rotFilterId = useId()
  const mixMethodId = useId()
  const mixNId = useId()
  const mixVolId = useId()
  const pairAId = useId()
  const pairBId = useId()
  const pairWinId = useId()
  const pairEntryId = useId()
  const pairExitId = useId()
  const pairLegId = useId()
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const shortToggleId = useId()
  const shortExitToggleId = useId()

  const [previewOpen, setPreviewOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const prevRebalanceBeforePairRef = useRef<BlockStrategy['rebalance'] | null>(null)

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isTextEditableTarget(e.target)) return
      if (!(e.ctrlKey || e.metaKey)) return
      const key = e.key.toLowerCase()
      if (key === 'z' && !e.shiftKey) {
        if (canUndo) {
          e.preventDefault()
          onUndo()
        }
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        if (canRedo) {
          e.preventDefault()
          onRedo()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [canUndo, canRedo, onUndo, onRedo])

  const summary = useMemo(() => describeBlocks(strategy), [strategy])
  const issues = useMemo(
    () => validateBlocks(strategy, selectedTickers),
    [strategy, selectedTickers]
  )
  const generatedScript = useMemo(() => compileBlocks(strategy), [strategy])

  const rotIssues = issues.filter((i) => i.id === 'rotation')
  const mixIssues = issues.filter((i) => i.id === 'mix')
  const pairIssues = issues.filter((i) => i.id === 'pair')
  const generalIssues = issues.filter((i) => i.id === 'strategy')
  const pairCfg = strategy.pair ?? DEFAULT_PAIR_CONFIG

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
            disabled={!canUndo}
            title="Undo (Ctrl/⌘+Z)"
            onClick={onUndo}
          >
            Undo
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={!canRedo}
            title="Redo (Ctrl/⌘+Shift+Z)"
            onClick={onRedo}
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
                let nextPair = strategy.pair ?? { ...DEFAULT_PAIR_CONFIG }
                if (card.id === 'pair' && selectedTickers.length >= 2) {
                  const hasA = selectedTickers.includes(nextPair.assetA)
                  const hasB = selectedTickers.includes(nextPair.assetB)
                  if (!hasA || !hasB || nextPair.assetA === nextPair.assetB) {
                    nextPair = {
                      ...nextPair,
                      assetA: selectedTickers[0],
                      assetB: selectedTickers[1],
                    }
                  }
                }
                let nextRebalance: BlockStrategy['rebalance']
                if (card.id === 'pair') {
                  prevRebalanceBeforePairRef.current = strategy.rebalance
                  nextRebalance = strategy.rebalance
                } else if (strategy.style === 'pair') {
                  const saved = prevRebalanceBeforePairRef.current
                  prevRebalanceBeforePairRef.current = null
                  if (saved !== null) {
                    nextRebalance =
                      card.id === 'rules' ? saved : saved === 'signal' ? 'monthly' : saved
                  } else {
                    nextRebalance = card.id === 'rules' ? 'signal' : 'monthly'
                  }
                } else {
                  nextRebalance =
                    card.id === 'rules'
                      ? 'signal'
                      : strategy.rebalance === 'signal'
                        ? 'monthly'
                        : strategy.rebalance
                }
                onChange({
                  ...strategy,
                  style: card.id,
                  pair: nextPair,
                  rebalance: nextRebalance,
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
              onChange={(enter) => onChange({ ...strategy, enter })}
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
                  onClick={() => onChange({ ...strategy, exit: null })}
                >
                  When entry ends
                </button>
                <button
                  type="button"
                  className={strategy.exit !== null ? 'segmented-btn is-active' : 'segmented-btn'}
                  aria-pressed={strategy.exit !== null}
                  onClick={() =>
                    onChange({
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
                onChange={(exit) => onChange({ ...strategy, exit })}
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
                  onChange({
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
                    onChange({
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
                      onChange({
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
                      onChange({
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
                  onChange({ ...strategy, rotation: { ...strategy.rotation, score } })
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
                    onChange({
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
                <NumberField
                  id={rotKeepId}
                  className="bt-input bt-input--num mono"
                  value={strategy.rotation.keep}
                  min={1}
                  max={50}
                  step={1}
                  whole
                  clamp={false}
                  onCommit={(keep) =>
                    onChange({ ...strategy, rotation: { ...strategy.rotation, keep } })
                  }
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
                  onChange({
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
                  onChange({ ...strategy, rotation: { ...strategy.rotation, onlyIf } })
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
                onChange={(e) => {
                  const nextMethod = e.target.value as BlockStrategy['mix']['method']
                  let nextWeights = strategy.mix.weights ?? {}
                  if (
                    nextMethod === 'own_weights' &&
                    Object.keys(nextWeights).length === 0 &&
                    selectedTickers.length > 0
                  ) {
                    const even = Math.floor(100 / selectedTickers.length)
                    const populated: Record<string, number> = {}
                    selectedTickers.forEach((t, idx) => {
                      populated[t] =
                        idx === 0 ? 100 - even * (selectedTickers.length - 1) : even
                    })
                    nextWeights = populated
                  }
                  onChange({
                    ...strategy,
                    mix: {
                      ...strategy.mix,
                      method: nextMethod,
                      weights: nextWeights,
                    },
                  })
                }}
              >
                <option value="equal">Equal weights</option>
                <option value="inverse_volatility">Inverse volatility</option>
                <option value="fixed_volatility">Fixed volatility target</option>
                <option value="own_weights">Own weights</option>
              </select>
            </div>

            {strategy.mix.method === 'inverse_volatility' ||
            strategy.mix.method === 'fixed_volatility' ? (
              <div className="bt-field">
                <label htmlFor={mixNId} className="bt-label">
                  Volatility window (bars)
                </label>
                <NumberField
                  id={mixNId}
                  className="bt-input bt-input--num mono"
                  value={strategy.mix.n}
                  min={2}
                  max={2000}
                  step={5}
                  whole
                  clamp={false}
                  onCommit={(n) => onChange({ ...strategy, mix: { ...strategy.mix, n } })}
                />
              </div>
            ) : null}

            {strategy.mix.method === 'fixed_volatility' ? (
              <div className="bt-field">
                <label htmlFor={mixVolId} className="bt-label">
                  Target yearly volatility (%)
                </label>
                <NumberField
                  id={mixVolId}
                  className="bt-input bt-input--num mono"
                  value={Number((strategy.mix.volatility * 100).toFixed(2))}
                  min={1}
                  max={500}
                  step={1}
                  clamp={false}
                  onCommit={(v) =>
                    onChange({ ...strategy, mix: { ...strategy.mix, volatility: v / 100 } })
                  }
                />
              </div>
            ) : null}
          </div>

          {strategy.mix.method === 'own_weights' ? (
            <div className="bt-own-weights">
              <div className="bt-own-weights-head">
                <span className="bt-label">Target weight per asset (%)</span>
                <span className="bt-own-weights-total mono">
                  Total:{' '}
                  {Number(
                    Array.from(
                      new Set([...selectedTickers, ...Object.keys(strategy.mix.weights ?? {})])
                    )
                      .reduce((sum, t) => sum + (strategy.mix.weights?.[t] ?? 0), 0)
                      .toFixed(1)
                  )}
                  %
                </span>
              </div>
              <div className="bt-own-weights-grid">
                {Array.from(
                  new Set([...selectedTickers, ...Object.keys(strategy.mix.weights ?? {})])
                ).map((ticker) => (
                  <div key={ticker} className="bt-own-weight-row">
                    <label
                      htmlFor={`${mixMethodId}-w-${ticker}`}
                      className="bt-label mono"
                    >
                      {ticker}
                    </label>
                    <div className="bt-inline-num-wrap">
                      <NumberField
                        id={`${mixMethodId}-w-${ticker}`}
                        className="bt-input bt-input--num mono"
                        value={strategy.mix.weights?.[ticker] ?? 0}
                        min={0}
                        max={500}
                        step={5}
                        clamp={false}
                        onCommit={(val) =>
                          onChange({
                            ...strategy,
                            mix: {
                              ...strategy.mix,
                              weights: {
                                ...(strategy.mix.weights ?? {}),
                                [ticker]: val,
                              },
                            },
                          })
                        }
                      />
                      <span className="bt-inline-text">%</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {mixIssues.length > 0 ? (
            <ul className="bt-inline-errors" role="alert">
              {mixIssues.map((iss, idx) => (
                <li key={idx}>{iss.message}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {strategy.style === 'pair' ? (
        <section className="bt-builder-section">
          <h4 className="bt-builder-heading">Pair spread</h4>
          <p className="bt-field-note">
            Holds one asset long and the other short when their log price spread stretches.
            Requires Short positions enabled in Assumptions below.
          </p>
          <div className="bt-pair-grid">
            <div className="bt-field">
              <label htmlFor={pairAId} className="bt-label">
                Asset A
              </label>
              <select
                id={pairAId}
                className="bt-select mono"
                value={pairCfg.assetA}
                onChange={(e) =>
                  onChange({
                    ...strategy,
                    pair: { ...pairCfg, assetA: e.target.value },
                  })
                }
              >
                {!selectedTickers.includes(pairCfg.assetA) && pairCfg.assetA ? (
                  <option value={pairCfg.assetA}>
                    {pairCfg.assetA} (not selected)
                  </option>
                ) : null}
                {selectedTickers.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div className="bt-field">
              <label htmlFor={pairBId} className="bt-label">
                Asset B
              </label>
              <select
                id={pairBId}
                className="bt-select mono"
                value={pairCfg.assetB}
                onChange={(e) =>
                  onChange({
                    ...strategy,
                    pair: { ...pairCfg, assetB: e.target.value },
                  })
                }
              >
                {!selectedTickers.includes(pairCfg.assetB) && pairCfg.assetB ? (
                  <option value={pairCfg.assetB}>
                    {pairCfg.assetB} (not selected)
                  </option>
                ) : null}
                {selectedTickers.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div className="bt-field">
              <label htmlFor={pairWinId} className="bt-label">
                Spread window (bars)
              </label>
              <NumberField
                id={pairWinId}
                className="bt-input bt-input--num mono"
                value={pairCfg.window}
                min={5}
                max={2000}
                step={10}
                whole
                clamp={false}
                onCommit={(window) =>
                  onChange({ ...strategy, pair: { ...pairCfg, window } })
                }
              />
            </div>

            <div className="bt-field">
              <label htmlFor={pairEntryId} className="bt-label">
                Enter at z above
              </label>
              <NumberField
                id={pairEntryId}
                className="bt-input bt-input--num mono"
                value={pairCfg.entryZ}
                min={0.1}
                max={10}
                step={0.25}
                clamp={false}
                onCommit={(entryZ) =>
                  onChange({ ...strategy, pair: { ...pairCfg, entryZ } })
                }
              />
            </div>

            <div className="bt-field">
              <label htmlFor={pairExitId} className="bt-label">
                Exit at z below
              </label>
              <NumberField
                id={pairExitId}
                className="bt-input bt-input--num mono"
                value={pairCfg.exitZ}
                min={MIN_PAIR_EXIT_Z}
                max={10}
                step={0.1}
                clamp={false}
                onCommit={(exitZ) =>
                  onChange({ ...strategy, pair: { ...pairCfg, exitZ } })
                }
              />
            </div>

            <div className="bt-field">
              <label htmlFor={pairLegId} className="bt-label">
                Size per leg (%)
              </label>
              <NumberField
                id={pairLegId}
                className="bt-input bt-input--num mono"
                value={pairCfg.legPct}
                min={1}
                max={250}
                step={5}
                clamp={false}
                onCommit={(legPct) =>
                  onChange({ ...strategy, pair: { ...pairCfg, legPct } })
                }
              />
            </div>
          </div>

          {pairIssues.length > 0 ? (
            <ul className="bt-inline-errors" role="alert">
              {pairIssues.map((iss, idx) => (
                <li key={idx}>{iss.message}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      <SizingAndStops strategy={strategy} issues={issues} onChange={onChange} />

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
