import { describe, expect, it, vi } from 'vitest'
import { fetchJobStatuses } from '../src/api/marketApi.ts'
import {
  cappedBackoffDelay,
  isTransientError,
  RequestTimeoutError,
  retryTransient,
  shouldRetryQuery,
} from '../src/utils/retry.ts'

describe('retryTransient', () => {
  it('tries again while the server is unreachable or restarting', async () => {
    const task = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValue('ok')
    expect(await retryTransient(task, undefined, [0, 0])).toBe('ok')
    expect(task).toHaveBeenCalledTimes(3)
  })

  it('gives up after the last delay, on a refusal, and when aborted', async () => {
    const down = vi.fn().mockRejectedValue({ status: 503 })
    await expect(retryTransient(down, undefined, [0])).rejects.toEqual({ status: 503 })
    expect(down).toHaveBeenCalledTimes(2)

    const refused = vi.fn().mockRejectedValue({ status: 422 })
    await expect(retryTransient(refused, undefined, [0])).rejects.toEqual({ status: 422 })
    expect(refused).toHaveBeenCalledTimes(1)

    const controller = new AbortController()
    controller.abort()
    const aborted = vi.fn().mockRejectedValue({ status: 503 })
    await expect(retryTransient(aborted, controller.signal, [0])).rejects.toBeTruthy()
    expect(aborted).toHaveBeenCalledTimes(1)
    expect(isTransientError(new DOMException('x', 'AbortError'))).toBe(false)
  })
})

describe('retryTransient for a request that was replaced', () => {
  it('stops before the next attempt, even if replaced during the delay', async () => {
    const down = vi.fn().mockRejectedValue({ status: 503 })
    await expect(retryTransient(down, undefined, [0, 0], () => false)).rejects.toEqual({ status: 503 })
    expect(down).toHaveBeenCalledTimes(1)

    let wanted = true
    const later = vi.fn().mockRejectedValue({ status: 503 })
    const run = retryTransient(later, undefined, [5, 5], () => wanted)
    setTimeout(() => (wanted = false), 0)
    await expect(run).rejects.toEqual({ status: 503 })
    expect(later).toHaveBeenCalledTimes(1)
  })
})

describe('cappedBackoffDelay and unbounded transient retries', () => {
  it('doubles backoff up to the cap', () => {
    expect(cappedBackoffDelay(0)).toBe(1000)
    expect(cappedBackoffDelay(1)).toBe(2000)
    expect(cappedBackoffDelay(2)).toBe(4000)
    expect(cappedBackoffDelay(3)).toBe(8000)
    expect(cappedBackoffDelay(4)).toBe(16000)
    expect(cappedBackoffDelay(5)).toBe(30000)
    expect(cappedBackoffDelay(20)).toBe(30000)
  })

  it('keeps retrying transient errors with a schedule function and notifies onRetry', async () => {
    const task = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce({ status: 503 })
      .mockRejectedValueOnce({ status: 502 })
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue('recovered')
    const retries: number[] = []
    const result = await retryTransient(
      task,
      undefined,
      (attempt) => Math.min(2, attempt),
      () => true,
      (attempt) => retries.push(attempt)
    )
    expect(result).toBe('recovered')
    expect(task).toHaveBeenCalledTimes(5)
    expect(retries).toEqual([0, 1, 2, 3])
  })

  it('stops immediately when aborted during a long backoff wait', async () => {
    const controller = new AbortController()
    const down = vi.fn().mockRejectedValue({ status: 503 })
    const start = Date.now()
    const run = retryTransient(down, controller.signal, () => 60_000)
    setTimeout(() => controller.abort(), 10)
    await expect(run).rejects.toEqual({ status: 503 })
    expect(Date.now() - start).toBeLessThan(1000)
    expect(down).toHaveBeenCalledTimes(1)
  })
})

describe('failures that are not an outage', () => {
  it.each([
    ['HTTP 500', { status: 500 }],
    ['client timeout', new RequestTimeoutError()],
  ])('gives up on a repeated %s, whatever the schedule', async (_name, error) => {
    const task = vi.fn().mockRejectedValue(error)
    await expect(retryTransient(task, undefined, () => 0)).rejects.toBe(error)
    expect(task).toHaveBeenCalledTimes(3)
  })

  it('does not count the outage before them', async () => {
    const task = vi.fn()
    for (let i = 0; i < 6; i += 1) task.mockRejectedValueOnce({ status: 502 })
    task.mockRejectedValueOnce({ status: 500 }).mockResolvedValue('ok')
    expect(await retryTransient(task, undefined, () => 0)).toBe('ok')
  })

  it('applies the same limits to queries', () => {
    for (const status of [502, 503, 504]) expect(shouldRetryQuery(50, { status })).toBe(true)
    expect(shouldRetryQuery(50, new TypeError('Failed to fetch'))).toBe(true)
    expect(shouldRetryQuery(1, { status: 500 })).toBe(true)
    expect(shouldRetryQuery(2, { status: 500 })).toBe(false)
    expect(shouldRetryQuery(0, { status: 422 })).toBe(false)
  })
})

describe('fetchJobStatuses', () => {
  it('splits more jobs than one request may hold', async () => {
    const sizes: number[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      const ids = new URL(url, 'http://x').searchParams.get('ids')!.split(',')
      sizes.push(ids.length)
      return new Response(JSON.stringify(ids.map((job_id) => ({ job_id, state: 'ok', detail: null }))))
    })
    const ids = Array.from({ length: 75 }, (_, i) => `job${i}`)
    const out = await fetchJobStatuses(ids)
    vi.unstubAllGlobals()
    expect(sizes).toEqual([50, 25])
    expect(out.map((job) => job.job_id)).toEqual(ids)
  })
})
