import { describe, expect, it } from 'vitest'
import {
  formatRangeToggleLabel,
  inferPresetFromRange,
  isCommitableDateRange,
  isValidIsoDate,
  resolveDateRange,
  resolvePresetRange,
} from '../src/utils/dates.ts'

describe('dates utilities', () => {
  it('validates ISO calendar dates strictly', () => {
    expect(isValidIsoDate('2025-01-15')).toBe(true)
    expect(isValidIsoDate('2024-02-29')).toBe(true)
    expect(isValidIsoDate('2025-02-29')).toBe(false)
    expect(isValidIsoDate('2025-02-30')).toBe(false)
    expect(isValidIsoDate('yesterday')).toBe(false)
    expect(isValidIsoDate('')).toBe(false)
  })

  it('rejects partial years and inverted ranges in isCommitableDateRange', () => {
    expect(isCommitableDateRange('0002-01-01', '2026-12-23', '2026-12-23')).toBe(false)
    expect(isCommitableDateRange('1899-12-31', '2026-12-23', '2026-12-23')).toBe(false)
    expect(isCommitableDateRange('2026-01-01', '2025-01-01', '2026-12-23')).toBe(false)
    expect(isCommitableDateRange('2025-01-01', '2027-01-01', '2026-12-23')).toBe(false)
    expect(isCommitableDateRange('2024-01-01', '2026-12-23', '2026-12-23')).toBe(true)
  })

  it('resolves relative presets with month-end clamping', () => {
    expect(resolvePresetRange('1M', '2025-03-31')).toEqual({
      start: '2025-02-28',
      end: '2025-03-31',
    })
    expect(resolvePresetRange('1M', '2024-03-31')).toEqual({
      start: '2024-02-29',
      end: '2024-03-31',
    })
    expect(resolvePresetRange('6M', '2026-12-23')).toEqual({
      start: '2026-06-23',
      end: '2026-12-23',
    })
    expect(resolvePresetRange('1Y', '2026-12-23')).toEqual({
      start: '2025-12-23',
      end: '2026-12-23',
    })
    expect(resolvePresetRange('2Y', '2026-12-23')).toEqual({
      start: '2024-12-23',
      end: '2026-12-23',
    })
    expect(resolvePresetRange('5Y', '2026-12-23')).toEqual({
      start: '2021-12-23',
      end: '2026-12-23',
    })
  })

  it('keeps relative presets moving with today instead of stale dates', () => {
    const staleCustom = { start: '2020-01-01', end: '2021-01-01' }
    expect(resolveDateRange('1Y', staleCustom, '2026-05-10')).toEqual({
      start: '2025-05-10',
      end: '2026-05-10',
    })
    expect(resolveDateRange('1Y', staleCustom, '2026-09-15')).toEqual({
      start: '2025-09-15',
      end: '2026-09-15',
    })
    expect(resolveDateRange('custom', staleCustom, '2026-09-15')).toEqual(staleCustom)
  })

  it('infers matching relative preset or falls back to custom', () => {
    expect(inferPresetFromRange('2025-12-23', '2026-12-23', '2026-12-23')).toBe('1Y')
    expect(inferPresetFromRange('2024-12-23', '2026-12-23', '2026-12-23')).toBe('2Y')
    expect(inferPresetFromRange('2024-01-01', '2025-12-31', '2026-12-23')).toBe('custom')
    expect(inferPresetFromRange('2025-10-01', '2026-12-23', '2026-12-23')).toBe('custom')
  })

  it('formats compact range toggle labels for presets and custom spans', () => {
    expect(
      formatRangeToggleLabel('2Y', { start: '2024-12-23', end: '2026-12-23' }, 90)
    ).toBe('2Y · 90d')
    expect(
      formatRangeToggleLabel('custom', { start: '2024-01-15', end: '2025-06-30' }, 180)
    ).toBe('2024-01-15–2025-06-30 · 180d')
  })
})
