import React, { useId } from 'react'
import {
  defaultConditionTimes,
  MAX_CONDITION_TIMES,
  MIN_CONDITION_TIMES,
  supportsConditionTimes,
  type BlockValidationIssue,
  type Condition,
  type Op,
  type Operand,
} from '../../../utils/backtest/blocks.ts'
import {
  ALL_OPS,
  defaultCompanionOperand,
  isPercentOperand,
  OP_LABELS,
} from '../../../utils/backtest/blocksMeta.ts'
import NumberField from '../NumberField.tsx'
import OperandPicker from './OperandPicker.tsx'

export interface ConditionRowProps {
  condition: Condition
  index: number
  total: number
  canDelete: boolean
  issues: readonly BlockValidationIssue[]
  onChange: (next: Condition) => void
  onDuplicate: () => void
  onDelete: () => void
  onMoveUp: () => void
  onMoveDown: () => void
}

export default function ConditionRow({
  condition,
  index,
  total,
  canDelete,
  issues,
  onChange,
  onDuplicate,
  onDelete,
  onMoveUp,
  onMoveDown,
}: ConditionRowProps) {
  const opId = useId()
  const timesCheckId = useId()
  const timesInputId = useId()
  const daysCheckId = useId()
  const barsModeId = useId()
  const daysInputId = useId()

  const ownIssues = issues.filter((i) => i.id === condition.id)
  const leftPercent = isPercentOperand(condition.left.kind)
  const rightPercent = isPercentOperand(condition.right.kind)
  const timesAllowed = supportsConditionTimes(condition.right.kind)
  const timesEnabled = timesAllowed && condition.times !== undefined

  const withRight = (base: Condition, nextRight: Operand): Condition => {
    if (!supportsConditionTimes(nextRight.kind) && base.times !== undefined) {
      const { times: _drop, ...rest } = base
      return { ...rest, right: nextRight }
    }
    return { ...base, right: nextRight }
  }

  const handleLeftChange = (nextLeft: Operand) => {
    if (nextLeft.kind !== condition.left.kind) {
      const companion = defaultCompanionOperand(nextLeft.kind, condition.op)
      onChange(withRight({ ...condition, left: nextLeft }, companion))
      return
    }
    onChange({ ...condition, left: nextLeft })
  }

  const handleRightChange = (nextRight: Operand) => {
    onChange(withRight(condition, nextRight))
  }

  const handleOpChange = (nextOp: Op) => {
    if (condition.left.kind === 'rsi' && condition.right.kind === 'number') {
      const v = condition.right.value
      const isLowOp = nextOp === '<' || nextOp === '<=' || nextOp === 'crosses_below'
      if (isLowOp && v === 70) {
        onChange({ ...condition, op: nextOp, right: { kind: 'number', value: 30 } })
        return
      }
      if (!isLowOp && v === 30) {
        onChange({ ...condition, op: nextOp, right: { kind: 'number', value: 70 } })
        return
      }
    }
    onChange({ ...condition, op: nextOp })
  }

  const holdEnabled = Boolean(condition.days && condition.days > 1)

  return (
    <div className={ownIssues.length > 0 ? 'bt-cond-row is-invalid' : 'bt-cond-row'}>
      <div className="bt-cond-sentence">
        <OperandPicker
          operand={condition.left}
          label={`Condition ${index + 1} left value`}
          percentMode={condition.left.kind === 'number' && rightPercent}
          onChange={handleLeftChange}
        />

        <div className="bt-cond-op-wrap">
          <select
            id={opId}
            aria-label={`Condition ${index + 1} comparison`}
            className="bt-select bt-op-select"
            value={condition.op}
            onChange={(e) => handleOpChange(e.target.value as Op)}
          >
            {ALL_OPS.map((op) => (
              <option key={op} value={op}>
                {OP_LABELS[op].label}
              </option>
            ))}
          </select>
        </div>

        {timesAllowed ? (
          <div className="bt-cond-times">
            <label htmlFor={timesCheckId} className="bt-mini-check">
              <input
                id={timesCheckId}
                type="checkbox"
                checked={timesEnabled}
                onChange={(e) => {
                  if (e.target.checked) {
                    onChange({
                      ...condition,
                      times: defaultConditionTimes(condition.right.kind),
                    })
                  } else {
                    const { times: _drop, ...rest } = condition
                    onChange(rest)
                  }
                }}
              />
              <span>Multiply</span>
            </label>
            {timesEnabled ? (
              <label htmlFor={timesInputId} className="bt-inline-num-wrap">
                <NumberField
                  id={timesInputId}
                  ariaLabel={`Condition ${index + 1} right multiple`}
                  value={condition.times ?? defaultConditionTimes(condition.right.kind)}
                  min={MIN_CONDITION_TIMES}
                  max={MAX_CONDITION_TIMES}
                  step={0.1}
                  clamp={false}
                  onCommit={(times) => onChange({ ...condition, times })}
                />
                <span className="bt-inline-text">×</span>
              </label>
            ) : null}
          </div>
        ) : null}

        <OperandPicker
          operand={condition.right}
          label={`Condition ${index + 1} right value`}
          percentMode={condition.right.kind === 'number' && leftPercent}
          onChange={handleRightChange}
        />
      </div>

      <div className="bt-cond-footer">
        <div className="bt-cond-streak">
          <label htmlFor={daysCheckId} className="bt-mini-check">
            <input
              id={daysCheckId}
              type="checkbox"
              checked={holdEnabled}
              onChange={(e) => {
                if (e.target.checked) {
                  onChange({ ...condition, days: 3 })
                } else {
                  const { days: _d, within: _w, ...rest } = condition
                  onChange(rest)
                }
              }}
            />
            <span>Over several bars</span>
          </label>
          {holdEnabled ? (
            <>
              <select
                id={barsModeId}
                aria-label={`Condition ${index + 1} multi-bar mode`}
                className="bt-select bt-bars-mode-select"
                value={condition.within ? 'any' : 'every'}
                onChange={(e) => {
                  if (e.target.value === 'any') {
                    onChange({ ...condition, within: true })
                  } else {
                    const { within: _w, ...rest } = condition
                    onChange(rest)
                  }
                }}
              >
                <option value="every">on every one of the last</option>
                <option value="any">on any of the last</option>
              </select>
              <label htmlFor={daysInputId} className="bt-inline-num-wrap">
                <NumberField
                  id={daysInputId}
                  ariaLabel={`Condition ${index + 1} bars`}
                  value={condition.days ?? 3}
                  min={2}
                  max={2000}
                  step={1}
                  whole
                  clamp={false}
                  onCommit={(days) => {
                    if (days > 1) {
                      onChange({ ...condition, days })
                    } else {
                      const { days: _d, within: _w, ...rest } = condition
                      onChange(rest)
                    }
                  }}
                />
                <span className="bt-inline-text">bars</span>
              </label>
            </>
          ) : null}
        </div>

        <div className="bt-item-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label={`Move condition ${index + 1} up`}
            disabled={index === 0}
            onClick={onMoveUp}
          >
            ↑
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label={`Move condition ${index + 1} down`}
            disabled={index === total - 1}
            onClick={onMoveDown}
          >
            ↓
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label={`Duplicate condition ${index + 1}`}
            onClick={onDuplicate}
          >
            Duplicate
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label={`Delete condition ${index + 1}`}
            disabled={!canDelete}
            onClick={onDelete}
          >
            Delete
          </button>
        </div>
      </div>

      {ownIssues.length > 0 ? (
        <ul className="bt-inline-errors" role="alert">
          {ownIssues.map((iss, idx) => (
            <li key={idx}>{iss.message}</li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
