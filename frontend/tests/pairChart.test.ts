import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  hasWeekendDates,
  isLowFrequencyDates,
  isSingleAxisPair,
  shouldHideWeekends,
} from '../src/utils/pairChart.ts'

describe('pairChart utilities', () => {
  it('uses single axis only when both series are prices', () => {
    assert.equal(isSingleAxisPair('price', 'price'), true)
    assert.equal(isSingleAxisPair('price', 'rate'), false)
    assert.equal(isSingleAxisPair('rate', 'price'), false)
    assert.equal(isSingleAxisPair('rate', 'rate'), false)
  })

  it('hides weekends for equity trading calendars but not crypto or monthly data', () => {
    const weekdays = ['2025-01-02', '2025-01-03', '2025-01-06', '2025-01-07']
    assert.equal(hasWeekendDates(weekdays), false)
    assert.equal(isLowFrequencyDates(weekdays), false)
    assert.equal(shouldHideWeekends(weekdays), true)

    const crypto = ['2025-01-03', '2025-01-04', '2025-01-05', '2025-01-06']
    assert.equal(hasWeekendDates(crypto), true)
    assert.equal(shouldHideWeekends(crypto), false)

    const monthly = ['2025-01-01', '2025-02-01', '2025-03-01', '2025-04-01']
    assert.equal(isLowFrequencyDates(monthly), true)
    assert.equal(shouldHideWeekends(monthly), false)
  })
})
