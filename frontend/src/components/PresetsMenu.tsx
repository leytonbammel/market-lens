import React, { useEffect, useId, useRef, useState } from 'react'
import { useMarketStore } from '../store/useMarketStore.ts'
import { THEMED_PRESETS, ThemedPreset } from '../utils/presets.ts'

export default function PresetsMenu() {
  const [open, setOpen] = useState(false)
  const replaceTickers = useMarketStore((s) => s.replaceTickers)
  const wrapRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverId = useId()

  useEffect(() => {
    if (!open) return
    const onMouseDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        triggerRef.current?.focus()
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
    triggerRef.current?.focus()
  }

  return (
    <div ref={wrapRef} className="menu-wrap">
      <button
        ref={triggerRef}
        type="button"
        className="btn"
        aria-expanded={open}
        aria-controls={popoverId}
        onClick={() => setOpen((prev) => !prev)}
      >
        Presets
        <span aria-hidden="true">▾</span>
      </button>

      {open && (
        <div id={popoverId} className="menu-popover" aria-label="Asset presets">
          {THEMED_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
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
