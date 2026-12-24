import React, { useEffect, useId, useState } from 'react'
import type { CheckParam } from '../../api/backtestApi.ts'

export interface ParameterControlsProps {
  params: readonly CheckParam[]
  values: Readonly<Record<string, number>>
  hasAdjustedSaved?: boolean
  onChange: (name: string, value: number) => void
  onReset: () => void
}

function ParamInputRow({
  id,
  param,
  current,
  onChange,
}: {
  id: string
  param: CheckParam
  current: number
  onChange: (name: string, value: number) => void
}) {
  const [draft, setDraft] = useState(String(current))

  useEffect(() => {
    setDraft(String(current))
  }, [current])

  const hasRange =
    param.min !== null &&
    param.max !== null &&
    Number.isFinite(param.min) &&
    Number.isFinite(param.max) &&
    param.max > param.min

  const step =
    param.step !== null && Number.isFinite(param.step) && param.step > 0
      ? param.step
      : param.whole
        ? 1
        : 'any'

  const commit = (raw: string) => {
    const trimmed = raw.trim()
    if (!trimmed) {
      setDraft(String(current))
      return
    }
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed)) {
      setDraft(String(current))
      return
    }
    let next = parsed
    if (param.min !== null && Number.isFinite(param.min)) next = Math.max(param.min, next)
    if (param.max !== null && Number.isFinite(param.max)) next = Math.min(param.max, next)
    if (param.whole) next = Math.round(next)
    setDraft(String(next))
    onChange(param.name, next)
  }

  return (
    <div className="bt-param-row">
      <label htmlFor={id} className="bt-param-label">
        <span>{param.name}</span>
        {hasRange ? (
          <span className="bt-param-bounds mono">
            {param.min}–{param.max}
          </span>
        ) : null}
      </label>

      <div className="bt-param-controls">
        {hasRange ? (
          <input
            type="range"
            className="bt-slider"
            aria-label={`${param.name} slider`}
            min={param.min!}
            max={param.max!}
            step={step === 'any' ? (param.max! - param.min!) / 100 : step}
            value={Math.min(param.max!, Math.max(param.min!, current))}
            onChange={(e) => commit(e.target.value)}
          />
        ) : null}
        <input
          id={id}
          type="text"
          inputMode="decimal"
          className="bt-input bt-input--num mono"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => commit(draft)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              commit(draft)
            }
          }}
        />
      </div>
    </div>
  )
}

export default function ParameterControls({
  params,
  values,
  hasAdjustedSaved = false,
  onChange,
  onReset,
}: ParameterControlsProps) {
  const baseId = useId()

  if (params.length === 0) return null

  const hasCustom =
    hasAdjustedSaved ||
    params.some((p) => {
      const current = values[p.name]
      return current !== undefined && current !== p.default
    })

  return (
    <div className="bt-params">
      <div className="bt-section-head">
        <h3 className="bt-section-title">Parameters</h3>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={!hasCustom}
          onClick={onReset}
        >
          Reset parameters
        </button>
      </div>

      <div className="bt-param-grid">
        {params.map((param, idx) => {
          const current =
            values[param.name] !== undefined && Number.isFinite(values[param.name])
              ? values[param.name]
              : param.default
          return (
            <ParamInputRow
              key={param.name}
              id={`${baseId}-p-${idx}`}
              param={param}
              current={current}
              onChange={onChange}
            />
          )
        })}
      </div>
    </div>
  )
}
