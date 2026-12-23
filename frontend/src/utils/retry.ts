export const TRANSIENT_RETRY_DELAYS_MS = [1000, 3000] as const

/** The server is unreachable or restarting, so the same request may work in a moment. */
export function isTransientError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const { name, status } = error as { name?: unknown; status?: unknown }
  if (name === 'AbortError') return false
  if (typeof status === 'number') return status >= 500
  return error instanceof TypeError // what fetch throws when the connection fails
}

/**
 * Run `task`, trying again after each delay while it fails for a transient reason and
 * `isWanted` says that the result is still of use.
 */
export async function retryTransient<T>(
  task: () => Promise<T>,
  signal?: AbortSignal,
  delays: readonly number[] = TRANSIENT_RETRY_DELAYS_MS,
  isWanted: () => boolean = () => true
): Promise<T> {
  const isStopped = () => Boolean(signal?.aborted) || !isWanted()
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await task()
    } catch (error) {
      if (attempt >= delays.length || isStopped() || !isTransientError(error)) throw error
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]))
      if (isStopped()) throw error
    }
  }
}
