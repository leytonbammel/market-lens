import type { DateRange } from './dates.ts'
import { isCsvTicker } from './presets.ts'

export type JobState = 'pending' | 'running' | 'retrying' | 'ok' | 'no_data' | 'error'

export interface TickerIngestionStatus {
  state: JobState
  detail: string | null
  jobId: string | null
  startedAt: number
}

export interface LoadBatch {
  tickers: string[]
  start: string
  end: string
}

export interface LoadResponsePartition {
  jobs: ReadonlyArray<{ ticker: string; job_id: string }>
  fresh?: readonly string[]
}

export interface ErrorSummaryItem {
  ticker: string
  detail: string | null
}

export const POLL_INTERVAL_MS = 1500
// Longer than the backend's slowest retry schedule (FRED: 3 retries, 60s apart).
export const JOB_TIMEOUT_MS = 300_000
export const JOB_TIMEOUT_MESSAGE = 'Timed out after 5 minutes waiting for data ingestion.'
export const INVALIDATE_INTERVAL_MS = 4000
export const POST_TIMEOUT_MS = 15_000
export const POLL_REQUEST_TIMEOUT_MS = 10_000

export function isJobTerminal(state: JobState): boolean {
  return state === 'ok' || state === 'no_data' || state === 'error'
}

/** Tickers with an unfinished job, plus finished ones while results are still being refetched. */
export function tickersAwaitingData(
  tickers: readonly string[],
  statuses: Readonly<Record<string, TickerIngestionStatus>>,
  refetching: boolean
): string[] {
  return tickers.filter((ticker) => {
    const state = statuses[ticker]?.state
    if (!state) return false
    return state === 'ok' ? refetching : !isJobTerminal(state)
  })
}

/** The job stored nothing, so its range must not count as loaded. */
export function isJobUnsatisfied(state: JobState): boolean {
  return state === 'no_data' || state === 'error'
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
  return selectedTickers.filter(
    (ticker) => !isCsvTicker(ticker) && needsLoadForRange(requestedRanges[ticker], start, end)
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

export function groupLoadBatches(
  selectedTickers: string[],
  requestedRanges: Record<string, DateRange>,
  start: string,
  end: string
): LoadBatch[] {
  const byKey = new Map<string, LoadBatch>()
  for (const ticker of selectedTickers) {
    if (isCsvTicker(ticker)) continue // the API refuses the whole batch
    if (!needsLoadForRange(requestedRanges[ticker], start, end)) continue
    const merged = mergeRequestedRange(requestedRanges[ticker], start, end)
    const key = `${merged.start}|${merged.end}`
    const existing = byKey.get(key)
    if (existing) {
      existing.tickers.push(ticker)
    } else {
      byKey.set(key, { tickers: [ticker], start: merged.start, end: merged.end })
    }
  }
  return Array.from(byKey.values())
}

/** Apply a POST /assets/load response: queued jobs stay pending, fresh tickers turn ok immediately. */
export function applyLoadResponse(
  prev: Readonly<Record<string, TickerIngestionStatus>>,
  requestedTickers: readonly string[],
  response: LoadResponsePartition,
  startedAt: number,
  jobStartedAt: number = startedAt
): {
  next: Record<string, TickerIngestionStatus>
  unhandledTickers: string[]
} {
  const next: Record<string, TickerIngestionStatus> = { ...prev }
  const jobByTicker = new Map<string, string>()
  for (const job of response.jobs) {
    jobByTicker.set(job.ticker, job.job_id)
  }
  const freshSet = new Set(response.fresh ?? [])
  const unhandledTickers: string[] = []

  for (const ticker of requestedTickers) {
    const current = next[ticker]
    const canUpdate = !current || (current.startedAt === startedAt && !isJobTerminal(current.state))
    const jobId = jobByTicker.get(ticker)

    if (jobId !== undefined) {
      if (canUpdate) {
        next[ticker] = {
          state: 'pending',
          detail: null,
          jobId,
          startedAt: jobStartedAt,
        }
      }
    } else if (freshSet.has(ticker)) {
      if (canUpdate) {
        next[ticker] = {
          state: 'ok',
          detail: null,
          jobId: null,
          startedAt: jobStartedAt,
        }
      }
    } else {
      unhandledTickers.push(ticker)
      if (current && current.startedAt === startedAt && !isJobTerminal(current.state)) {
        next[ticker] = {
          state: 'error',
          detail: 'No ingestion job was created for this ticker.',
          jobId: null,
          startedAt: jobStartedAt,
        }
      }
    }
  }

  return { next, unhandledTickers }
}

export function formatIngestionError(err: unknown): string {
  if (err && typeof err === 'object') {
    const maybe = err as { name?: unknown; status?: unknown; message?: unknown }
    if (maybe.name === 'AbortError') {
      return 'Request timed out while loading market data.'
    }
    if (typeof maybe.message === 'string' && maybe.message.includes('ALLOWED_HOSTS')) {
      return maybe.message // already says what to do
    }
    if (typeof maybe.status === 'number') {
      if (maybe.status >= 500) {
        return 'Market data service is temporarily unavailable.'
      }
      if (maybe.status === 429) {
        return 'Too many requests. Please wait a moment and try again.'
      }
      if (maybe.status === 422 || maybe.status === 400) {
        return 'Invalid ticker symbol or date range.'
      }
      if (maybe.status === 404) {
        return 'Market data endpoint is unavailable.'
      }
    }
    if (typeof maybe.message === 'string') {
      const msg = maybe.message.trim()
      if (/^HTTP 5\d\d\b/i.test(msg)) {
        return 'Market data service is temporarily unavailable.'
      }
      if (/^HTTP 429\b/i.test(msg)) {
        return 'Too many requests. Please wait a moment and try again.'
      }
      if (/^HTTP (400|422)\b/i.test(msg)) {
        return 'Invalid ticker symbol or date range.'
      }
      if (/failed to fetch|networkerror|load failed/i.test(msg)) {
        return 'Unable to reach the server. Check your connection and try again.'
      }
      if (/timed out|timeout/i.test(msg)) {
        return 'Request timed out while loading market data.'
      }
      if (/^HTTP \d+/i.test(msg)) {
        return 'Failed to load market data.'
      }
      if (msg.length > 0) return msg
    }
  }
  return 'Failed to load market data.'
}

export function summarizeIngestionErrors(items: ErrorSummaryItem[]): string | null {
  if (items.length === 0) return null
  const normalized = items.map((item) => ({
    ticker: item.ticker,
    reason: item.detail?.trim() || 'Failed to load market data.',
  }))

  if (normalized.length === 1) {
    return `${normalized[0].ticker} failed to load: ${normalized[0].reason}`
  }

  const uniqueReasons = Array.from(new Set(normalized.map((item) => item.reason)))
  if (uniqueReasons.length === 1) {
    return `${normalized.length} assets failed to load: ${uniqueReasons[0]}`
  }

  const tickersPreview = normalized.map((item) => item.ticker).join(', ')
  return `${normalized.length} assets failed to load (${tickersPreview}). Inspect individual chips for details.`
}
