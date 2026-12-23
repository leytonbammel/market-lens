import React, { useId } from 'react'
import { useMarketStore } from '../store/useMarketStore.ts'

export default function PairSelectorBar() {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const focusPair = useMarketStore((s) => s.focusPair)
  const setFocusPair = useMarketStore((s) => s.setFocusPair)
  const swapFocusPair = useMarketStore((s) => s.swapFocusPair)
  const setActiveView = useMarketStore((s) => s.setActiveView)

  const selectAId = useId()
  const selectBId = useId()

  const handleSelectA = (nextA: string) => {
    if (!nextA) return
    const fallbackB =
      focusPair?.b && focusPair.b !== nextA
        ? focusPair.b
        : selectedTickers.find((t) => t !== nextA) ?? ''
    if (fallbackB && fallbackB !== nextA) {
      setFocusPair({ a: nextA, b: fallbackB })
    }
  }

  const handleSelectB = (nextB: string) => {
    if (!nextB) return
    const fallbackA =
      focusPair?.a && focusPair.a !== nextB
        ? focusPair.a
        : selectedTickers.find((t) => t !== nextB) ?? ''
    if (fallbackA && fallbackA !== nextB) {
      setFocusPair({ a: fallbackA, b: nextB })
    }
  }

  return (
    <div className="pair-selector-bar" role="region" aria-label="Active pair selection">
      <div className="pair-selector-controls">
        <span className="pair-selector-heading">Active Pair</span>

        <div className="pair-picker">
          <span className="pair-field">
            <label htmlFor={selectAId} className="control-label">
              Asset A
            </label>
            <select
              id={selectAId}
              className="select-input"
              value={focusPair?.a ?? ''}
              onChange={(e) => handleSelectA(e.target.value)}
            >
              <option value="">Select…</option>
              {selectedTickers.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </span>

          <button
            type="button"
            className="btn btn-sm"
            disabled={!focusPair}
            onClick={swapFocusPair}
            aria-label={
              focusPair
                ? `Swap ${focusPair.a} and ${focusPair.b}`
                : 'Swap asset A and asset B'
            }
            title="Swap A ↔ B (s)"
          >
            Swap A ↔ B
          </button>

          <span className="pair-field">
            <label htmlFor={selectBId} className="control-label">
              Asset B
            </label>
            <select
              id={selectBId}
              className="select-input"
              value={focusPair?.b ?? ''}
              onChange={(e) => handleSelectB(e.target.value)}
            >
              <option value="">Select…</option>
              {selectedTickers.map((t) => (
                <option key={t} value={t} disabled={t === focusPair?.a}>
                  {t}
                </option>
              ))}
            </select>
          </span>
        </div>
      </div>

      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => setActiveView('overview')}
      >
        ← Overview matrix
      </button>
    </div>
  )
}
