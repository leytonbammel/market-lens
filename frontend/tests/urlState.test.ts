import { describe, expect, it } from 'vitest'
import { parseUrlState, serializeUrlState } from '../src/utils/urlState.ts'

describe('urlState utilities', () => {
  it('returns hasParams: false for empty or unrelated query strings', () => {
    const empty = parseUrlState('', '2026-12-23')
    expect(empty.hasParams).toBe(false)
    expect(empty.selectedTickers).toBeUndefined()
    expect(empty.datePreset).toBeUndefined()
    expect(empty.window).toBeUndefined()
    expect(empty.focusPair).toBeUndefined()

    const unrelated = parseUrlState('?utm_source=demo', '2026-12-23')
    expect(unrelated.hasParams).toBe(false)
  })

  it('parses custom start/end query parameters including FRED and special tickers', () => {
    const parsed = parseUrlState(
      '?t=SPY,FRED%3ADGS10,DX-Y.NYB,CL%3DF&start=2024-01-01&end=2025-12-31&w=180&pair=SPY,FRED%3ADGS10',
      '2026-12-23'
    )
    expect(parsed.hasParams).toBe(true)
    expect(parsed.selectedTickers).toEqual(['SPY', 'FRED:DGS10', 'DX-Y.NYB', 'CL=F'])
    expect(parsed.datePreset).toBe('custom')
    expect(parsed.customDateRange).toEqual({ start: '2024-01-01', end: '2025-12-31' })
    expect(parsed.window).toBe(180)
    expect(parsed.focusPair).toEqual({ a: 'SPY', b: 'FRED:DGS10' })
  })

  it('prefers relative range= preset over absolute start/end on parse', () => {
    const parsed = parseUrlState(
      '?t=SPY,GLD&range=1Y&start=2020-01-01&end=2021-01-01&w=90',
      '2026-12-23'
    )
    expect(parsed.datePreset).toBe('1Y')
    expect(parsed.customDateRange).toEqual({ start: '2025-12-23', end: '2026-12-23' })
    expect(parsed.focusPair).toBeNull()
  })

  it('serializes relative presets as range= without absolute start/end', () => {
    const qs = serializeUrlState({
      selectedTickers: ['SPY', 'GLD', 'FRED:DGS10'],
      datePreset: '1Y',
      dateRange: { start: '2025-12-23', end: '2026-12-23' },
      window: 90,
      focusPair: { a: 'SPY', b: 'FRED:DGS10' },
    })
    expect(qs).toBe('?t=SPY,GLD,FRED%3ADGS10&range=1Y&w=90&pair=SPY,FRED%3ADGS10')

    const reparsed = parseUrlState(qs, '2027-03-15')
    expect(reparsed.datePreset).toBe('1Y')
    expect(reparsed.customDateRange).toEqual({ start: '2026-03-15', end: '2027-03-15' })
    expect(reparsed.focusPair).toEqual({ a: 'SPY', b: 'FRED:DGS10' })
  })

  it('serializes custom ranges as start/end without range=', () => {
    const qs = serializeUrlState({
      selectedTickers: ['SPY', 'GLD'],
      datePreset: 'custom',
      dateRange: { start: '2023-01-01', end: '2024-12-31' },
      window: 180,
      focusPair: null,
    })
    expect(qs).toBe('?t=SPY,GLD&start=2023-01-01&end=2024-12-31&w=180')

    const reparsed = parseUrlState(qs, '2026-12-23')
    expect(reparsed.datePreset).toBe('custom')
    expect(reparsed.customDateRange).toEqual({ start: '2023-01-01', end: '2024-12-31' })
  })

  it('validates tickers, window bounds, dates, and pair membership', () => {
    const parsed = parseUrlState(
      '?t=SPY,GLD,SPY,BAD%20TICKER!&start=2025-05-01&end=2024-01-01&w=999&pair=SPY,TLT',
      '2026-12-23'
    )
    expect(parsed.selectedTickers).toEqual(['SPY', 'GLD'])
    expect(parsed.datePreset).toBeUndefined()
    expect(parsed.window).toBeUndefined()
    expect(parsed.focusPair).toBeNull()
  })
})
