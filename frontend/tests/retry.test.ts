import { describe, expect, it, vi } from 'vitest'
import { fetchJobStatuses } from '../src/api/marketApi.ts'
import { isTransientError, retryTransient } from '../src/utils/retry.ts'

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
