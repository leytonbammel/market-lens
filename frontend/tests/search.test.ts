import { describe, expect, it } from 'vitest'
import { canAutoAdd, getHighlightedOptionIndex, promoteExactMatch } from '../src/utils/search.ts'

describe('getHighlightedOptionIndex', () => {
  it('returns -1 while typing before remote results settle so local FRED match is not selected on Enter', () => {
    expect(getHighlightedOptionIndex(-1, 1, true, false)).toBe(-1)
  })

  it('highlights the first option once remote results settle for a non-empty query', () => {
    expect(getHighlightedOptionIndex(-1, 3, true, true)).toBe(0)
  })

  it('preserves explicit keyboard/mouse activeIndex even before remote settles', () => {
    expect(getHighlightedOptionIndex(0, 2, true, false)).toBe(0)
    expect(getHighlightedOptionIndex(2, 4, true, true)).toBe(2)
  })

  it('does not auto-highlight when query is empty or options list is empty', () => {
    expect(getHighlightedOptionIndex(-1, 6, false, false)).toBe(-1)
    expect(getHighlightedOptionIndex(-1, 6, false, true)).toBe(-1)
    expect(getHighlightedOptionIndex(-1, 0, true, true)).toBe(-1)
    expect(getHighlightedOptionIndex(1, 0, true, true)).toBe(-1)
  })

  it('falls back safely when activeIndex is out of range', () => {
    expect(getHighlightedOptionIndex(5, 2, true, false)).toBe(-1)
    expect(getHighlightedOptionIndex(5, 2, true, true)).toBe(0)
  })
})

describe('promoteExactMatch', () => {
  it('puts the ticker that was typed first, whatever listed it', () => {
    const options = [{ ticker: 'CSV:SPY_old' }, { ticker: 'SPYG' }, { ticker: 'SPY' }]
    expect(promoteExactMatch(options, ' spy ').map((o) => o.ticker)).toEqual([
      'SPY',
      'CSV:SPY_old',
      'SPYG',
    ])
    expect(promoteExactMatch(options, 'sp')).toEqual(options)
    const shares = [{ ticker: 'BRKC' }, { ticker: 'BRK-B' }]
    expect(promoteExactMatch(shares, 'brk.b')[0].ticker).toBe('BRK-B')
  })
})

describe('canAutoAdd', () => {
  const [spy, cpi, upload] = ['SPY', 'FRED:CPIAUCSL', 'CSV:Sales'].map((ticker) => ({ ticker }))

  it('adds what was typed in full, or the first match of the search service', () => {
    expect(canAutoAdd(spy, 'spy', [], false)).toBe(true)
    expect(canAutoAdd(cpi, 'fred:cpiaucsl', [], false)).toBe(true)
    expect(canAutoAdd(upload, 'csv:sales', [], false)).toBe(true)
    expect(canAutoAdd({ ticker: 'BRK-B' }, 'brk.b', [], false)).toBe(true)
    expect(canAutoAdd(spy, 's&p 500', [cpi, spy], false)).toBe(true)
  })

  it('does not guess from local matches or while the search is down', () => {
    expect(canAutoAdd(upload, 'sal', [spy], false)).toBe(false)
    // When Yahoo is down, the server answers with its FRED matches only.
    expect(canAutoAdd(cpi, 'cp', [cpi], false)).toBe(false)
    // A FRED search result, even when its id was typed without the prefix.
    const unrate = { ticker: 'FRED:UNRATE' }
    expect(canAutoAdd(unrate, 'unemployment', [unrate], false)).toBe(false)
    expect(canAutoAdd(unrate, 'unrate', [unrate], false)).toBe(false)
    expect(canAutoAdd(unrate, 'fred:unrate', [unrate], false)).toBe(true)
    expect(canAutoAdd(spy, 'spy', [spy], true)).toBe(false)
    expect(canAutoAdd(undefined, 'spy', [], false)).toBe(false)
  })
})
