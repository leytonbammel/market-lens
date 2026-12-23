import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { parseUrlState, serializeUrlState } from '../src/utils/urlState.ts'

describe('urlState utilities', () => {
  it('parses custom start/end query parameters including FRED and special tickers', () => {
    const parsed = parseUrlState(
      '?t=SPY,FRED%3ADGS10,DX-Y.NYB,CL%3DF&start=2024-01-01&end=2025-12-31&w=180&pair=SPY,FRED%3ADGS10',
      '2026-12-23'
    )
    assert.equal(parsed.hasParams, true)
    assert.deepEqual(parsed.selectedTickers, ['SPY', 'FRED:DGS10', 'DX-Y.NYB', 'CL=F'])
    assert.equal(parsed.datePreset, 'custom')
    assert.deepEqual(parsed.customDateRange, { start: '2024-01-01', end: '2025-12-31' })
    assert.equal(parsed.window, 180)
    assert.deepEqual(parsed.focusPair, { a: 'SPY', b: 'FRED:DGS10' })
  })

  it('prefers relative range= preset over absolute start/end on parse', () => {
    const parsed = parseUrlState(
      '?t=SPY,GLD&range=1Y&start=2020-01-01&end=2021-01-01&w=90',
      '2026-12-23'
    )
    assert.equal(parsed.datePreset, '1Y')
    assert.deepEqual(parsed.customDateRange, { start: '2025-12-23', end: '2026-12-23' })
    assert.equal(parsed.focusPair, null)
  })

  it('serializes relative presets as range= without absolute start/end', () => {
    const qs = serializeUrlState({
      selectedTickers: ['SPY', 'GLD', 'FRED:DGS10'],
      datePreset: '1Y',
      dateRange: { start: '2025-12-23', end: '2026-12-23' },
      window: 90,
      focusPair: { a: 'SPY', b: 'FRED:DGS10' },
    })
    assert.equal(qs, '?t=SPY,GLD,FRED%3ADGS10&range=1Y&w=90&pair=SPY,FRED%3ADGS10')

    const reparsed = parseUrlState(qs, '2027-03-15')
    assert.equal(reparsed.datePreset, '1Y')
    assert.deepEqual(reparsed.customDateRange, { start: '2026-03-15', end: '2027-03-15' })
    assert.deepEqual(reparsed.focusPair, { a: 'SPY', b: 'FRED:DGS10' })
  })

  it('serializes custom ranges as start/end without range=', () => {
    const qs = serializeUrlState({
      selectedTickers: ['SPY', 'GLD'],
      datePreset: 'custom',
      dateRange: { start: '2023-01-01', end: '2024-12-31' },
      window: 180,
      focusPair: null,
    })
    assert.equal(qs, '?t=SPY,GLD&start=2023-01-01&end=2024-12-31&w=180')

    const reparsed = parseUrlState(qs, '2026-12-23')
    assert.equal(reparsed.datePreset, 'custom')
    assert.deepEqual(reparsed.customDateRange, { start: '2023-01-01', end: '2024-12-31' })
  })

  it('validates tickers, window bounds, dates, and pair membership', () => {
    const parsed = parseUrlState(
      '?t=SPY,GLD,SPY,BAD%20TICKER!&start=2025-05-01&end=2024-01-01&w=999&pair=SPY,TLT',
      '2026-12-23'
    )
    assert.deepEqual(parsed.selectedTickers, ['SPY', 'GLD'])
    assert.equal(parsed.datePreset, undefined)
    assert.equal(parsed.window, undefined)
    assert.equal(parsed.focusPair, null)
  })
})
