import React from 'react'
import { useMarketStore } from '../store/useMarketStore.ts'

const WINDOW_OPTIONS = [30, 90, 180, 365] as const

export default function WindowSelector() {
  const windowDays = useMarketStore((s) => s.window)
  const setWindow = useMarketStore((s) => s.setWindow)

  return (
    <div className="control-group" role="group" aria-label="Rolling correlation window">
      <span className="control-label" id="window-selector-label">
        Window
      </span>
      <div className="segmented" role="group" aria-labelledby="window-selector-label">
        {WINDOW_OPTIONS.map((w) => {
          const active = windowDays === w
          return (
            <button
              key={w}
              type="button"
              className={active ? 'segmented-btn is-active' : 'segmented-btn'}
              aria-pressed={active}
              onClick={() => setWindow(w)}
            >
              {w}d
            </button>
          )
        })}
      </div>
    </div>
  )
}
