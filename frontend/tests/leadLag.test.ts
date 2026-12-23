import { describe, expect, it } from 'vitest'
import {
  countSignificantPairs,
  filterLeadLagPairs,
  formatLagObs,
  isLeadLagPairSelected,
} from '../src/utils/leadLag.ts'

const SAMPLE_ROWS = [
  { leader: 'DX-Y.NYB', follower: 'SPY', lag: 1, corr: -0.24, n: 400, significant: true },
  { leader: 'BTC-USD', follower: 'GLD', lag: 3, corr: 0.12, n: 380, significant: false },
  { leader: 'TLT', follower: 'CL=F', lag: 2, corr: -0.19, n: 400, significant: true },
]

describe('leadLag utils', () => {
  it('counts and filters significant rows vs all rows', () => {
    expect(countSignificantPairs(SAMPLE_ROWS)).toBe(2)
    expect(filterLeadLagPairs(SAMPLE_ROWS, false)).toHaveLength(2)
    expect(filterLeadLagPairs(SAMPLE_ROWS, false).every((r) => r.significant)).toBe(true)
    expect(filterLeadLagPairs(SAMPLE_ROWS, true)).toHaveLength(3)
  })

  it('formats lag in common observations rather than days', () => {
    expect(formatLagObs(1)).toBe('1 obs')
    expect(formatLagObs(5)).toBe('5 obs')
    expect(formatLagObs(-3)).toBe('3 obs')
  })

  it('detects whether a scanner row matches the active focus pair in either direction', () => {
    expect(isLeadLagPairSelected(SAMPLE_ROWS[0], { a: 'DX-Y.NYB', b: 'SPY' })).toBe(true)
    expect(isLeadLagPairSelected(SAMPLE_ROWS[0], { a: 'SPY', b: 'DX-Y.NYB' })).toBe(true)
    expect(isLeadLagPairSelected(SAMPLE_ROWS[0], { a: 'SPY', b: 'GLD' })).toBe(false)
    expect(isLeadLagPairSelected(SAMPLE_ROWS[0], null)).toBe(false)
  })
})
