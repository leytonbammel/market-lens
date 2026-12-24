import React, { useId, useState } from 'react'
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

  const summary = formatAssumptionsSummary(settings, benchmark)

  const handlePercentChange = (
    key: 'fee' | 'slippage' | 'max_leverage' | 'borrow_rate' | 'holdout',
    raw: string
  ) => {
    const parsed = Number(raw)
    if (!Number.isFinite(parsed)) return
    onUpdateSettings({ [key]: parsed / 100 })
  }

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
            <div className="bt-field">
              <label htmlFor={`${baseId}-capital`} className="bt-label">
                Starting money
              </label>
              <input
                id={`${baseId}-capital`}
                type="number"
                className="bt-input mono"
                min={1}
                max={1e12}
                step={1000}
                value={settings.capital}
                onChange={(e) => {
                  const val = Number(e.target.value)
                  if (Number.isFinite(val) && val >= 1) onUpdateSettings({ capital: val })
                }}
              />
            </div>

            <div className="bt-field">
              <label htmlFor={`${baseId}-fee`} className="bt-label">
                Fee (%)
              </label>
              <input
                id={`${baseId}-fee`}
                type="number"
                className="bt-input mono"
                min={0}
                max={5}
                step={0.01}
                value={roundPct(settings.fee)}
                onChange={(e) => handlePercentChange('fee', e.target.value)}
              />
            </div>

            <div className="bt-field">
              <label htmlFor={`${baseId}-slip`} className="bt-label">
                Slippage (%)
              </label>
              <input
                id={`${baseId}-slip`}
                type="number"
                className="bt-input mono"
                min={0}
                max={5}
                step={0.01}
                value={roundPct(settings.slippage)}
                onChange={(e) => handlePercentChange('slippage', e.target.value)}
              />
            </div>

            <div className="bt-field">
              <label htmlFor={`${baseId}-fixed`} className="bt-label">
                Fixed fee per trade
              </label>
              <input
                id={`${baseId}-fixed`}
                type="number"
                className="bt-input mono"
                min={0}
                max={1e6}
                step={1}
                value={settings.fixed_fee}
                onChange={(e) => {
                  const val = Number(e.target.value)
                  if (Number.isFinite(val) && val >= 0) onUpdateSettings({ fixed_fee: val })
                }}
              />
            </div>

            <div className="bt-field">
              <label htmlFor={`${baseId}-fill`} className="bt-label">
                Fill timing
              </label>
              <select
                id={`${baseId}-fill`}
                className="bt-select"
                value={settings.fill}
                onChange={(e) =>
                  onUpdateSettings({ fill: (e.target.value === 'same' ? 'same' : 'next') as FillTiming })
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

            <div className="bt-field">
              <label htmlFor={`${baseId}-lev`} className="bt-label">
                Max exposure (%)
              </label>
              <input
                id={`${baseId}-lev`}
                type="number"
                className="bt-input mono"
                min={10}
                max={500}
                step={10}
                value={roundPct(settings.max_leverage, 1)}
                onChange={(e) => handlePercentChange('max_leverage', e.target.value)}
              />
            </div>

            <div className="bt-field">
              <label htmlFor={`${baseId}-borrow`} className="bt-label">
                Borrow rate (% / yr)
              </label>
              <input
                id={`${baseId}-borrow`}
                type="number"
                className="bt-input mono"
                min={0}
                max={100}
                step={0.5}
                value={roundPct(settings.borrow_rate, 2)}
                onChange={(e) => handlePercentChange('borrow_rate', e.target.value)}
              />
            </div>

            <div className="bt-field">
              <label htmlFor={`${baseId}-holdout`} className="bt-label">
                Out-of-sample share (%)
              </label>
              <input
                id={`${baseId}-holdout`}
                type="number"
                className="bt-input mono"
                min={0}
                max={80}
                step={5}
                value={roundPct(settings.holdout, 1)}
                onChange={(e) => handlePercentChange('holdout', e.target.value)}
              />
            </div>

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
