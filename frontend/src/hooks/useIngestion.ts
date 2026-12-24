import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { fetchJobStatuses, postLoadAssets } from '../api/marketApi.ts'
import { createCoalescer } from '../utils/coalesce.ts'
import type { DateRange } from '../utils/dates.ts'
import {
  applyLoadResponse,
  formatIngestionError,
  groupLoadBatches,
  INVALIDATE_INTERVAL_MS,
  isJobTerminal,
  isJobTimedOut,
  isJobUnsatisfied,
  JOB_TIMEOUT_MESSAGE,
  JOB_TIMEOUT_MS,
  POLL_INTERVAL_MS,
  POLL_REQUEST_TIMEOUT_MS,
  POST_TIMEOUT_MS,
  TickerIngestionStatus,
} from '../utils/ingestion.ts'
import { isCsvTicker, MAX_TICKERS } from '../utils/presets.ts'
import { cappedBackoffDelay, RequestTimeoutError, retryTransient } from '../utils/retry.ts'

const DATA_QUERY_KEYS = [
  ['correlationMatrix'],
  ['stressCorrelations'],
  ['portfolio'],
  ['weightPreset'],
  ['pairChart'],
  ['ccf'],
  ['cointegration'],
  ['rollingPair'],
  ['assetStats'],
  ['assetSeries'],
  ['backtestAssetPrice'],
  ['assetCoverage'],
  ['assetCurrencies'],
  ['leadLag'],
  ['pairScatter'],
  ['diversification'],
] as const

/** Refetch everything computed from stored prices. */
export function invalidateMarketData(queryClient: QueryClient): void {
  for (const queryKey of DATA_QUERY_KEYS) {
    void queryClient.invalidateQueries({ queryKey: [...queryKey] })
  }
}

export interface UseIngestionResult {
  statuses: Record<string, TickerIngestionStatus>
  retryTicker: (ticker: string) => void
  retryAllFailed: () => void
  isAnyLoading: boolean
}

