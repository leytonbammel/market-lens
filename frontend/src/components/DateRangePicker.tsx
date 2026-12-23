import React, { useId } from 'react'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import { DATE_PRESETS, todayIso } from '../utils/dates.ts'

export default function DateRangePicker() {
  const datePreset = useMarketStore((s) => s.datePreset)
  const setDatePreset = useMarketStore((s) => s.setDatePreset)
  const setCustomDateRange = useMarketStore((s) => s.setCustomDateRange)
  const dateRange = useResolvedDateRange()

  const startId = useId()
  const endId = useId()
  const today = todayIso()

  const handleStartChange = (nextStart: string) => {
    if (!nextStart) return
    const nextEnd = nextStart > dateRange.end ? nextStart : dateRange.end
    setCustomDateRange({ start: nextStart, end: nextEnd })
  }

  const handleEndChange = (nextEnd: string) => {
    if (!nextEnd) return
    const nextStart = nextEnd < dateRange.start ? nextEnd : dateRange.start
    setCustomDateRange({ start: nextStart, end: nextEnd })
  }

  return (
    <div className="control-group" role="group" aria-label="Date range">
      <div className="segmented" role="group" aria-label="Relative date presets">
        {DATE_PRESETS.map((preset) => {
          const active = datePreset === preset
          return (
            <button
              key={preset}
              type="button"
              className={active ? 'segmented-btn is-active' : 'segmented-btn'}
              aria-pressed={active}
              onClick={() => setDatePreset(preset)}
            >
              {preset}
            </button>
          )
        })}
      </div>

      <div className="date-inputs">
        <label htmlFor={startId} className="control-label">
          From
        </label>
        <input
          id={startId}
          type="date"
          value={dateRange.start}
          max={dateRange.end}
          onChange={(e) => handleStartChange(e.target.value)}
          className="date-input"
        />
        <label htmlFor={endId} className="control-label">
          To
        </label>
        <input
          id={endId}
          type="date"
          value={dateRange.end}
          min={dateRange.start}
          max={today}
          onChange={(e) => handleEndChange(e.target.value)}
          className="date-input"
        />
      </div>
    </div>
  )
}
