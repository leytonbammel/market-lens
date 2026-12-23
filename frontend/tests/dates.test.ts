import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  inferPresetFromRange,
  isCommitableDateRange,
  isValidIsoDate,
  resolveDateRange,
  resolvePresetRange,
} from '../src/utils/dates.ts'

describe('dates utilities', () => {
  it('validates ISO calendar dates strictly', () => {
    assert.equal(isValidIsoDate('2025-01-15'), true)
    assert.equal(isValidIsoDate('2024-02-29'), true)
    assert.equal(isValidIsoDate('2025-02-29'), false)
    assert.equal(isValidIsoDate('2025-02-30'), false)
    assert.equal(isValidIsoDate('yesterday'), false)
    assert.equal(isValidIsoDate(''), false)
  })

  it('rejects partial years and inverted ranges in isCommitableDateRange', () => {
    assert.equal(isCommitableDateRange('0002-01-01', '2026-12-23', '2026-12-23'), false)
    assert.equal(isCommitableDateRange('1899-12-31', '2026-12-23', '2026-12-23'), false)
    assert.equal(isCommitableDateRange('2026-01-01', '2025-01-01', '2026-12-23'), false)
    assert.equal(isCommitableDateRange('2025-01-01', '2027-01-01', '2026-12-23'), false)
    assert.equal(isCommitableDateRange('2024-01-01', '2026-12-23', '2026-12-23'), true)
  })

  it('resolves relative presets with month-end clamping', () => {
    assert.deepEqual(resolvePresetRange('1M', '2025-03-31'), {
      start: '2025-02-28',
      end: '2025-03-31',
    })
    assert.deepEqual(resolvePresetRange('1M', '2024-03-31'), {
      start: '2024-02-29',
      end: '2024-03-31',
    })
    assert.deepEqual(resolvePresetRange('6M', '2026-12-23'), {
      start: '2026-06-23',
      end: '2026-12-23',
    })
    assert.deepEqual(resolvePresetRange('1Y', '2026-12-23'), {
      start: '2025-12-23',
      end: '2026-12-23',
    })
    assert.deepEqual(resolvePresetRange('2Y', '2026-12-23'), {
      start: '2024-12-23',
      end: '2026-12-23',
    })
    assert.deepEqual(resolvePresetRange('5Y', '2026-12-23'), {
      start: '2021-12-23',
      end: '2026-12-23',
    })
  })

  it('keeps relative presets moving with today instead of stale dates', () => {
    const staleCustom = { start: '2020-01-01', end: '2021-01-01' }
    assert.deepEqual(resolveDateRange('1Y', staleCustom, '2026-05-10'), {
      start: '2025-05-10',
      end: '2026-05-10',
    })
    assert.deepEqual(resolveDateRange('1Y', staleCustom, '2026-09-15'), {
      start: '2025-09-15',
      end: '2026-09-15',
    })
    assert.deepEqual(resolveDateRange('custom', staleCustom, '2026-09-15'), staleCustom)
  })

  it('infers matching relative preset or falls back to custom', () => {
    assert.equal(inferPresetFromRange('2025-12-23', '2026-12-23', '2026-12-23'), '1Y')
    assert.equal(inferPresetFromRange('2024-12-23', '2026-12-23', '2026-12-23'), '2Y')
    assert.equal(inferPresetFromRange('2024-01-01', '2025-12-31', '2026-12-23'), 'custom')
    assert.equal(inferPresetFromRange('2025-10-01', '2026-12-23', '2026-12-23'), 'custom')
  })
})
