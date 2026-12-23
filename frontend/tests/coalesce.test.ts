import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCoalescer } from '../src/utils/coalesce.ts'

describe('createCoalescer', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('runs once per window however many requests arrive', () => {
    const run = vi.fn()
    const c = createCoalescer(run, 4000)
    c.request()
    vi.advanceTimersByTime(3000)
    c.request()
    expect(run).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(run).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(10_000)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('flushes pending work immediately and only once', () => {
    const run = vi.fn()
    const c = createCoalescer(run, 4000)
    c.flush()
    expect(run).not.toHaveBeenCalled()
    c.request()
    c.flush()
    expect(run).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(10_000)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('drops pending work on cancel', () => {
    const run = vi.fn()
    const c = createCoalescer(run, 4000)
    c.request()
    c.cancel()
    vi.advanceTimersByTime(10_000)
    expect(run).not.toHaveBeenCalled()
  })
})
