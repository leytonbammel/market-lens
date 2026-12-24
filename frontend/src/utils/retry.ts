export const TRANSIENT_RETRY_DELAYS_MS = [1000, 3000] as const
export const BACKOFF_BASE_MS = 1000
export const BACKOFF_MAX_MS = 30_000

export type RetrySchedule = readonly number[] | ((attempt: number) => number | null)

/** Capped exponential backoff: 1s, 2s, 4s, 8s, 16s, 30s, 30s, ... */
export function cappedBackoffDelay(
  attempt: number,
  baseMs = BACKOFF_BASE_MS,
  maxMs = BACKOFF_MAX_MS
): number {
  const safeAttempt = Math.max(0, Math.floor(attempt))
  return Math.min(maxMs, baseMs * 2 ** Math.min(safeAttempt, 10))
}

/** Retries for failures that may repeat forever, or whose request may have been carried out. */
export const MAX_FAULT_RETRIES = 2

const OUTAGE_STATUSES: readonly number[] = [502, 503, 504]

/** The client gave up waiting. The server may still be working on the request. */
export class RequestTimeoutError extends Error {
  constructor() {
    super('Request timed out while loading market data.')
    this.name = 'RequestTimeoutError'
  }
}

/** The server is unreachable or restarting, so the same request may work in a moment. */
export function isTransientError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const { name, status } = error as { name?: unknown; status?: unknown }
  if (name === 'AbortError') return false
  if (typeof status === 'number') return status >= 500
  // A TypeError is what fetch throws when the connection fails.
  return error instanceof TypeError || error instanceof RequestTimeoutError
}

/**
 * Nothing answered, or a proxy answered for a stopped server: this ends by itself, so it is
 * worth waiting for. Any other transient error may be a fault that never goes away.
 */
export function isOutageError(error: unknown): boolean {
  if (!isTransientError(error) || error instanceof RequestTimeoutError) return false
  const { status } = error as { status?: unknown }
  return typeof status !== 'number' || OUTAGE_STATUSES.includes(status)
}

/** React Query's `retry`: `failures` counts the ones before this error. */
export function shouldRetryQuery(failures: number, error: unknown): boolean {
  return isOutageError(error) || (isTransientError(error) && failures < MAX_FAULT_RETRIES)
}

function sleepWithAbort(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, delayMs)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Run `task`, trying again after each delay while it fails for a transient reason and
 * `isWanted` says that the result is still of use. Outages last as long as `delays` does;
 * other transient errors get at most MAX_FAULT_RETRIES.
 */
export async function retryTransient<T>(
  task: () => Promise<T>,
  signal?: AbortSignal,
  delays: RetrySchedule = TRANSIENT_RETRY_DELAYS_MS,
  isWanted: () => boolean = () => true,
  onRetry?: (attempt: number, delayMs: number, error: unknown) => void
): Promise<T> {
  const isStopped = () => Boolean(signal?.aborted) || !isWanted()
  let faults = 0
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await task()
    } catch (error) {
      if (!isOutageError(error)) faults += 1
      const delayMs =
        typeof delays === 'function'
          ? delays(attempt)
          : attempt < delays.length
            ? delays[attempt]
            : null
      if (delayMs === null || faults > MAX_FAULT_RETRIES || isStopped() || !isTransientError(error)) {
        throw error
      }
      onRetry?.(attempt, delayMs, error)
      await sleepWithAbort(delayMs, signal)
      if (isStopped()) throw error
    }
  }
}