export function useIngestion(
  selectedTickers: string[],
  dateRange: DateRange,
  /** More tickers to load, which are not part of the basket. */
  benchmarks: readonly (string | null)[] = []
): UseIngestionResult {
  const queryClient = useQueryClient()
  const extrasKey = Array.from(new Set(benchmarks.filter(Boolean))).join(',')
  const extras = useMemo(() => (extrasKey ? extrasKey.split(',') : []), [extrasKey])
  const [statuses, setStatuses] = useState<Record<string, TickerIngestionStatus>>({})
  const requestedRangesRef = useRef<Record<string, DateRange>>({})
  const statusesRef = useRef<Record<string, TickerIngestionStatus>>({})
  const postControllersRef = useRef<Map<string, AbortController>>(new Map())
  const wantedRef = useRef<ReadonlySet<string>>(new Set())
  statusesRef.current = statuses
  wantedRef.current = new Set([...selectedTickers, ...extras])

  useEffect(() => {
    const controllers = postControllersRef.current
    const ranges = requestedRangesRef.current
    return () => {
      for (const [ticker, ctrl] of controllers) {
        ctrl.abort()
        // StrictMode and Fast Refresh run the effects again with these same refs, and must
        // not take an aborted request for a loaded range.
        delete ranges[ticker]
      }
      controllers.clear()
    }
  }, [])

  // Every invalidation recomputes all analytics, so jobs that finish close together share one.
  const invalidation = useMemo(
    () =>
      createCoalescer(() => invalidateMarketData(queryClient), INVALIDATE_INTERVAL_MS),
    [queryClient]
  )
  useEffect(() => () => invalidation.cancel(), [invalidation])

  const dispatchBatch = useCallback(
    async (requested: string[], start: string, end: string, force = false) => {
      const tickersToLoad = requested.filter((ticker) => !isCsvTicker(ticker))
      if (tickersToLoad.length === 0) return

      const previousRanges: Record<string, DateRange | undefined> = {}
      for (const ticker of tickersToLoad) {
        previousRanges[ticker] = requestedRangesRef.current[ticker]
        requestedRangesRef.current[ticker] = { start, end }
      }

      const startedAt = Date.now()
      const controller = new AbortController()
      let hadTransientRetry = false

      for (const ticker of tickersToLoad) {
        const prevCtrl = postControllersRef.current.get(ticker)
        postControllersRef.current.set(ticker, controller)
        if (
          prevCtrl &&
          prevCtrl !== controller &&
          !Array.from(postControllersRef.current.values()).includes(prevCtrl)
        ) {
          prevCtrl.abort()
        }
      }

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

      // StrictMode undoes its first run of the effects at once. Sending that run's request
      // would queue every job twice, as aborting does not stop the server.
      await Promise.resolve()
      if (controller.signal.aborted) return

      let active = tickersToLoad
      /** Leave out tickers that newer requests own or that nothing shows any more. */
      const pruneActive = () => {
        const owned = active.filter((t) => postControllersRef.current.get(t) === controller)
        const dropped = owned.filter((t) => !wantedRef.current.has(t))
        active = owned.filter((t) => wantedRef.current.has(t))
        for (const ticker of dropped) {
          postControllersRef.current.delete(ticker)
          delete requestedRangesRef.current[ticker] // so that adding it again loads it
        }
        if (dropped.length > 0) {
          setStatuses((prev) => {
            const next = { ...prev }
            for (const ticker of dropped) {
              if (next[ticker]?.startedAt === startedAt) delete next[ticker]
            }
            return next
          })
        }
        if (active.length === 0) controller.abort()
      }

      try {
        const response = await retryTransient(
          async () => {
            const attemptCtrl = new AbortController()
            const onOuterAbort = () => attemptCtrl.abort()
            if (controller.signal.aborted) {
              attemptCtrl.abort()
            } else {
              controller.signal.addEventListener('abort', onOuterAbort, { once: true })
            }
            const attemptTimeoutId = window.setTimeout(
              () => attemptCtrl.abort(),
              POST_TIMEOUT_MS
            )
            try {
              return await postLoadAssets(active, start, end, attemptCtrl.signal, force)
            } catch (err) {
              // A per-attempt timeout: the outer signal is still active.
              if (
                !controller.signal.aborted &&
                err &&
                typeof err === 'object' &&
                (err as { name?: unknown }).name === 'AbortError'
              ) {
                throw new RequestTimeoutError()
              }
              throw err
            } finally {
              window.clearTimeout(attemptTimeoutId)
              controller.signal.removeEventListener('abort', onOuterAbort)
            }
          },
          controller.signal,
          (attempt) => cappedBackoffDelay(attempt),
          () => {
            pruneActive()
            return active.length > 0
          },
          (_attempt, _delayMs, err) => {
            hadTransientRetry = true
            const detail = formatIngestionError(err)
            setStatuses((prev) => {
              let changed = false
              const next = { ...prev }
              for (const ticker of active) {
                if (postControllersRef.current.get(ticker) !== controller) continue
                const current = next[ticker]
                if (
                  current &&
                  current.startedAt === startedAt &&
                  !isJobTerminal(current.state) &&
                  (current.state !== 'retrying' || current.detail !== detail)
                ) {
                  changed = true
                  next[ticker] = {
                    ...current,
                    state: 'retrying',
                    detail,
                  }
                }
              }
              return changed ? next : prev
            })
          }
        )
        if (controller.signal.aborted) return

        const returnedTickers = new Set(response.jobs.map((job) => job.ticker))
        const freshTickers = new Set(response.fresh ?? [])

        // Newer requests own the ranges of the others now.
        const settled = active.filter((t) => postControllersRef.current.get(t) === controller)
        for (const ticker of settled) {
          postControllersRef.current.delete(ticker)
          if (!returnedTickers.has(ticker) && !freshTickers.has(ticker)) {
            if (previousRanges[ticker]) {
              requestedRangesRef.current[ticker] = previousRanges[ticker]!
            } else {
              delete requestedRangesRef.current[ticker]
            }
          }
        }

        const recoveredAt = Date.now()
        setStatuses(
          (prev) => applyLoadResponse(prev, settled, response, startedAt, recoveredAt).next
        )
        if (hadTransientRetry) {
          invalidateMarketData(queryClient)
        }
      } catch (err) {
        pruneActive()
        // Aborted: unmounted, replaced or no longer wanted, so there is nothing to report.
        if (controller.signal.aborted) return
        const failed = active
        const detail = formatIngestionError(err)

        for (const ticker of failed) {
          postControllersRef.current.delete(ticker)
          if (previousRanges[ticker]) {
            requestedRangesRef.current[ticker] = previousRanges[ticker]!
          } else {
            delete requestedRangesRef.current[ticker]
          }
        }

        setStatuses((prev) => {
          const next = { ...prev }
          for (const ticker of failed) {
            const current = next[ticker]
            if (!current || (current.startedAt === startedAt && !isJobTerminal(current.state))) {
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
    [queryClient]
  )

  useEffect(() => {
    if (selectedTickers.length === 0) return
    const batches = groupLoadBatches(
      selectedTickers,
      requestedRangesRef.current,
      dateRange.start,
      dateRange.end
    )
    for (const batch of batches) {
      void dispatchBatch(batch.tickers, batch.start, batch.end)
    }
  }, [selectedTickers, dateRange.start, dateRange.end, dispatchBatch])

  // In its own request: the API limits the number of tickers in one.
  useEffect(() => {
    if (extras.length === 0) return
    const { start, end } = dateRange
    for (const batch of groupLoadBatches(extras, requestedRangesRef.current, start, end)) {
      // Benchmarks and exchange rates together can be more than one request may hold.
      for (let i = 0; i < batch.tickers.length; i += MAX_TICKERS) {
        void dispatchBatch(batch.tickers.slice(i, i + MAX_TICKERS), batch.start, batch.end)
      }
    }
  }, [extras, dateRange.start, dateRange.end, dispatchBatch])

  const hasNonTerminalJobs = Object.values(statuses).some(
    (entry) => !isJobTerminal(entry.state)
  )

  useEffect(() => {
    if (!hasNonTerminalJobs) {
      invalidation.flush() // the last job is done: show everything now
      return
    }

    let cancelled = false
    let inFlight = false
    let activePollController: AbortController | null = null

    const poll = async () => {
      if (cancelled) return

      // Always check job timeouts first — even if a GET is in flight or a POST has no jobId yet.
      const now = Date.now()
      const snapshot = statusesRef.current
      const timedOutTickers: string[] = []
      const pollableEntries: Array<{ ticker: string; jobId: string }> = []

      for (const [ticker, entry] of Object.entries(snapshot)) {
        if (isJobTerminal(entry.state)) continue
        if (entry.jobId && isJobTimedOut(entry.startedAt, now, JOB_TIMEOUT_MS)) {
          timedOutTickers.push(ticker)
        } else if (entry.jobId) {
          pollableEntries.push({ ticker, jobId: entry.jobId })
        }
      }

      if (timedOutTickers.length > 0) {
        for (const ticker of timedOutTickers) {
          delete requestedRangesRef.current[ticker]
          const postCtrl = postControllersRef.current.get(ticker)
          if (postCtrl) {
            postCtrl.abort()
            postControllersRef.current.delete(ticker)
          }
        }
        setStatuses((prev) => {
          let changed = false
          const next = { ...prev }
          for (const ticker of timedOutTickers) {
            const cur = next[ticker]
            if (cur && !isJobTerminal(cur.state)) {
              changed = true
              next[ticker] = {
                ...cur,
                state: 'error',
                detail: JOB_TIMEOUT_MESSAGE,
              }
            }
          }
          return changed ? next : prev
        })
      }

      if (inFlight || pollableEntries.length === 0) return

      inFlight = true
      const pollController = new AbortController()
      activePollController = pollController
      const pollTimeoutId = window.setTimeout(
        () => pollController.abort(),
        POLL_REQUEST_TIMEOUT_MS
      )

      try {
        const jobIdToTicker = new Map<string, string>()
        const ids: string[] = []
        for (const { ticker, jobId } of pollableEntries) {
          jobIdToTicker.set(jobId, ticker)
          ids.push(jobId)
        }

        const results = await fetchJobStatuses(ids, pollController.signal)
        if (cancelled) return

        const latestSnapshot = statusesRef.current
        let anyStored = false

        for (const item of results) {
          const ticker = jobIdToTicker.get(item.job_id)
          if (!ticker) continue
          const current = latestSnapshot[ticker]
          if (!current || current.jobId !== item.job_id) continue
          if (isJobTerminal(current.state) || !isJobTerminal(item.state)) continue
          if (isJobUnsatisfied(item.state)) {
            delete requestedRangesRef.current[ticker]
          } else {
            anyStored = true
          }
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

        if (anyStored) invalidation.request()
      } catch {
        // Transient polling error or per-request timeout: keep polling until the job times out
      } finally {
        window.clearTimeout(pollTimeoutId)
        if (activePollController === pollController) {
          activePollController = null
        }
        inFlight = false
      }
    }

    const timer = window.setInterval(() => {
      void poll()
    }, POLL_INTERVAL_MS)

    return () => {
      cancelled = true
      window.clearInterval(timer)
      if (activePollController) {
        activePollController.abort()
      }
    }
  }, [hasNonTerminalJobs, invalidation])

  const retryTicker = useCallback(
    (ticker: string) => {
      delete requestedRangesRef.current[ticker]
      void dispatchBatch([ticker], dateRange.start, dateRange.end, true)
    },
    [dateRange.start, dateRange.end, dispatchBatch]
  )

  const retryAllFailed = useCallback(() => {
    const wanted = [...selectedTickers, ...extras]
    const failed = wanted.filter((ticker) => statusesRef.current[ticker]?.state === 'error')
    if (failed.length === 0) return
    for (const ticker of failed) {
      delete requestedRangesRef.current[ticker]
    }
    // The API limits the number of tickers in one request.
    for (let i = 0; i < failed.length; i += MAX_TICKERS) {
      void dispatchBatch(failed.slice(i, i + MAX_TICKERS), dateRange.start, dateRange.end, true)
    }
  }, [selectedTickers, extras, dateRange.start, dateRange.end, dispatchBatch])

  const retryOnReconnect = useCallback(() => {
    const wanted = [...selectedTickers, ...extras]
    const toRetry = wanted.filter((ticker) => {
      const entry = statusesRef.current[ticker]
      return entry?.state === 'error' || (entry?.state === 'retrying' && entry.jobId === null)
    })
    if (toRetry.length === 0) return
    for (const ticker of toRetry) {
      delete requestedRangesRef.current[ticker]
    }
    for (let i = 0; i < toRetry.length; i += MAX_TICKERS) {
      void dispatchBatch(toRetry.slice(i, i + MAX_TICKERS), dateRange.start, dateRange.end, false)
    }
  }, [selectedTickers, extras, dateRange.start, dateRange.end, dispatchBatch])

  useEffect(() => {
    window.addEventListener('online', retryOnReconnect)
    return () => window.removeEventListener('online', retryOnReconnect)
  }, [retryOnReconnect])

  const isAnyLoading = selectedTickers.some((ticker) => {
    const entry = statuses[ticker]
    return Boolean(entry && !isJobTerminal(entry.state))
  })

  return { statuses, retryTicker, retryAllFailed, isAnyLoading }
}
