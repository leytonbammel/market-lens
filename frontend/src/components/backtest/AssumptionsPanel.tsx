import React, { useEffect, useId, useState } from 'react'
import type { BacktestSettings, FillTiming } from '../../api/backtestApi.ts'
import { formatAssumptionsSummary } from '../../utils/backtest/results.ts'
import { COMMON_PORTFOLIO_BENCHMARKS } from '../../utils/portfolio.ts'
import NumberField from './NumberField.tsx'

export interface AssumptionsPanelProps {
  settings: BacktestSettings
  benchmark: string | null
  usesShort: boolean
  onUpdateSettings: (patch: Partial<BacktestSettings>) => void
  onChangeBenchmark: (ticker: string | null) => void
  onReset: () => void
}

function roundPct(fraction: number, decimals = 3): number {
  const factor = 10 ** decimals
  return Math.round(fraction * 100 * factor) / factor
}

function LabeledNumberField({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  onCommit,
}: {
  id: string
  label: string
  value: number
  min: number
  max: number
  step?: number
  onCommit: (next: number) => void
}) {
  return (
    <div className="bt-field">
      <label htmlFor={id} className="bt-label">
        {label}
      </label>
      <NumberField
        id={id}
        className="bt-input mono"
        value={value}
        min={min}
        max={max}
        step={step}
        onCommit={onCommit}
      />
    </div>
  )
}

export default function AssumptionsPanel({
  settings,
  benchmark,
  usesShort,
  onUpdateSettings,
  onChangeBenchmark,
  onReset,
}: AssumptionsPanelProps) {
  const [open, setOpen] = useState(false)
  const [benchDraft, setBenchDraft] = useState(benchmark ?? '')
  const baseId = useId()
  const panelId = `${baseId}-panel`
  const benchListId = `${baseId}-bench-list`

  useEffect(() => {
    setBenchDraft(benchmark ?? '')
  }, [benchmark])

  const summary = formatAssumptionsSummary(settings, benchmark)

  const commitBenchmark = (raw: string) => {
    const trimmed = raw.trim()
    if (!trimmed) {
      onChangeBenchmark(null)
      setBenchDraft('')
    } else {
      onChangeBenchmark(trimmed)
      setBenchDraft(trimmed.toUpperCase())
    }
  }

  return (
    <div className="bt-assumptions">
      <button
        type="button"
        className="bt-assumptions-toggle"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="bt-assumptions-title">Assumptions</span>
        {!open ? <span className="bt-assumptions-summary mono">{summary}</span> : null}
        <span className="bt-assumptions-chevron" aria-hidden="true">
          {open ? '▴' : '▾'}
        </span>
      </button>

      {usesShort && !settings.allow_short ? (
        <p className="bt-inline-warn" role="status">
          This script uses short positions, but Short positions is currently off.
        </p>
      ) : null}

      {open ? (
        <div id={panelId} className="bt-assumptions-body">
          <div className="bt-assumptions-grid">
            <LabeledNumberField
              id={`${baseId}-capital`}
              label="Starting money"
              value={settings.capital}
              min={1}
              max={1e12}
              step={1000}
              onCommit={(val) => onUpdateSettings({ capital: val })}
            />

            <LabeledNumberField
              id={`${baseId}-deposit`}
              label="Monthly deposit (0 = off)"
              value={settings.deposit}
              min={0}
              max={1e9}
              step={100}
              onCommit={(val) => onUpdateSettings({ deposit: val })}
            />

            <LabeledNumberField
              id={`${baseId}-fee`}
              label="Fee (%)"
              value={roundPct(settings.fee)}
              min={0}
              max={5}
              step={0.05}
              onCommit={(val) => onUpdateSettings({ fee: val / 100 })}
            />

            <LabeledNumberField
              id={`${baseId}-slip`}
              label="Slippage (%)"
              value={roundPct(settings.slippage)}
              min={0}
              max={5}
              step={0.05}
              onCommit={(val) => onUpdateSettings({ slippage: val / 100 })}
            />

            <LabeledNumberField
              id={`${baseId}-fixed`}
              label="Fixed fee per trade"
              value={settings.fixed_fee}
              min={0}
              max={1e6}
              step={1}
              onCommit={(val) => onUpdateSettings({ fixed_fee: val })}
            />

            <div className="bt-field">
              <label htmlFor={`${baseId}-fill`} className="bt-label">
                Fill timing
              </label>
              <select
                id={`${baseId}-fill`}
                className="bt-select"
                value={settings.fill}
                onChange={(e) =>
                  onUpdateSettings({
                    fill: (e.target.value === 'same' ? 'same' : 'next') as FillTiming,
                  })
                }
              >
                <option value="next">Next close (realistic)</option>
                <option value="same">Same close (optimistic)</option>
              </select>
              {settings.fill === 'same' ? (
                <span className="bt-field-note">
                  Optimistic: assumes entering or exiting at the exact close used to decide.
                </span>
              ) : null}
            </div>

            <LabeledNumberField
              id={`${baseId}-lev`}
              label="Max exposure (%)"
              value={roundPct(settings.max_leverage, 1)}
              min={10}
              max={500}
              step={10}
              onCommit={(val) => onUpdateSettings({ max_leverage: val / 100 })}
            />

            <LabeledNumberField
              id={`${baseId}-borrow`}
              label="Borrow rate (% / yr)"
              value={roundPct(settings.borrow_rate, 2)}
              min={0}
              max={100}
              step={0.5}
              onCommit={(val) => onUpdateSettings({ borrow_rate: val / 100 })}
            />

            <LabeledNumberField
              id={`${baseId}-holdout`}
              label="Out-of-sample share (%)"
              value={roundPct(settings.holdout, 1)}
              min={0}
              max={80}
              step={5}
              onCommit={(val) => onUpdateSettings({ holdout: val / 100 })}
            />

            <div className="bt-field">
              <label htmlFor={`${baseId}-bench`} className="bt-label">
                Benchmark ticker (blank for none)
              </label>
              <input
                id={`${baseId}-bench`}
                type="text"
                className="bt-input mono"
                list={benchListId}
                placeholder="None"
                value={benchDraft}
                onChange={(e) => setBenchDraft(e.target.value)}
                onBlur={() => commitBenchmark(benchDraft)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitBenchmark(benchDraft)
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    setBenchDraft(benchmark ?? '')
                  }
                }}
              />
              <datalist id={benchListId}>
                {COMMON_PORTFOLIO_BENCHMARKS.map((ticker) => (
                  <option key={ticker} value={ticker} />
                ))}
              </datalist>
            </div>

            <div className="bt-field bt-field--checkbox">
              <label htmlFor={`${baseId}-short`} className="bt-checkbox-label">
                <input
                  id={`${baseId}-short`}
                  type="checkbox"
                  checked={settings.allow_short}
                  onChange={(e) => onUpdateSettings({ allow_short: e.target.checked })}
                />
                <span>Allow short positions</span>
              </label>
              <span className="bt-field-note">
                Short positions borrow shares and pay the borrow rate.
              </span>
            </div>
          </div>

          <div className="bt-assumptions-footer">
            <button type="button" className="btn btn-ghost btn-sm" onClick={onReset}>
              Reset assumptions
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
