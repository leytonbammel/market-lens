import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import {
  DATE_PRESETS,
  EARLIEST_DATE,
  formatPresetLabel,
  isCommitableDateRange,
  todayIso,
} from '../utils/dates.ts'

const COMMIT_DELAY_MS = 500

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

  // Typing or spinning a date fires a change per step; only the settled value is loaded.
  const commitTimer = useRef<number | undefined>(undefined)
  const cancelCommit = useCallback(() => window.clearTimeout(commitTimer.current), [])
  useEffect(() => cancelCommit, [cancelCommit])

  useEffect(() => {
    cancelCommit()
    setDraftStart(dateRange.start)
    setDraftEnd(dateRange.end)
  }, [dateRange.start, dateRange.end, cancelCommit])

  const commitDraft = (nextStart: string, nextEnd: string) => {
    cancelCommit()
    if (isCommitableDateRange(nextStart, nextEnd, today)) {
      if (nextStart !== dateRange.start || nextEnd !== dateRange.end) {
        setCustomDateRange({ start: nextStart, end: nextEnd })
      }
      return true
    }
    return false
  }

  const scheduleCommit = (nextStart: string, nextEnd: string) => {
    cancelCommit()
    commitTimer.current = window.setTimeout(
      () => commitDraft(nextStart, nextEnd),
      COMMIT_DELAY_MS
    )
  }

  const handleStartChange = (nextStart: string) => {
    setDraftStart(nextStart)
    scheduleCommit(nextStart, draftEnd)
  }

  const handleEndChange = (nextEnd: string) => {
    setDraftEnd(nextEnd)
    scheduleCommit(draftStart, nextEnd)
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
              title={preset === 'MAX' ? 'As far back as each asset has data' : undefined}
              onClick={() => {
                cancelCommit()
                setDatePreset(preset)
              }}
            >
              {formatPresetLabel(preset)}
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
          min={EARLIEST_DATE}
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
          min={draftStart || EARLIEST_DATE}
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
