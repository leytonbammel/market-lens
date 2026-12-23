import React, { useEffect, useId, useState } from 'react'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import { DATE_PRESETS, isCommitableDateRange, todayIso } from '../utils/dates.ts'

export default function DateRangePicker() {
  const datePreset = useMarketStore((s) => s.datePreset)
  const setDatePreset = useMarketStore((s) => s.setDatePreset)
  const setCustomDateRange = useMarketStore((s) => s.setCustomDateRange)
  const dateRange = useResolvedDateRange()

  const [draftStart, setDraftStart] = useState(dateRange.start)
  const [draftEnd, setDraftEnd] = useState(dateRange.end)

  const startId = useId()
  const endId = useId()
  const today = todayIso()

  useEffect(() => {
    setDraftStart(dateRange.start)
    setDraftEnd(dateRange.end)
  }, [dateRange.start, dateRange.end])

  const commitDraft = (nextStart: string, nextEnd: string) => {
    if (isCommitableDateRange(nextStart, nextEnd, today)) {
      if (nextStart !== dateRange.start || nextEnd !== dateRange.end) {
        setCustomDateRange({ start: nextStart, end: nextEnd })
      }
      return true
    }
    return false
  }

  const handleStartChange = (nextStart: string) => {
    setDraftStart(nextStart)
    commitDraft(nextStart, draftEnd)
  }

  const handleEndChange = (nextEnd: string) => {
    setDraftEnd(nextEnd)
    commitDraft(draftStart, nextEnd)
  }

  const handleBlur = () => {
    if (!commitDraft(draftStart, draftEnd)) {
      setDraftStart(dateRange.start)
      setDraftEnd(dateRange.end)
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      if (!commitDraft(draftStart, draftEnd)) {
        setDraftStart(dateRange.start)
        setDraftEnd(dateRange.end)
      }
    }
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
          value={draftStart}
          min="1900-01-01"
          max={draftEnd || today}
          onChange={(e) => handleStartChange(e.target.value)}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          className="date-input"
        />
        <label htmlFor={endId} className="control-label">
          To
        </label>
        <input
          id={endId}
          type="date"
          value={draftEnd}
          min={draftStart || '1900-01-01'}
          max={today}
          onChange={(e) => handleEndChange(e.target.value)}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          className="date-input"
        />
      </div>
    </div>
  )
}
