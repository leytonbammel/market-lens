import React, { useId, useMemo } from 'react'
import { useMarketStore } from '../../../store/useMarketStore.ts'
import { canonicalTicker, FRED_SERIES } from '../../../utils/presets.ts'
import type { Operand, OperandKind } from '../../../utils/backtest/blocks.ts'
import {
  createDefaultOperand,
  OPERAND_GROUPS,
  OPERAND_META,
} from '../../../utils/backtest/blocksMeta.ts'

export interface OperandPickerProps {
  operand: Operand
  label: string
  perAssetOnly?: boolean
  percentMode?: boolean
  onChange: (next: Operand) => void
}

const QUICK_TICKERS = ['SPY', 'QQQ', 'TLT', 'GLD', 'IWM', 'VTI', ...FRED_SERIES.map((f) => f.ticker)]

export default function OperandPicker({
  operand,
  label,
  perAssetOnly = false,
  percentMode = false,
  onChange,
}: OperandPickerProps) {
  const selectId = useId()
  const windowId = useId()
  const valueId = useId()
  const scopeId = useId()
  const tickerId = useId()
  const listId = useId()

  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const meta = OPERAND_META[operand.kind]

  const tickerSuggestions = useMemo(() => {
    return Array.from(new Set([...selectedTickers, ...QUICK_TICKERS]))
  }, [selectedTickers])

  const groupedKinds = useMemo(() => {
    return OPERAND_GROUPS.map((group) => ({
      group,
      items: Object.values(OPERAND_META).filter(
        (m) => m.group === group && (!perAssetOnly || m.canRank)
      ),
    })).filter((g) => g.items.length > 0)
  }, [perAssetOnly])

  const handleKindChange = (kind: OperandKind) => {
    const fresh = createDefaultOperand(kind)
    if (!perAssetOnly && OPERAND_META[kind].supportsTicker && operand.ticker) {
      fresh.ticker = operand.ticker
    }
    onChange(fresh)
  }

  const hasTicker = Boolean(operand.ticker && operand.ticker.trim())
  const showTickerToggle = !perAssetOnly && meta.supportsTicker

  const displayNumber =
    operand.kind === 'number' && percentMode
      ? Number(((operand.value ?? 0) * 100).toFixed(4))
      : (operand.value ?? meta.defaultValue ?? 0)

  const handleNumberChange = (raw: string) => {
    const parsed = Number(raw)
    if (!Number.isFinite(parsed)) return
    const nextVal = operand.kind === 'number' && percentMode ? parsed / 100 : parsed
    onChange({ ...operand, value: nextVal })
  }

  return (
    <div className="bt-operand">
      <div className="bt-operand-row">
        <select
          id={selectId}
          aria-label={label}
          className="bt-select bt-operand-select"
          value={operand.kind}
          title={meta.meaning}
          onChange={(e) => handleKindChange(e.target.value as OperandKind)}
        >
          {groupedKinds.map(({ group, items }) => (
            <optgroup key={group} label={group}>
              {items.map((item) => (
                <option key={item.kind} value={item.kind}>
                  {item.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>

        {meta.hasWindow ? (
          <label htmlFor={windowId} className="bt-inline-num-wrap">
            <span className="bt-inline-text">over</span>
            <input
              id={windowId}
              type="number"
              className="bt-input bt-input--compact mono"
              aria-label={`${label} bars`}
              min={meta.minWindow}
              max={2000}
              step={1}
              value={operand.n ?? meta.defaultN ?? meta.minWindow}
              onChange={(e) => {
                const v = Number(e.target.value)
                if (Number.isFinite(v)) onChange({ ...operand, n: Math.round(v) })
              }}
            />
            <span className="bt-inline-text">bars</span>
          </label>
        ) : null}

        {meta.hasValue ? (
          <label htmlFor={valueId} className="bt-inline-num-wrap">
            {meta.valueLabel ? <span className="bt-inline-text">{meta.valueLabel}</span> : null}
            <input
              id={valueId}
              type="number"
              className="bt-input bt-input--compact mono"
              aria-label={
                operand.kind === 'number'
                  ? percentMode
                    ? `${label} (%)`
                    : `${label} value`
                  : `${label} ${meta.valueLabel ?? 'value'}`
              }
              step={operand.kind === 'number' && !percentMode ? 'any' : 0.25}
              value={displayNumber}
              onChange={(e) => handleNumberChange(e.target.value)}
            />
            {operand.kind === 'number' && percentMode ? (
              <span className="bt-inline-text">%</span>
            ) : null}
          </label>
        ) : null}

        {showTickerToggle ? (
          <div className="bt-ticker-scope">
            <select
              id={scopeId}
              aria-label={`${label} series source`}
              className="bt-select bt-scope-select"
              value={hasTicker ? 'other' : 'self'}
              onChange={(e) => {
                if (e.target.value === 'self') {
                  onChange({ ...operand, ticker: null })
                } else {
                  onChange({ ...operand, ticker: operand.ticker || 'SPY' })
                }
              }}
            >
              <option value="self">of this asset</option>
              <option value="other">of another series</option>
            </select>

            {hasTicker ? (
              <>
                <input
                  id={tickerId}
                  type="text"
                  list={listId}
                  aria-label={`${label} ticker`}
                  className="bt-input bt-input--ticker mono"
                  placeholder="SPY or FRED:T10Y2Y"
                  value={operand.ticker ?? ''}
                  onChange={(e) =>
                    onChange({
                      ...operand,
                      ticker: e.target.value ? canonicalTicker(e.target.value) : '',
                    })
                  }
                />
                <datalist id={listId}>
                  {tickerSuggestions.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
      <span className="bt-operand-meaning">{meta.meaning}</span>
    </div>
  )
}
