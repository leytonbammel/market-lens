import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { fetchJobStatuses, postLoadAssets } from '../api/marketApi.ts'
import { DateRange } from '../utils/dates.ts'
import {
  findTickersNeedingLoad,
  isJobTerminal,
  isJobTimedOut,
  JOB_TIMEOUT_MS,
  mergeRequestedRange,
  POLL_INTERVAL_MS,
  TickerIngestionStatus,
} from '../utils/ingestion.ts'

const DATA_QUERY_KEYS = [
  ['correlationMatrix'],
  ['pairChart'],
  ['ccf'],
  ['cointegration'],
  ['rollingPair'],
  ['assetStats'],
] as const

export interface UseIngestionResult {
  statuses: Record<string, TickerIngestionStatus>
  retryTicker: (ticker: string) => void
  isAnyLoading: boolean
}

export function useIngestion(
  selectedTickers: string[],
  dateRange: DateRange
): UseIngestionResult {
  const queryClient = useQueryClient()
  const [statuses, setStatuses] = useState<Record<string, TickerIngestionStatus>>({})
  const requestedRangesRef = useRef<Record<string, DateRange>>({})
  const statusesRef = useRef<Record<string, TickerIngestionStatus>>({})
  statusesRef.current = statuses

  const invalidateDataQueries = useCallback(() => {
    for (const queryKey of DATA_QUERY_KEYS) {
      void queryClient.invalidateQueries({ queryKey: [...queryKey] })
    }
  }, [queryClient])

  const dispatchLoad = useCallback(
    async (tickersToLoad: string[], start: string, end: string) => {
      if (tickersToLoad.length === 0) return

      const previousRanges: Record<string, DateRange | undefined> = {}
      for (const ticker of tickersToLoad) {
        previousRanges[ticker] = requestedRangesRef.current[ticker]
        requestedRangesRef.current[ticker] = mergeRequestedRange(
          requestedRangesRef.current[ticker],
          start,
          end
        )
      }

      const startedAt = Date.now()
      setStatuses((prev) => {
        const next = { ...prev }
        for (const ticker of tickersToLoad) {
          next[ticker] = {
            state: 'pending',
            detail: null,
            jobId: null,
            startedAt,
          }
        }
        return next
      })

      try {
        const response = await postLoadAssets(tickersToLoad, start, end)
        const returnedTickers = new Set<string>()
        setStatuses((prev) => {
          const next = { ...prev }
          for (const job of response.jobs) {
            returnedTickers.add(job.ticker)
            const current = next[job.ticker]
            if (!current || current.startedAt === startedAt) {
              next[job.ticker] = {
                state: 'pending',
                detail: null,
                jobId: job.job_id,
                startedAt,
              }
            }
          }
          return next
        })

        for (const ticker of tickersToLoad) {
          if (!returnedTickers.has(ticker)) {
            if (previousRanges[ticker]) {
              requestedRangesRef.current[ticker] = previousRanges[ticker]!
            } else {
              delete requestedRangesRef.current[ticker]
            }
          }
        }
      } catch (err) {
        const detail =
          err instanceof Error ? err.message : 'Failed to enqueue ingestion job.'
        for (const ticker of tickersToLoad) {
          if (previousRanges[ticker]) {
            requestedRangesRef.current[ticker] = previousRanges[ticker]!
          } else {
            delete requestedRangesRef.current[ticker]
          }
        }
        setStatuses((prev) => {
          const next = { ...prev }
          for (const ticker of tickersToLoad) {
            const current = next[ticker]
            if (!current || current.startedAt === startedAt) {
              next[ticker] = {
                state: 'error',
                detail,
                jobId: null,
                startedAt,
              }
            }
          }
          return next
        })
      }
    },
    []
  )

  useEffect(() => {
    if (selectedTickers.length === 0) return
    const toLoad = findTickersNeedingLoad(
      selectedTickers,
      requestedRangesRef.current,
      dateRange.start,
      dateRange.end
    )
    if (toLoad.length > 0) {
      void dispatchLoad(toLoad, dateRange.start, dateRange.end)
    }
  }, [selectedTickers, dateRange.start, dateRange.end, dispatchLoad])

  const hasActiveJobs = Object.values(statuses).some(
    (entry) => entry.jobId !== null && !isJobTerminal(entry.state)
  )

  useEffect(() => {
    if (!hasActiveJobs) return

    let cancelled = false
    let inFlight = false

    const poll = async () => {
      if (cancelled || inFlight) return
      inFlight = true
      try {
        const now = Date.now()
        const snapshot = statusesRef.current
        const activeEntries: Array<{ ticker: string; status: TickerIngestionStatus }> = []
        const timedOutTickers: string[] = []

        for (const [ticker, entry] of Object.entries(snapshot)) {
          if (!entry.jobId || isJobTerminal(entry.state)) continue
          if (isJobTimedOut(entry.startedAt, now, JOB_TIMEOUT_MS)) {
            timedOutTickers.push(ticker)
          } else {
            activeEntries.push({ ticker, status: entry })
          }
        }

        if (timedOutTickers.length > 0) {
          for (const ticker of timedOutTickers) {
            delete requestedRangesRef.current[ticker]
          }
          setStatuses((prev) => {
            const next = { ...prev }
            for (const ticker of timedOutTickers) {
              const cur = next[ticker]
              if (cur && !isJobTerminal(cur.state)) {
                next[ticker] = {
                  ...cur,
                  state: 'error',
                  detail: 'Timed out after 90s waiting for data ingestion.',
                }
              }
            }
            return next
          })
        }

        if (activeEntries.length === 0) return

        const jobIdToTicker = new Map<string, string>()
        const ids: string[] = []
        for (const { ticker, status } of activeEntries) {
          if (status.jobId) {
            jobIdToTicker.set(status.jobId, ticker)
            ids.push(status.jobId)
          }
        }

        const results = await fetchJobStatuses(ids)
        if (cancelled) return

        const latestSnapshot = statusesRef.current
        const finishedTickers: string[] = []
        const erroredTickers: string[] = []

        for (const item of results) {
          const ticker = jobIdToTicker.get(item.job_id)
          if (!ticker) continue
          const current = latestSnapshot[ticker]
          if (!current || current.jobId !== item.job_id) continue
          if (!isJobTerminal(current.state) && isJobTerminal(item.state)) {
            finishedTickers.push(ticker)
            if (item.state === 'error') {
              erroredTickers.push(ticker)
            }
          }
        }

        for (const ticker of erroredTickers) {
          delete requestedRangesRef.current[ticker]
        }

        setStatuses((prev) => {
          let changed = false
          const next = { ...prev }
          for (const item of results) {
            const ticker = jobIdToTicker.get(item.job_id)
            if (!ticker) continue
            const current = next[ticker]
            if (!current || current.jobId !== item.job_id) continue

            if (current.state !== item.state || current.detail !== item.detail) {
              changed = true
              next[ticker] = {
                ...current,
                state: item.state,
                detail: item.detail,
              }
            }
          }
          return changed ? next : prev
        })

        if (finishedTickers.length > 0) {
          invalidateDataQueries()
        }
      } catch {
        // Transient polling error: keep polling until jobs finish or hit the 90s timeout
      } finally {
        inFlight = false
      }
    }

    const timer = window.setInterval(() => {
      void poll()
    }, POLL_INTERVAL_MS)

    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [hasActiveJobs, invalidateDataQueries])

  const retryTicker = useCallback(
    (ticker: string) => {
      delete requestedRangesRef.current[ticker]
      void dispatchLoad([ticker], dateRange.start, dateRange.end)
    },
    [dateRange.start, dateRange.end, dispatchLoad]
  )

  const isAnyLoading = selectedTickers.some((ticker) => {
    const entry = statuses[ticker]
    return Boolean(entry && !isJobTerminal(entry.state))
  })

  return { statuses, retryTicker, isAnyLoading }
}
