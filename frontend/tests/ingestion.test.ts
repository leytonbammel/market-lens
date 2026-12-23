import { afterEach, describe, expect, it, vi } from 'vitest'
import { postLoadAssets } from '../src/api/marketApi.ts'
import type { JobState, TickerIngestionStatus } from '../src/utils/ingestion.ts'
import {
  applyLoadResponse,
  findTickersNeedingLoad,
  formatIngestionError,
  groupLoadBatches,
  isJobTerminal,
  isJobTimedOut,
  isJobUnsatisfied,
  JOB_TIMEOUT_MS,
  mergeRequestedRange,
  summarizeIngestionErrors,
  tickersAwaitingData,
} from '../src/utils/ingestion.ts'

describe('ingestion utilities', () => {
  it('loads newly added tickers and skips already-covered ranges', () => {
    const requested = {
      SPY: { start: '2024-01-01', end: '2026-01-01' },
    }
    expect(
      findTickersNeedingLoad(['SPY', 'GLD'], requested, '2024-06-01', '2025-12-01')
    ).toEqual(['GLD'])
    expect(findTickersNeedingLoad(['SPY'], requested, '2024-06-01', '2025-12-01')).toEqual([])
  })

  it('groups POST batches using the merged hull range so no unfetched gaps are marked loaded', () => {
    const requested = {
      SPY: { start: '2024-06-01', end: '2025-06-01' },
    }
    const batches = groupLoadBatches(['SPY', 'GLD'], requested, '2025-08-01', '2026-01-01')
    expect(batches).toEqual([
      { tickers: ['SPY'], start: '2024-06-01', end: '2026-01-01' },
      { tickers: ['GLD'], start: '2025-08-01', end: '2026-01-01' },
    ])
  })

  it('merges covered date ranges cleanly', () => {
    expect(
      mergeRequestedRange({ start: '2024-01-01', end: '2025-01-01' }, '2023-06-01', '2024-12-01')
    ).toEqual({ start: '2023-06-01', end: '2025-01-01' })
    expect(mergeRequestedRange(undefined, '2024-01-01', '2025-01-01')).toEqual({
      start: '2024-01-01',
      end: '2025-01-01',
    })
  })

  it('formats POST and network errors into friendly messages without HTTP 500 strings', () => {
    const serverErr = formatIngestionError({ status: 500, message: 'HTTP 500: Internal Server Error' })
    expect(serverErr).not.toMatch(/HTTP 500/)
    expect(serverErr).toMatch(/temporarily unavailable/i)

    expect(formatIngestionError(new Error('HTTP 502: Bad Gateway'))).toMatch(
      /temporarily unavailable/i
    )
    expect(formatIngestionError({ name: 'AbortError' })).toMatch(/timed out/i)
    expect(formatIngestionError(new TypeError('Failed to fetch'))).toMatch(/Unable to reach/i)
  })

  it('collapses multiple ingestion errors into one compact summary', () => {
    expect(summarizeIngestionErrors([])).toBeNull()
    expect(
      summarizeIngestionErrors([
        { ticker: 'SPY', detail: 'Market data service is temporarily unavailable.' },
      ])
    ).toBe('SPY failed to load: Market data service is temporarily unavailable.')
    expect(
      summarizeIngestionErrors([
        { ticker: 'SPY', detail: 'Market data service is temporarily unavailable.' },
        { ticker: 'GLD', detail: 'Market data service is temporarily unavailable.' },
        { ticker: 'TLT', detail: 'Market data service is temporarily unavailable.' },
      ])
    ).toBe('3 assets failed to load: Market data service is temporarily unavailable.')
    const mixed = summarizeIngestionErrors([
      { ticker: 'SPY', detail: 'Timeout' },
      { ticker: 'FRED:DGS10', detail: 'Missing FRED_API_KEY' },
    ])
    expect(mixed ?? '').toMatch(/^2 assets failed to load/)
  })

  it('detects terminal job states and the timeout boundary', () => {
    expect(isJobTerminal('pending')).toBe(false)
    expect(isJobTerminal('running')).toBe(false)
    expect(isJobTerminal('retrying')).toBe(false)
    expect(isJobTerminal('ok')).toBe(true)
    expect(isJobTerminal('no_data')).toBe(true)
    expect(isJobTerminal('error')).toBe(true)

    expect(isJobTimedOut(1000, 1000 + JOB_TIMEOUT_MS - 1)).toBe(false)
    expect(isJobTimedOut(1000, 1000 + JOB_TIMEOUT_MS)).toBe(true)
    // Three FRED retries 60s apart, each allowed a 30s request.
    expect(JOB_TIMEOUT_MS).toBeGreaterThanOrEqual(300_000)
  })

  it('tells tickers whose data is still coming from those that are done', () => {
    const status = (state: JobState) => ({ state, detail: null, jobId: null, startedAt: 0 })
    const statuses = {
      RUN: status('running'),
      RETRY: status('retrying'),
      OK: status('ok'),
      NONE: status('no_data'),
      BAD: status('error'),
    }
    const tickers = ['RUN', 'RETRY', 'OK', 'NONE', 'BAD', 'CSV:x']
    expect(tickersAwaitingData(tickers, statuses, false)).toEqual(['RUN', 'RETRY'])
    // A stored series shows up only after the refetch.
    expect(tickersAwaitingData(tickers, statuses, true)).toEqual(['RUN', 'RETRY', 'OK'])
    expect(tickersAwaitingData(['OK'], statuses, false)).toEqual([])
  })

  it('does not count a range as loaded when the job stored nothing', () => {
    expect(['no_data', 'error', 'ok', 'retrying'].map((s) => isJobUnsatisfied(s as JobState))).toEqual(
      [true, true, false, false]
    )
  })

  it('marks fresh tickers ok immediately while tracking queued jobs and flagging missing tickers', () => {
    const startedAt = 1000
    const prev: Record<string, TickerIngestionStatus> = {
      SPY: { state: 'pending', detail: null, jobId: null, startedAt },
      GLD: { state: 'pending', detail: null, jobId: null, startedAt },
      MISS: { state: 'pending', detail: null, jobId: null, startedAt },
      NEWER: { state: 'pending', detail: null, jobId: 'newer-job', startedAt: 2000 },
    }

    const { next, unhandledTickers } = applyLoadResponse(
      prev,
      ['SPY', 'GLD', 'MISS', 'NEWER'],
      {
        jobs: [{ ticker: 'GLD', job_id: 'job-gld' }],
        fresh: ['SPY', 'NEWER'],
      },
      startedAt
    )

    expect(next.SPY).toEqual({ state: 'ok', detail: null, jobId: null, startedAt })
    expect(next.GLD).toEqual({ state: 'pending', detail: null, jobId: 'job-gld', startedAt })
    expect(next.MISS.state).toBe('error')
    expect(next.MISS.jobId).toBeNull()
    // Must not clobber a newer request for the same ticker
    expect(next.NEWER).toEqual(prev.NEWER)
    expect(unhandledTickers).toEqual(['MISS'])
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('sends force=false by default and force=true on forced retries in postLoadAssets', async () => {
    const calls: Array<{ url: string; body: unknown }> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? '{}')) })
      return new Response(JSON.stringify({ jobs: [], fresh: ['SPY'] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })

    const resNormal = await postLoadAssets(['SPY'], '2024-01-01', '2026-12-23')
    expect(resNormal).toEqual({ jobs: [], fresh: ['SPY'] })

    await postLoadAssets(['SPY'], '2024-01-01', '2026-12-23', undefined, true)

    expect(calls).toEqual([
      {
        url: '/api/assets/load',
        body: { tickers: ['SPY'], start: '2024-01-01', end: '2026-12-23', force: false },
      },
      {
        url: '/api/assets/load',
        body: { tickers: ['SPY'], start: '2024-01-01', end: '2026-12-23', force: true },
      },
    ])
  })
})
