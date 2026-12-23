import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { getHighlightedOptionIndex } from '../src/utils/search.ts'

describe('getHighlightedOptionIndex', () => {
  it('returns -1 while typing before remote results settle so local FRED match is not selected on Enter', () => {
    assert.equal(getHighlightedOptionIndex(-1, 1, true, false), -1)
  })

  it('highlights the first option once remote results settle for a non-empty query', () => {
    assert.equal(getHighlightedOptionIndex(-1, 3, true, true), 0)
  })

  it('preserves explicit keyboard/mouse activeIndex even before remote settles', () => {
    assert.equal(getHighlightedOptionIndex(0, 2, true, false), 0)
    assert.equal(getHighlightedOptionIndex(2, 4, true, true), 2)
  })

  it('does not auto-highlight when query is empty or options list is empty', () => {
    assert.equal(getHighlightedOptionIndex(-1, 6, false, false), -1)
    assert.equal(getHighlightedOptionIndex(-1, 6, false, true), -1)
    assert.equal(getHighlightedOptionIndex(-1, 0, true, true), -1)
    assert.equal(getHighlightedOptionIndex(1, 0, true, true), -1)
  })

  it('falls back safely when activeIndex is out of range', () => {
    assert.equal(getHighlightedOptionIndex(5, 2, true, false), -1)
    assert.equal(getHighlightedOptionIndex(5, 2, true, true), 0)
  })
})
