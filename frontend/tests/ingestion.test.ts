import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  findTickersNeedingLoad,
  formatIngestionError,
  groupLoadBatches,
  isJobTerminal,
  isJobTimedOut,
  JOB_TIMEOUT_MS,
  mergeRequestedRange,
  summarizeIngestionErrors,
} from '../src/utils/ingestion.ts'

describe('ingestion utilities', () => {
  it('loads newly added tickers and skips already-covered ranges', () => {
    const requested = {
      SPY: { start: '2024-01-01', end: '2026-01-01' },
    }
    assert.deepEqual(
      findTickersNeedingLoad(['SPY', 'GLD'], requested, '2024-06-01', '2025-12-01'),
      ['GLD']
    )
    assert.deepEqual(
      findTickersNeedingLoad(['SPY'], requested, '2024-06-01', '2025-12-01'),
      []
    )
  })

  it('groups POST batches using the merged hull range so no unfetched gaps are marked loaded', () => {
    const requested = {
      SPY: { start: '2024-06-01', end: '2025-06-01' },
    }
    const batches = groupLoadBatches(
      ['SPY', 'GLD'],
      requested,
      '2025-08-01',
      '2026-01-01'
    )
    assert.deepEqual(batches, [
      { tickers: ['SPY'], start: '2024-06-01', end: '2026-01-01' },
      { tickers: ['GLD'], start: '2025-08-01', end: '2026-01-01' },
    ])
  })

  it('merges covered date ranges cleanly', () => {
    assert.deepEqual(
      mergeRequestedRange({ start: '2024-01-01', end: '2025-01-01' }, '2023-06-01', '2024-12-01'),
      { start: '2023-06-01', end: '2025-01-01' }
    )
    assert.deepEqual(mergeRequestedRange(undefined, '2024-01-01', '2025-01-01'), {
      start: '2024-01-01',
      end: '2025-01-01',
    })
  })

  it('formats POST and network errors into friendly messages without HTTP 500 strings', () => {
    const serverErr = formatIngestionError({ status: 500, message: 'HTTP 500: Internal Server Error' })
    assert.doesNotMatch(serverErr, /HTTP 500/)
    assert.match(serverErr, /temporarily unavailable/i)

    assert.match(
      formatIngestionError(new Error('HTTP 502: Bad Gateway')),
      /temporarily unavailable/i
    )
    assert.match(formatIngestionError({ name: 'AbortError' }), /timed out/i)
    assert.match(formatIngestionError(new TypeError('Failed to fetch')), /Unable to reach/i)
  })

  it('collapses multiple ingestion errors into one compact summary', () => {
    assert.equal(summarizeIngestionErrors([]), null)
    assert.equal(
      summarizeIngestionErrors([{ ticker: 'SPY', detail: 'Market data service is temporarily unavailable.' }]),
      'SPY failed to load: Market data service is temporarily unavailable.'
    )
    assert.equal(
      summarizeIngestionErrors([
        { ticker: 'SPY', detail: 'Market data service is temporarily unavailable.' },
        { ticker: 'GLD', detail: 'Market data service is temporarily unavailable.' },
        { ticker: 'TLT', detail: 'Market data service is temporarily unavailable.' },
      ]),
      '3 assets failed to load: Market data service is temporarily unavailable.'
    )
    const mixed = summarizeIngestionErrors([
      { ticker: 'SPY', detail: 'Timeout' },
      { ticker: 'FRED:DGS10', detail: 'Missing FRED_API_KEY' },
    ])
    assert.match(mixed ?? '', /^2 assets failed to load/)
  })

  it('detects terminal job states and 90s timeout boundary', () => {
    assert.equal(isJobTerminal('pending'), false)
    assert.equal(isJobTerminal('running'), false)
    assert.equal(isJobTerminal('ok'), true)
    assert.equal(isJobTerminal('no_data'), true)
    assert.equal(isJobTerminal('error'), true)

    assert.equal(isJobTimedOut(1000, 1000 + JOB_TIMEOUT_MS - 1), false)
    assert.equal(isJobTimedOut(1000, 1000 + JOB_TIMEOUT_MS), true)
  })
})
