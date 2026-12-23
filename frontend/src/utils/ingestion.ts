import type { DateRange } from './dates.ts'

export type JobState = 'pending' | 'running' | 'ok' | 'no_data' | 'error'

export interface TickerIngestionStatus {
  state: JobState
  detail: string | null
  jobId: string | null
  startedAt: number
}

export const POLL_INTERVAL_MS = 1500
export const JOB_TIMEOUT_MS = 90_000

export function isJobTerminal(state: JobState): boolean {
  return state === 'ok' || state === 'no_data' || state === 'error'
}

export function isJobTimedOut(
  startedAt: number,
  now: number,
  timeoutMs: number = JOB_TIMEOUT_MS
): boolean {
  return now - startedAt >= timeoutMs
}

export function needsLoadForRange(
  requested: DateRange | undefined,
  start: string,
  end: string
): boolean {
  if (!requested) return true
  return start < requested.start || end > requested.end
}

export function findTickersNeedingLoad(
  selectedTickers: string[],
  requestedRanges: Record<string, DateRange>,
  start: string,
  end: string
): string[] {
  return selectedTickers.filter((ticker) =>
    needsLoadForRange(requestedRanges[ticker], start, end)
  )
}

export function mergeRequestedRange(
  previous: DateRange | undefined,
  start: string,
  end: string
): DateRange {
  if (!previous) return { start, end }
  return {
    start: start < previous.start ? start : previous.start,
    end: end > previous.end ? end : previous.end,
  }
}
