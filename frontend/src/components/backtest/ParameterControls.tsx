import React, { useId } from 'react'
import type { CheckParam } from '../../api/backtestApi.ts'

export interface ParameterControlsProps {
  params: readonly CheckParam[]
  values: Readonly<Record<string, number>>
  onChange: (name: string, value: number) => void
  onReset: () => void
}

export default function ParameterControls({
  params,
  values,
  onChange,
  onReset,
}: ParameterControlsProps) {
  const baseId = useId()

  if (params.length === 0) return null

  const hasCustom = params.some((p) => {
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
          Reset defaults
        </button>
      </div>

      <div className="bt-param-grid">
        {params.map((param, idx) => {
          const id = `${baseId}-p-${idx}`
          const current =
            values[param.name] !== undefined && Number.isFinite(values[param.name])
              ? values[param.name]
              : param.default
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

          const handleNumber = (raw: string) => {
            if (raw.trim() === '') return
            const parsed = Number(raw)
            if (!Number.isFinite(parsed)) return
            const clamped = hasRange
              ? Math.min(param.max!, Math.max(param.min!, parsed))
              : parsed
            onChange(param.name, param.whole ? Math.round(clamped) : clamped)
          }

          return (
            <div key={param.name} className="bt-param-row">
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
                    onChange={(e) => handleNumber(e.target.value)}
                  />
                ) : null}
                <input
                  id={id}
                  type="number"
                  className="bt-input bt-input--num mono"
                  min={param.min ?? undefined}
                  max={param.max ?? undefined}
                  step={step}
                  value={current}
                  onChange={(e) => handleNumber(e.target.value)}
                />
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
