import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { parseUrlState, serializeUrlState } from '../src/utils/urlState.ts'

describe('urlState utilities', () => {
  it('parses full query parameters including FRED and special tickers', () => {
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

  it('infers relative preset when start and end match today', () => {
    const parsed = parseUrlState(
      '?t=SPY,GLD&start=2025-12-23&end=2026-12-23&w=90',
      '2026-12-23'
    )
    assert.equal(parsed.datePreset, '1Y')
    assert.equal(parsed.focusPair, null)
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

  it('serializes and round-trips state cleanly', () => {
    const qs = serializeUrlState({
      selectedTickers: ['SPY', 'GLD', 'FRED:DGS10'],
      dateRange: { start: '2024-06-01', end: '2026-06-01' },
      window: 90,
      focusPair: { a: 'SPY', b: 'FRED:DGS10' },
    })
    assert.match(qs, /^\?t=SPY,GLD,FRED%3ADGS10&start=2024-06-01&end=2026-06-01&w=90&pair=SPY,FRED%3ADGS10$/)

    const reparsed = parseUrlState(qs, '2026-06-01')
    assert.deepEqual(reparsed.selectedTickers, ['SPY', 'GLD', 'FRED:DGS10'])
    assert.equal(reparsed.datePreset, '2Y')
    assert.equal(reparsed.window, 90)
    assert.deepEqual(reparsed.focusPair, { a: 'SPY', b: 'FRED:DGS10' })
  })
})
