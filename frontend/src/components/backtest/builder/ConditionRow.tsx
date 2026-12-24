import React, { useId } from 'react'
import type {
  BlockValidationIssue,
  Condition,
  Op,
  Operand,
} from '../../../utils/backtest/blocks.ts'
import {
  ALL_OPS,
  defaultCompanionOperand,
  isPercentOperand,
  OP_LABELS,
} from '../../../utils/backtest/blocksMeta.ts'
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
  const daysCheckId = useId()
  const daysInputId = useId()

  const ownIssues = issues.filter((i) => i.id === condition.id)
  const leftPercent = isPercentOperand(condition.left.kind)
  const rightPercent = isPercentOperand(condition.right.kind)

  const handleLeftChange = (nextLeft: Operand) => {
    if (nextLeft.kind !== condition.left.kind) {
      const companion = defaultCompanionOperand(nextLeft.kind, condition.op)
      onChange({ ...condition, left: nextLeft, right: companion })
      return
    }
    onChange({ ...condition, left: nextLeft })
  }

  const handleOpChange = (nextOp: Op) => {
    // If comparing RSI to a default 30/70 number, flip smoothly when direction flips.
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

        <OperandPicker
          operand={condition.right}
          label={`Condition ${index + 1} right value`}
          percentMode={condition.right.kind === 'number' && leftPercent}
          onChange={(nextRight) => onChange({ ...condition, right: nextRight })}
        />
      </div>

      <div className="bt-cond-footer">
        <div className="bt-cond-streak">
          <label htmlFor={daysCheckId} className="bt-mini-check">
            <input
              id={daysCheckId}
              type="checkbox"
              checked={holdEnabled}
              onChange={(e) =>
                onChange({
                  ...condition,
                  days: e.target.checked ? 3 : undefined,
                })
              }
            />
            <span>Must hold for multiple bars</span>
          </label>
          {holdEnabled ? (
            <label htmlFor={daysInputId} className="bt-inline-num-wrap">
              <input
                id={daysInputId}
                type="number"
                className="bt-input bt-input--compact mono"
                aria-label={`Condition ${index + 1} consecutive bars`}
                min={2}
                max={2000}
                step={1}
                value={condition.days ?? 3}
                onChange={(e) => {
                  const v = Number(e.target.value)
                  if (Number.isFinite(v)) {
                    onChange({ ...condition, days: Math.max(2, Math.round(v)) })
                  }
                }}
              />
              <span className="bt-inline-text">bars in a row</span>
            </label>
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
