import { describe, expect, it } from 'vitest'
import { compileBlocks } from '../src/utils/backtest/blocks.ts'
import {
  buildPortfolioWeightBlocks,
  buildPortfolioWeightStrategy,
  formatPortfolioBacktestNote,
  PORTFOLIO_WEIGHTS_STRATEGY_NAME,
  weightsToPercentages,
} from '../src/utils/backtest/portfolioWeights.ts'
import {
  getTemplateById,
  resolveTemplateForTickers,
} from '../src/utils/backtest/templates.ts'

function sumTenths(percentages: Record<string, number>): number {
  return Object.values(percentages).reduce((acc, v) => acc + Math.round(v * 10), 0)
}

describe('weightsToPercentages', () => {
  it('splits thirds with largest remainder and ties broken by order, summing to 100.0', () => {
    const res = weightsToPercentages(['A', 'B', 'C'], [1, 1, 1])
    expect(res).toEqual({ A: 33.4, B: 33.3, C: 33.3 })
    expect(sumTenths(res!)).toBe(1000)
  })

  it('breaks mathematical remainder ties by order even with float rounding noise', () => {
    const res = weightsToPercentages(['A', 'B', 'C'], [4, 1, 1])
    expect(res).toEqual({ A: 66.7, B: 16.7, C: 16.6 })
    expect(sumTenths(res!)).toBe(1000)
  })

  it('drops zero-weight assets', () => {
    const res = weightsToPercentages(['SPY', 'GLD', 'QQQ'], [70, 0, 30])
    expect(res).toEqual({ SPY: 70, QQQ: 30 })
    expect('GLD' in res!).toBe(false)
    expect(sumTenths(res!)).toBe(1000)
  })

  it('handles 12 equal assets summing to exactly 100.0', () => {
    const tickers = Array.from({ length: 12 }, (_, i) => `A${i + 1}`)
    const weights = Array.from({ length: 12 }, () => 1)
    const res = weightsToPercentages(tickers, weights)
    expect(res).not.toBeNull()
    expect(Object.keys(res!)).toHaveLength(12)
    expect(tickers.slice(0, 4).map((t) => res![t])).toEqual([8.4, 8.4, 8.4, 8.4])
    expect(tickers.slice(4).map((t) => res![t])).toEqual([8.3, 8.3, 8.3, 8.3, 8.3, 8.3, 8.3, 8.3])
    expect(sumTenths(res!)).toBe(1000)
  })

  it('handles tiny weights: drops those that round to 0 and keeps those that round to 0.1', () => {
    const dropped = weightsToPercentages(['A', 'B'], [9999, 1])
    expect(dropped).toEqual({ A: 100 })
    expect(sumTenths(dropped!)).toBe(1000)

    const kept = weightsToPercentages(['A', 'B'], [9994, 6])
    expect(kept).toEqual({ A: 99.9, B: 0.1 })
    expect(sumTenths(kept!)).toBe(1000)

    const tinyEqual = weightsToPercentages(['A', 'B'], [1e-9, 1e-9])
    expect(tinyEqual).toEqual({ A: 50, B: 50 })
    expect(sumTenths(tinyEqual!)).toBe(1000)
  })

  it('accepts a weight record and omits missing/excluded tickers', () => {
    const res = weightsToPercentages(['SPY', 'FRED:DGS10', 'QQQ'], { SPY: 0.7, QQQ: 0.3 })
    expect(res).toEqual({ SPY: 70, QQQ: 30 })
    expect(sumTenths(res!)).toBe(1000)
  })

  it('returns null on NaN, non-finite, negative, empty, or all-zero weights', () => {
    expect(weightsToPercentages(['A', 'B'], [Number.NaN, 50])).toBeNull()
    expect(weightsToPercentages(['A', 'B'], [Number.POSITIVE_INFINITY, 50])).toBeNull()
    expect(weightsToPercentages(['A', 'B'], [Number.NEGATIVE_INFINITY, 50])).toBeNull()
    expect(weightsToPercentages(['A', 'B'], [-5, 50])).toBeNull()
    expect(weightsToPercentages(['A', 'B'], [0, 0])).toBeNull()
    expect(weightsToPercentages([], [])).toBeNull()
    expect(weightsToPercentages(['A', 'B'], [50])).toBeNull()
    expect(weightsToPercentages(['A', 'B'], { A: Number.NaN, B: 50 })).toBeNull()
    expect(weightsToPercentages(['A', 'B'], [Number.MAX_VALUE, Number.MAX_VALUE])).toBeNull()
  })

  it('always sums to exactly 100.0 across varied weight mixes', () => {
    const cases: number[][] = [
      [1, 2, 3, 4, 5, 6, 7],
      [0.1, 0.2, 0.3, 0.4, 0.5],
      [17, 29, 41, 13],
      [1, 1, 1, 1, 1, 1, 1],
      [100, 0.04, 0.04, 0.04],
    ]
    for (const weights of cases) {
      const tickers = weights.map((_, i) => `T${i}`)
      const res = weightsToPercentages(tickers, weights)
      expect(res).not.toBeNull()
      expect(sumTenths(res!)).toBe(1000)
    }
  })
})

