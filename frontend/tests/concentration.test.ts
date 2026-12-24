import { describe, expect, it } from 'vitest'
import type { ConcentrationResult } from '../src/api/backtestApi.ts'
import { describeBestDays, describeBestTrades } from '../src/utils/backtest/concentration.ts'

const d = (s: number | null, h: number | null) => ({ strategy: s, hold: h })
const days = (over: Partial<Record<number, [number | null, number | null]>> = {}) =>
  [0, 5, 10, 20].map((count) => {
    const [s, h] = over[count] ?? [0.1 - count / 200, 0.08 - count / 200]
    return { count, without_best: d(s, h), without_worst: d(s, h) }
  })
const trades = (profit: number | null, five: number | null): ConcentrationResult => ({
  days: [],
  trades: {
    count: 263,
    profit,
    best: [{ count: 1, profit: 1 }, { count: 3, profit: 2 }, { count: 5, profit: five }],
  },
})

describe('describeBestDays', () => {
  it('says the yearly returns with and without the best 10 days', () => {
    expect(describeBestDays({ days: days({ 0: [0.14, 0.11], 10: [0.07, 0.04] }), trades: null })).toBe(
      'Without its best 10 days the strategy returned +7.0%/yr instead of +14.0%/yr (Holding: +4.0%/yr instead of +11.0%/yr).'
    )
  })
  it('leaves out Holding when it is null, and says nothing when the strategy is null', () => {
    expect(describeBestDays({ days: days({ 10: [0.07, null] }), trades: null })).not.toContain('Holding')
    expect(describeBestDays({ days: days({ 10: [null, 0.1] }), trades: null })).toBeNull()
  })
  it('handles a missing field', () => {
    expect(describeBestDays(undefined)).toBeNull()
    expect(describeBestDays(null)).toBeNull()
  })
})

describe('describeBestTrades', () => {
  it('gives a share of the profit', () => {
    expect(describeBestTrades(trades(10000, 7900))).toBe('The best 5 of 263 trades made 79% of the profit.')
  })
  it('says more than the whole profit above 100%', () => {
    const t = describeBestTrades(trades(1000, 1500))
    expect(t).toContain('more than the whole profit: the other trades lost money together')
    expect(t).not.toMatch(/\d%/)
  })
  it('gives no share at zero or negative profit', () => {
    for (const p of [0, -500]) {
      const t = describeBestTrades(trades(p, 300))
      expect(t).toContain('lost money overall')
      expect(t).not.toContain('% of the profit')
    }
  })
  it('says lost, not a negative amount, when the best trades lost money', () => {
    const t = describeBestTrades(trades(-1000, -300))
    expect(t).toContain('lost 300')
    expect(t).not.toContain('-300')
  })
  it('is null for null fields or a missing field', () => {
    expect(describeBestTrades(trades(null, 5))).toBeNull()
    expect(describeBestTrades(trades(100, null))).toBeNull()
    expect(describeBestTrades({ days: [], trades: null })).toBeNull()
    expect(describeBestTrades(undefined)).toBeNull()
  })
})
