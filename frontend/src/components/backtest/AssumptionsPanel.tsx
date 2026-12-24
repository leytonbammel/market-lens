import React, { useEffect, useId, useState } from 'react'
import type { BacktestSettings, FillTiming } from '../../api/backtestApi.ts'
import { formatAssumptionsSummary } from '../../utils/backtest/results.ts'
import { COMMON_PORTFOLIO_BENCHMARKS } from '../../utils/portfolio.ts'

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

function DraftNumberField({
  id,
  label,
  value,
  min,
  max,
  onCommit,
}: {
  id: string
  label: string
  value: number
  min: number
  max: number
  onCommit: (next: number) => void
}) {
  const [draft, setDraft] = useState(String(value))

  useEffect(() => {
    setDraft(String(value))
  }, [value])

  const commit = () => {
    const trimmed = draft.trim()
    if (!trimmed) {
      setDraft(String(value))
      return
    }
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed)) {
      setDraft(String(value))
      return
    }
    const clamped = Math.min(max, Math.max(min, parsed))
    setDraft(String(clamped))
    onCommit(clamped)
  }

  return (
    <div className="bt-field">
      <label htmlFor={id} className="bt-label">
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        className="bt-input mono"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
          }
        }}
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
            <DraftNumberField
              id={`${baseId}-capital`}
              label="Starting money"
              value={settings.capital}
              min={1}
              max={1e12}
              onCommit={(val) => onUpdateSettings({ capital: val })}
            />

            <DraftNumberField
              id={`${baseId}-fee`}
              label="Fee (%)"
              value={roundPct(settings.fee)}
              min={0}
              max={5}
              onCommit={(val) => onUpdateSettings({ fee: val / 100 })}
            />

            <DraftNumberField
              id={`${baseId}-slip`}
              label="Slippage (%)"
              value={roundPct(settings.slippage)}
              min={0}
              max={5}
              onCommit={(val) => onUpdateSettings({ slippage: val / 100 })}
            />

            <DraftNumberField
              id={`${baseId}-fixed`}
              label="Fixed fee per trade"
              value={settings.fixed_fee}
              min={0}
              max={1e6}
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

            <DraftNumberField
              id={`${baseId}-lev`}
              label="Max exposure (%)"
              value={roundPct(settings.max_leverage, 1)}
              min={10}
              max={500}
              onCommit={(val) => onUpdateSettings({ max_leverage: val / 100 })}
            />

            <DraftNumberField
              id={`${baseId}-borrow`}
              label="Borrow rate (% / yr)"
              value={roundPct(settings.borrow_rate, 2)}
              min={0}
              max={100}
              onCommit={(val) => onUpdateSettings({ borrow_rate: val / 100 })}
            />

            <DraftNumberField
              id={`${baseId}-holdout`}
              label="Out-of-sample share (%)"
              value={roundPct(settings.holdout, 1)}
              min={0}
              max={80}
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