describe('buildPortfolioWeightBlocks and buildPortfolioWeightStrategy', () => {
  it('shares the exact own-weights template block shape with monthly rebalance', () => {
    const tpl = getTemplateById('own-weights')!
    const resolved = resolveTemplateForTickers(tpl, ['SPY', 'QQQ'])
    const built = buildPortfolioWeightBlocks({ SPY: 60, QQQ: 40 })
    expect(built).toEqual(resolved.blocks)
    expect(built.style).toBe('mix')
    expect(built.mix.method).toBe('own_weights')
    expect(built.rebalance).toBe('monthly')
  })

  it('builds a blocks Strategy named "Portfolio weights" with compiled script', () => {
    const strat = buildPortfolioWeightStrategy({ SPY: 70, QQQ: 30 })
    expect(strat.id).toBe('own-weights')
    expect(strat.name).toBe(PORTFOLIO_WEIGHTS_STRATEGY_NAME)
    expect(strat.kind).toBe('blocks')
    expect(strat.params).toEqual({})
    expect(strat.blocks?.mix.weights).toEqual({ SPY: 70, QQQ: 30 })
    expect(strat.blocks?.rebalance).toBe('monthly')
    expect(strat.script).toBe(compileBlocks(strat.blocks!))
    expect(strat.script).toContain('is_asset("SPY")')
    expect(strat.script).toContain('is_asset("QQQ")')
    expect(strat.script).toContain('param("SPY weight (%)", 70')
    expect(strat.script).toContain('param("QQQ weight (%)", 30')
  })
})

describe('formatPortfolioBacktestNote', () => {
  const preset = {
    start: '2024-01-02',
    end: '2025-12-31',
    frequency: 'daily' as const,
  }

  it('returns the base note when no preset is active', () => {
    expect(formatPortfolioBacktestNote(null, null)).toBe(
      'Opens these weights as a strategy, reset to them each month.'
    )
  })

  it('adds the in-sample range warning when fitted to the same range', () => {
    expect(formatPortfolioBacktestNote(preset, 'in_sample')).toBe(
      'Opens these weights as a strategy, reset to them each month. They were fitted to prices from this range, so a test over the same range flatters them.'
    )
  })

  it('states truthfully when fitted to part of the range', () => {
    expect(formatPortfolioBacktestNote(preset, 'partly_in_sample')).toBe(
      'Opens these weights as a strategy, reset to them each month. They were fitted to prices from part of this range (2024-01-02 to 2025-12-31), so a test overlapping those dates flatters them.'
    )
  })

  it('states truthfully when fitted to another range', () => {
    expect(formatPortfolioBacktestNote(preset, 'other_range')).toBe(
      'Opens these weights as a strategy, reset to them each month. They were fitted to prices from 2024-01-02 to 2025-12-31, so a test overlapping those dates flatters them.'
    )
  })
})
