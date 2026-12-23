import { describe, expect, it } from 'vitest'
import { getHighlightedOptionIndex, promoteExactMatch } from '../src/utils/search.ts'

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
