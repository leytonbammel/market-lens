import { describe, expect, it } from 'vitest'
import type { AssetContribution } from '../src/api/backtestApi.ts'
import { findLateAssets } from '../src/utils/backtest/summary.ts'
import {
  formatRangeToggleLabel,
  formatRequestedRange,
  inferPresetFromRange,
  isCommitableDateRange,
  isValidIsoDate,
  resolveDateRange,
  resolvePresetRange,
} from '../src/utils/dates.ts'
import { parseUrlState } from '../src/utils/urlState.ts'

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

  it('goes back to the earliest accepted date for Max, and says so in words', () => {
    const range = resolvePresetRange('MAX', '2026-12-23')
    expect(range).toEqual({ start: '1900-01-01', end: '2026-12-23' })
    expect(inferPresetFromRange(range.start, range.end, '2026-12-23')).toBe('MAX')
    expect(formatRangeToggleLabel('MAX', range, 60)).toBe('Max · 60d')
    expect(formatRequestedRange(range.start, range.end)).toBe('all available data to 2026-12-23')
    expect(formatRequestedRange('2020-01-01', '2026-12-23')).toBe('2020-01-01 to 2026-12-23')
    expect(parseUrlState('?range=max', '2026-12-23').datePreset).toBe('MAX')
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

describe('findLateAssets', () => {
  it('lists assets whose prices begin well after the test, earliest first', () => {
    const asset = (ticker: string, first: string | null) => ({ ticker, first }) as AssetContribution
    const assets = [asset('GLD', '2004-11-18'), asset('XOM', '1962-01-02'), asset('SPY', '1993-01-29'), asset('NEW', null), asset('KO', '1962-10-30')]
    expect(findLateAssets({ start: '1962-10-15', assets })).toEqual([
      { ticker: 'SPY', first: '1993-01-29' },
      { ticker: 'GLD', first: '2004-11-18' },
    ])
  })
})
