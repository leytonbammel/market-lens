import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  findTickersNeedingLoad,
  isJobTerminal,
  isJobTimedOut,
  JOB_TIMEOUT_MS,
  mergeRequestedRange,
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

  it('reloads tickers when requested date range extends earlier or later', () => {
    const requested = {
      SPY: { start: '2024-01-01', end: '2026-01-01' },
    }
    assert.deepEqual(
      findTickersNeedingLoad(['SPY'], requested, '2023-01-01', '2026-01-01'),
      ['SPY']
    )
    assert.deepEqual(
      findTickersNeedingLoad(['SPY'], requested, '2024-01-01', '2026-06-01'),
      ['SPY']
    )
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
