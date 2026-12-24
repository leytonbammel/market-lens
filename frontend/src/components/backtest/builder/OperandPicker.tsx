import React, { useId, useMemo } from 'react'
import { useMarketStore } from '../../../store/useMarketStore.ts'
import { canonicalTicker, FRED_SERIES } from '../../../utils/presets.ts'
import type { Operand, OperandKind } from '../../../utils/backtest/blocks.ts'
import {
  createDefaultOperand,
  OPERAND_GROUPS,
  OPERAND_META,
} from '../../../utils/backtest/blocksMeta.ts'
import NumberField from '../NumberField.tsx'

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
    if (!perAssetOnly && OPERAND_META[kind].supportsTicker && typeof operand.ticker === 'string') {
      fresh.ticker = operand.ticker
    }
    onChange(fresh)
  }

  const isOtherSeries = typeof operand.ticker === 'string'
  const showTickerToggle = !perAssetOnly && meta.supportsTicker

  const displayNumber =
    operand.kind === 'number' && percentMode
      ? Number(((operand.value ?? 0) * 100).toFixed(4))
      : (operand.value ?? meta.defaultValue ?? 0)

  const handleNumberCommit = (num: number) => {
    const nextVal = operand.kind === 'number' && percentMode ? num / 100 : num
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
            <NumberField
              id={windowId}
              ariaLabel={`${label} bars`}
              value={operand.n ?? meta.defaultN ?? meta.minWindow}
              min={meta.minWindow}
              max={2000}
              step={1}
              whole
              clamp={false}
              onCommit={(n) => onChange({ ...operand, n })}
            />
            <span className="bt-inline-text">bars</span>
          </label>
        ) : null}

        {meta.hasValue ? (
          <label htmlFor={valueId} className="bt-inline-num-wrap">
            {meta.valueLabel ? <span className="bt-inline-text">{meta.valueLabel}</span> : null}
            <NumberField
              id={valueId}
              ariaLabel={
                operand.kind === 'number'
                  ? percentMode
                    ? `${label} (%)`
                    : `${label} value`
                  : `${label} ${meta.valueLabel ?? 'value'}`
              }
              value={displayNumber}
              step={operand.kind === 'number' ? (percentMode ? 1 : 1) : 0.25}
              clamp={false}
              onCommit={handleNumberCommit}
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
              value={isOtherSeries ? 'other' : 'self'}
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

            {isOtherSeries ? (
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
