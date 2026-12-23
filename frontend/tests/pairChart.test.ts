import { describe, expect, it } from 'vitest'
import {
  hasWeekendDates,
  isLowFrequencyDates,
  isSingleAxisPair,
  shouldHideWeekends,
} from '../src/utils/pairChart.ts'

describe('pairChart utilities', () => {
  it('uses single axis only when both series are prices', () => {
    expect(isSingleAxisPair('price', 'price')).toBe(true)
    expect(isSingleAxisPair('price', 'rate')).toBe(false)
    expect(isSingleAxisPair('rate', 'price')).toBe(false)
    expect(isSingleAxisPair('rate', 'rate')).toBe(false)
  })

  it('hides weekends for equity trading calendars but not crypto or monthly data', () => {
    const weekdays = ['2025-01-02', '2025-01-03', '2025-01-06', '2025-01-07']
    expect(hasWeekendDates(weekdays)).toBe(false)
    expect(isLowFrequencyDates(weekdays)).toBe(false)
    expect(shouldHideWeekends(weekdays)).toBe(true)

    const crypto = ['2025-01-03', '2025-01-04', '2025-01-05', '2025-01-06']
    expect(hasWeekendDates(crypto)).toBe(true)
    expect(shouldHideWeekends(crypto)).toBe(false)

    const monthly = ['2025-01-01', '2025-02-01', '2025-03-01', '2025-04-01']
    expect(isLowFrequencyDates(monthly)).toBe(true)
    expect(shouldHideWeekends(monthly)).toBe(false)
  })
})
