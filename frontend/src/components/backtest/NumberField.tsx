import React, { useEffect, useState } from 'react'

export interface NumberFieldProps {
  id?: string
  value: number
  onCommit: (next: number) => void
  min?: number
  max?: number
  step?: number
  whole?: boolean
  clamp?: boolean
  disabled?: boolean
  className?: string
  ariaLabel?: string
  placeholder?: string
}

function formatDraft(val: number): string {
  if (!Number.isFinite(val)) return ''
  if (Object.is(val, -0)) return '0'
  return String(Number(val.toFixed(6)))
}

export default function NumberField({
  id,
  value,
  onCommit,
  min,
  max,
  step = 1,
  whole = false,
  clamp = true,
  disabled = false,
  className = 'bt-input bt-input--compact mono',
  ariaLabel,
  placeholder,
}: NumberFieldProps) {
  const [draft, setDraft] = useState(() => formatDraft(value))

  useEffect(() => {
    setDraft(formatDraft(value))
  }, [value])

  const normalize = (parsed: number): number => {
    let next = parsed
    if (whole) next = Math.round(next)
    if (clamp) {
      if (min !== undefined && Number.isFinite(min)) next = Math.max(min, next)
      if (max !== undefined && Number.isFinite(max)) next = Math.min(max, next)
    }
    return Number(next.toFixed(6))
  }

  const commitText = (raw: string) => {
    const trimmed = raw.trim()
    if (!trimmed) {
      setDraft(formatDraft(value))
      return
    }
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed)) {
      setDraft(formatDraft(value))
      return
    }
    const next = normalize(parsed)
    setDraft(formatDraft(next))
    if (next !== value) onCommit(next)
  }

  const stepBy = (direction: 1 | -1) => {
    const currentParsed = Number(draft.trim())
    const base = Number.isFinite(currentParsed) ? currentParsed : value
    const delta = (Number.isFinite(step) && step > 0 ? step : 1) * direction
    const next = normalize(base + delta)
    setDraft(formatDraft(next))
    if (next !== value) onCommit(next)
  }

  return (
    <input
      id={id}
      type="text"
      inputMode={whole ? 'numeric' : 'decimal'}
      className={className}
      aria-label={ariaLabel}
      placeholder={placeholder}
      disabled={disabled}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => commitText(draft)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          commitText(draft)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          setDraft(formatDraft(value))
        } else if (e.key === 'ArrowUp') {
          e.preventDefault()
          stepBy(1)
        } else if (e.key === 'ArrowDown') {
          e.preventDefault()
          stepBy(-1)
        }
      }}
    />
  )
}
