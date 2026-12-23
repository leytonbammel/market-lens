import { describe, expect, it } from 'vitest'
import {
  buildRiskContributionRows,
  buildWeightDrafts,
  computeNormalizedShares,
  computePortfolioDrawdownYRange,
  computeRiskBarXRange,
  equalWeightValue,
  formatPortfolioExclusionReason,
  formatPortfolioReason,
  formatWeightForInput,
  formatWeightForUrl,
  hasCustomWeights,
  hasPositiveWeight,
  materializeWeightsOnEdit,
  parseUrlWeightsParam,
  parseWeightInput,
  resolvePortfolioWeights,
  shouldHidePortfolioWeekends,
  toPortfolioDrawdownPercent,
} from '../src/utils/portfolio.ts'

describe('portfolio utilities', () => {
  it('resolves equal weights by default and preserves custom weights when set', () => {
    expect(equalWeightValue(4)).toBe(25)
    expect(equalWeightValue(3)).toBe(33.33)
    expect(hasCustomWeights(['SPY', 'GLD'], {})).toBe(false)
    expect(resolvePortfolioWeights(['SPY', 'GLD', 'TLT'], {})).toEqual([33.33, 33.33, 33.33])

    const custom = { SPY: 60, GLD: 40 }
    expect(hasCustomWeights(['SPY', 'GLD', 'TLT'], custom)).toBe(true)
    expect(resolvePortfolioWeights(['SPY', 'GLD', 'TLT'], custom)).toEqual([60, 40, 0])
  })

  it('materializes full weight map when editing a single ticker from default equal weights', () => {
    const edited = materializeWeightsOnEdit(['SPY', 'GLD', 'TLT', 'BTC-USD'], {}, 'SPY', 50)
    expect(edited).toEqual({
      SPY: 50,
      GLD: 25,
      TLT: 25,
      'BTC-USD': 25,
    })

    const secondEdit = materializeWeightsOnEdit(['SPY', 'GLD', 'TLT', 'BTC-USD'], edited, 'TLT', 0)
    expect(secondEdit).toEqual({
      SPY: 50,
      GLD: 25,
      TLT: 0,
      'BTC-USD': 25,
    })
  })

  it('parses user weight inputs and URL w_p parameters safely', () => {
    expect(parseWeightInput('')).toBe(0)
    expect(parseWeightInput(' 42.5 ')).toBe(42.5)
    expect(parseWeightInput('.25')).toBe(0.25)
    expect(parseWeightInput('12,5')).toBe(12.5)
    expect(parseWeightInput(',25')).toBe(0.25)
    expect(parseWeightInput('1,234.5')).toBeNull()
    expect(parseWeightInput('1,2,3')).toBeNull()
    expect(parseWeightInput(',')).toBeNull()
    expect(parseWeightInput('-5')).toBeNull()
    expect(parseWeightInput('abc')).toBeNull()
    expect(parseWeightInput('1e3')).toBeNull()

    expect(parseUrlWeightsParam('60,30,10')).toEqual([60, 30, 10])
    expect(parseUrlWeightsParam('0.5, 0.5')).toEqual([0.5, 0.5])
    expect(parseUrlWeightsParam('0,0')).toBeNull()
    expect(parseUrlWeightsParam('50,-10')).toBeNull()
    expect(parseUrlWeightsParam('50,bad')).toBeNull()
    expect(parseUrlWeightsParam('')).toBeNull()
    expect(parseUrlWeightsParam(null)).toBeNull()

    expect(formatWeightForUrl(33.333333)).toBe('33.3333')
    expect(formatWeightForInput(33.3333)).toBe('33.33')
    expect(buildWeightDrafts(['SPY', 'GLD'], {})).toEqual({ SPY: '50', GLD: '50' })
    expect(hasPositiveWeight([0, 0])).toBe(false)
    expect(hasPositiveWeight([0, 10])).toBe(true)
    expect(hasPositiveWeight([-1, 10])).toBe(false)
  })

  it('computes normalized shares while omitting excluded tickers', () => {
    const shares = computeNormalizedShares(
      ['SPY', 'GLD', 'FRED:DGS10'],
      [60, 40, 20],
      new Set(['FRED:DGS10'])
    )
    expect(shares.SPY).toBeCloseTo(0.6, 6)
    expect(shares.GLD).toBeCloseTo(0.4, 6)
    expect(shares['FRED:DGS10']).toBe(0)

    const allZero = computeNormalizedShares(['SPY', 'GLD'], [0, 0])
    expect(allZero).toEqual({ SPY: 0, GLD: 0 })
  })

  it('formats portfolio exclusion reasons and empty-state reasons clearly without advice language', () => {
    expect(formatPortfolioExclusionReason('not_investable')).toContain('not investable')
    expect(formatPortfolioExclusionReason('no_data')).toContain('no data')
    expect(formatPortfolioExclusionReason('non_positive_price')).toContain('non-positive price')

    const noAssets = formatPortfolioReason('no_assets', [
      { ticker: 'FRED:DGS10', reason: 'not_investable' },
    ])
    expect(noAssets).toContain('exclusions')
    expect(noAssets.toLowerCase()).not.toContain('recommend')

    const noCommon = formatPortfolioReason('no_common_dates')
    expect(noCommon).toContain('overlapping')
    expect(noCommon.toLowerCase()).not.toContain('recommend')
  })

  it('builds risk contribution rows in selected order and handles negative offsetting risk shares', () => {
    const rows = buildRiskContributionRows(
      {
        weights: { GLD: 0.3, SPY: 0.5, TLT: 0.2 },
        risk_contribution: { GLD: 0.25, SPY: 0.85, TLT: -0.1 },
      },
      ['SPY', 'TLT', 'GLD']
    )
    expect(rows).toEqual([
      { ticker: 'SPY', weightPct: 50, riskPct: 85 },
      { ticker: 'TLT', weightPct: 20, riskPct: -10 },
      { ticker: 'GLD', weightPct: 30, riskPct: 25 },
    ])

    const [lo, hi] = computeRiskBarXRange(rows)
    expect(lo).toBeLessThan(-10)
    expect(hi).toBeGreaterThan(85)

    const positiveOnly = computeRiskBarXRange([{ ticker: 'SPY', weightPct: 100, riskPct: 100 }])
    expect(positiveOnly[0]).toBe(0)
    expect(positiveOnly[1]).toBeGreaterThan(100)
  })

  it('converts drawdown fractions to percents and detects weekend trading dates', () => {
    expect(toPortfolioDrawdownPercent([0, -0.125, null])).toEqual([0, -12.5, null])
    const [lo, hi] = computePortfolioDrawdownYRange([0, -0.2, -0.05])
    expect(lo).toBeLessThan(-20)
    expect(hi).toBeGreaterThan(0)

    expect(shouldHidePortfolioWeekends(['2025-01-02', '2025-01-03', '2025-01-06'])).toBe(true)
    expect(shouldHidePortfolioWeekends(['2025-01-03', '2025-01-04', '2025-01-05'])).toBe(false)
  })
})
