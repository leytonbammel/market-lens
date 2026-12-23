import React, { useEffect, useId, useRef, useState } from 'react'
import { useMarketStore } from '../store/useMarketStore.ts'
import { THEMED_PRESETS, ThemedPreset } from '../utils/presets.ts'

export default function PresetsMenu() {
  const [open, setOpen] = useState(false)
  const replaceTickers = useMarketStore((s) => s.replaceTickers)
  const wrapRef = useRef<HTMLDivElement>(null)
  const menuId = useId()

  useEffect(() => {
    if (!open) return
    const onMouseDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const applyPreset = (preset: ThemedPreset) => {
    replaceTickers(preset.assets)
    setOpen(false)
  }

  return (
    <div ref={wrapRef} className="menu-wrap">
      <button
        type="button"
        className="btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((prev) => !prev)}
      >
        Presets
        <span aria-hidden="true">▾</span>
      </button>

      {open && (
        <div id={menuId} role="menu" aria-label="Asset presets" className="menu-popover">
          {THEMED_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => applyPreset(preset)}
            >
              <span className="menu-item-title">{preset.label}</span>
              <span className="menu-item-tickers">
                {preset.assets.map((a) => a.ticker).join(' · ')}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
