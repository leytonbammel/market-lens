import React from 'react'
import type {
  BlockValidationIssue,
  Condition,
  Group,
} from '../../../utils/backtest/blocks.ts'
import {
  createDefaultCondition,
  createDefaultGroup,
  nextBlockId,
} from '../../../utils/backtest/blocksMeta.ts'
import ConditionRow from './ConditionRow.tsx'

export interface ConditionGroupEditorProps {
  group: Group
  depth: number
  title?: string
  issues: readonly BlockValidationIssue[]
  index?: number
  total?: number
  onChange: (next: Group) => void
  onDuplicate?: () => void
  onDelete?: () => void
  onMoveUp?: () => void
  onMoveDown?: () => void
}

function cloneWithFreshIds(item: Condition | Group): Condition | Group {
  if (item.type === 'condition') {
    return {
      ...item,
      id: nextBlockId('cond'),
      left: { ...item.left },
      right: { ...item.right },
    }
  }
  return {
    ...item,
    id: nextBlockId('grp'),
    items: item.items.map(cloneWithFreshIds),
  }
}

export default function ConditionGroupEditor({
  group,
  depth,
  title,
  issues,
  index = 0,
  total = 1,
  onChange,
  onDuplicate,
  onDelete,
  onMoveUp,
  onMoveDown,
}: ConditionGroupEditorProps) {
  const ownIssues = issues.filter((i) => i.id === group.id)
  const mode: 'all' | 'any' | 'none' = group.negate ? 'none' : group.join

  const setMode = (nextMode: 'all' | 'any' | 'none') => {
    if (nextMode === 'none') {
      onChange({ ...group, join: 'any', negate: true })
    } else {
      onChange({ ...group, join: nextMode, negate: undefined })
    }
  }

  const updateItem = (idx: number, nextItem: Condition | Group) => {
    const items = [...group.items]
    items[idx] = nextItem
    onChange({ ...group, items })
  }

  const duplicateItem = (idx: number) => {
    const items = [...group.items]
    items.splice(idx + 1, 0, cloneWithFreshIds(items[idx]))
    onChange({ ...group, items })
  }

  const deleteItem = (idx: number) => {
    const items = group.items.filter((_, i) => i !== idx)
    onChange({ ...group, items })
  }

  const moveItem = (idx: number, delta: -1 | 1) => {
    const target = idx + delta
    if (target < 0 || target >= group.items.length) return
    const items = [...group.items]
    const [picked] = items.splice(idx, 1)
    items.splice(target, 0, picked)
    onChange({ ...group, items })
  }

  const addCondition = () => {
    onChange({ ...group, items: [...group.items, createDefaultCondition()] })
  }

  const addSubGroup = () => {
    if (depth >= 3) return
    onChange({ ...group, items: [...group.items, createDefaultGroup()] })
  }

  return (
    <div
      className={`bt-group bt-group--depth-${Math.min(3, depth)}${ownIssues.length > 0 ? ' is-invalid' : ''}`}
    >
      <div className="bt-group-head">
        <div className="bt-group-controls">
          {title ? <span className="bt-group-title">{title}</span> : null}
          <div className="segmented" role="group" aria-label="Match all, any, or none of conditions">
            <button
              type="button"
              className={mode === 'all' ? 'segmented-btn is-active' : 'segmented-btn'}
              aria-pressed={mode === 'all'}
              onClick={() => setMode('all')}
            >
              All of
            </button>
            <button
              type="button"
              className={mode === 'any' ? 'segmented-btn is-active' : 'segmented-btn'}
              aria-pressed={mode === 'any'}
              onClick={() => setMode('any')}
            >
              Any of
            </button>
            <button
              type="button"
              className={mode === 'none' ? 'segmented-btn is-active' : 'segmented-btn'}
              aria-pressed={mode === 'none'}
              onClick={() => setMode('none')}
            >
              None of
            </button>
          </div>
        </div>

        <div className="bt-item-actions">
          <button type="button" className="btn btn-sm" onClick={addCondition}>
            + Condition
          </button>
          {depth < 3 ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={addSubGroup}>
              + Group
            </button>
          ) : null}
          {depth > 1 ? (
            <>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-label="Move group up"
                disabled={index === 0}
                onClick={onMoveUp}
              >
                ↑
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-label="Move group down"
                disabled={index === total - 1}
                onClick={onMoveDown}
              >
                ↓
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-label="Duplicate group"
                onClick={onDuplicate}
              >
                Duplicate
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-label="Delete group"
                onClick={onDelete}
              >
                Delete
              </button>
            </>
          ) : null}
        </div>
      </div>

      {group.items.length === 0 ? (
        <p className="bt-empty-group">No conditions yet. Add a condition to complete this group.</p>
      ) : (
        <div className="bt-group-items">
          {group.items.map((item, idx) =>
            item.type === 'condition' ? (
              <ConditionRow
                key={item.id}
                condition={item}
                index={idx}
                total={group.items.length}
                canDelete={depth > 1 || group.items.length > 1}
                issues={issues}
                onChange={(next) => updateItem(idx, next)}
                onDuplicate={() => duplicateItem(idx)}
                onDelete={() => deleteItem(idx)}
                onMoveUp={() => moveItem(idx, -1)}
                onMoveDown={() => moveItem(idx, 1)}
              />
            ) : (
              <ConditionGroupEditor
                key={item.id}
                group={item}
                depth={depth + 1}
                issues={issues}
                index={idx}
                total={group.items.length}
                onChange={(next) => updateItem(idx, next)}
                onDuplicate={() => duplicateItem(idx)}
                onDelete={() => deleteItem(idx)}
                onMoveUp={() => moveItem(idx, -1)}
                onMoveDown={() => moveItem(idx, 1)}
              />
            )
          )}
        </div>
      )}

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
