import React, { useId, useState } from 'react'
import type { CheckParam } from '../../api/backtestApi.ts'
import NumberField from './NumberField.tsx'

export interface ParameterControlsProps {
  params: readonly CheckParam[]
  values: Readonly<Record<string, number>>
  hasAdjustedSaved?: boolean
  percentParams?: ReadonlySet<string>
  disabled?: boolean
  onChange: (name: string, value: number) => void
  onReset: () => void
}

function ParamInputRow({
  id,
  param,
  current,
  isPercent,
  disabled,
  onChange,
}: {
  id: string
  param: CheckParam
  current: number
  isPercent: boolean
  disabled: boolean
  onChange: (name: string, value: number) => void
}) {
  const [dragging, setDragging] = useState(false)
  const scale = isPercent ? 100 : 1

  const hasRange =
    param.min !== null &&
    param.max !== null &&
    Number.isFinite(param.min) &&
    Number.isFinite(param.max) &&
    param.max > param.min

  const rawStep =
    param.step !== null && Number.isFinite(param.step) && param.step > 0
      ? param.step
      : param.whole
        ? 1
        : hasRange
          ? (param.max! - param.min!) / 100
          : 0.1

  const dispVal = Number((current * scale).toFixed(4))
  const dispMin = param.min !== null ? Number((param.min * scale).toFixed(4)) : undefined
  const dispMax = param.max !== null ? Number((param.max * scale).toFixed(4)) : undefined
  const dispStep = Number((rawStep * scale).toFixed(4)) || 1

  const commitDisp = (nextDisp: number) => {
    let raw = nextDisp / scale
    if (param.min !== null && Number.isFinite(param.min)) raw = Math.max(param.min, raw)
    if (param.max !== null && Number.isFinite(param.max)) raw = Math.min(param.max, raw)
    if (param.whole && !isPercent) raw = Math.round(raw)
    onChange(param.name, Number(raw.toFixed(6)))
  }

  const sliderDisabled = disabled && !dragging

  return (
    <div className="bt-param-row">
      <label htmlFor={id} className="bt-param-label">
        <span>
          {param.name}
          {isPercent ? ' (%)' : ''}
        </span>
        {hasRange ? (
          <span className="bt-param-bounds mono">
            {dispMin}–{dispMax}
            {isPercent ? '%' : ''}
          </span>
        ) : null}
      </label>

      <div className="bt-param-controls">
        {hasRange ? (
          <input
            type="range"
            className="bt-slider"
            aria-label={`${param.name} slider`}
            disabled={sliderDisabled}
            min={dispMin}
            max={dispMax}
            step={dispStep}
            value={Math.min(dispMax!, Math.max(dispMin!, dispVal))}
            onPointerDown={() => setDragging(true)}
            onPointerUp={() => setDragging(false)}
            onBlur={() => setDragging(false)}
            onChange={(e) => {
              const parsed = Number(e.target.value)
              if (Number.isFinite(parsed)) commitDisp(parsed)
            }}
          />
        ) : null}
        <NumberField
          id={id}
          className="bt-input bt-input--num mono"
          value={dispVal}
          min={dispMin}
          max={dispMax}
          step={dispStep}
          whole={param.whole && !isPercent}
          disabled={disabled}
          onCommit={commitDisp}
        />
      </div>
    </div>
  )
}

export default function ParameterControls({
  params,
  values,
  hasAdjustedSaved = false,
  percentParams,
  disabled = false,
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
          disabled={!hasCustom || disabled}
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
              isPercent={Boolean(percentParams?.has(param.name))}
              disabled={disabled}
              onChange={onChange}
            />
          )
        })}
      </div>
    </div>
  )
}
