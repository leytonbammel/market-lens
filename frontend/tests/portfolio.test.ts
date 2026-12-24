import { describe, expect, it } from 'vitest'
import type { CalendarReturn, PortfolioBenchmark, PresetHoldout, WalkForward, WeightPresetResponse } from '../src/api/marketApi.ts'
import {
  buildCalendarReturnRows,
  buildPortfolioPrintSummary,
  buildRiskContributionRows,
  buildWeightDrafts,
  CALENDAR_COLLAPSED_ROWS,
  computeNormalizedShares,
  computePortfolioDrawdownYRange,
  computeRiskBarXRange,
  equalWeightValue,
  formatBenchmarkPeriod,
  formatBenchmarkReason,
  formatHoldoutBasis,
  formatHoldoutReason,
  formatPrintLoadWarning,
  formatWalkForward,
  formatPresetBasis,
  formatPresetReason,
  getCalendarVisibility,
  getPortfolioBenchmarkToLoad,
  getPresetSampleFootnote,
  getPresetSampleStatus,
  getPresetSampleTag,
  isPresetDataStale,
  presetToWeights,
  formatPortfolioExclusionReason,
  formatPortfolioReason,
  formatPortfolioDate,
  formatWeightFooterStatus,
  getPortfolioHoverFormat,
  getPortfolioPeriodLabels,
  getPortfolioPending,
  isExclusionPending,
  getWeightInputHint,
  previewPortfolioWeights,
  revertPendingWeight,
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
    expect(parseUrlWeightsParam('0,0')).toEqual([0, 0])
    expect(parseUrlWeightsParam('50,-10')).toBeNull()
    expect(parseUrlWeightsParam('50,bad')).toBeNull()
    expect(parseUrlWeightsParam('')).toBeNull()
    expect(parseUrlWeightsParam(null)).toBeNull()

    expect(formatWeightFooterStatus(100)).toBe('Renormalised to 100%')
    expect(formatWeightFooterStatus(0)).toBe('Not renormalised (all zero)')
    expect(formatWeightFooterStatus(-1)).toBe('Not renormalised (all zero)')

    expect(formatWeightForUrl(33.333333)).toBe('33.3333')
    expect(formatWeightForInput(33.3333)).toBe('33.3333')
    expect(buildWeightDrafts(['SPY', 'GLD'], {})).toEqual({ SPY: '50', GLD: '50' })
    expect(hasPositiveWeight([0, 0])).toBe(false)
    expect(hasPositiveWeight([0, 10])).toBe(true)
    expect(hasPositiveWeight([-1, 10])).toBe(false)
  })

  it('rejects a comma that could be a thousands separator, and says why', () => {
    for (const raw of ['1,234', '12,500', ' 999,000 ']) {
      expect(parseWeightInput(raw)).toBeNull()
    }
    expect(getWeightInputHint('1,234')).toMatch(/1234.*1\.234/)
    expect(parseWeightInput('12,5')).toBe(12.5)
    expect(parseWeightInput('0,125')).toBe(0.125)
    expect(parseWeightInput('1,2345')).toBe(1.2345)
    expect(parseWeightInput('1234,567')).toBe(1234.567)
    expect(parseWeightInput('1.234')).toBe(1.234)
    expect(getWeightInputHint('abc')).toBeNull()
    expect(getWeightInputHint('12,5')).toBeNull()
  })

  it('drops the pending edit of an input that became invalid, but not the others', () => {
    // Typing 1,234 passes through the valid 1,23.
    const pending = { SPY: 1.23, GLD: 40 }
    const stored = { SPY: 60, GLD: 40 }
    expect(revertPendingWeight(['SPY', 'GLD'], stored, pending, 'SPY')).toBeNull()
    expect(revertPendingWeight(['SPY', 'GLD'], stored, { SPY: 1.23, GLD: 30 }, 'SPY')).toEqual({
      SPY: 60,
      GLD: 30,
    })
    expect(revertPendingWeight(['SPY', 'GLD'], {}, { SPY: 1.23, GLD: 50 }, 'SPY')).toBeNull()
    expect(revertPendingWeight(['SPY', 'GLD'], stored, null, 'SPY')).toBeNull()
  })

  it('previews exactly the weights that are or will be stored', () => {
    const tickers = ['SPY', 'GLD', 'TLT']
    const stored = [33.3333, 40, 10]
    expect(
      previewPortfolioWeights(tickers, { SPY: '33.3333', GLD: '1,234', TLT: '0.123456' }, stored)
    ).toEqual([33.3333, 40, 0.1235])
    expect(previewPortfolioWeights(tickers, {}, stored)).toEqual(stored)
    expect(buildWeightDrafts(tickers, { SPY: 33.3333, GLD: 40, TLT: 10 }).SPY).toBe('33.3333')
  })

  it('names the rebalancing period and falls back to neutral words', () => {
    expect(getPortfolioPeriodLabels('daily')).toEqual({ adverb: 'Daily', dates: 'common days' })
    expect(getPortfolioPeriodLabels('monthly')).toEqual({ adverb: 'Monthly', dates: 'common months' })
    expect(getPortfolioPeriodLabels('quarterly').dates).toBe('common quarters')
    expect(getPortfolioPeriodLabels(null)).toEqual({ adverb: 'Periodically', dates: 'common dates' })
  })

  it('shows the first day of a period as the period', () => {
    expect(formatPortfolioDate('2021-06-01', 'daily')).toBe('2021-06-01')
    expect(formatPortfolioDate('2021-05-31', 'weekly')).toBe('week of 2021-05-31')
    expect(formatPortfolioDate('2021-06-01', 'monthly')).toBe('Jun 2021')
    expect(formatPortfolioDate('2021-04-01', 'quarterly')).toBe('Q2 2021')
    expect(formatPortfolioDate('2021-01-01', 'yearly')).toBe('2021')
    expect(formatPortfolioDate('2021-01-01', null)).toBe('2021-01-01')
    expect(getPortfolioHoverFormat('monthly')).toBe('%b %Y')
    expect(getPortfolioHoverFormat('daily')).toBeUndefined()
  })

  it('knows when an empty portfolio is only waiting for data', () => {
    const noData = [{ ticker: 'SPY', reason: 'no_data' as const }]
    const pending = (reason: 'no_assets' | 'no_common_dates' | null, excluded = noData) =>
      getPortfolioPending({ reason, excluded }, { SPY: 60, GLD: 40 }, ['SPY'])
    expect(pending('no_assets')).toEqual(['SPY'])
    expect(pending('no_common_dates', [])).toEqual(['SPY'])
    expect(pending(null)).toEqual([]) // there is something to show
    expect(getPortfolioPending({ reason: 'no_assets', excluded: noData }, { SPY: 60 }, [])).toEqual([])
    // Neither a rate nor an asset without weight will fill the portfolio.
    expect(
      getPortfolioPending(
        { reason: 'no_assets', excluded: [{ ticker: 'FRED:DGS10', reason: 'not_investable' }] },
        { 'FRED:DGS10': 100 },
        ['FRED:DGS10']
      )
    ).toEqual([])
    expect(getPortfolioPending({ reason: 'no_common_dates', excluded: [] }, { SPY: 0 }, ['SPY'])).toEqual([])
  })

  it('calls an excluded asset loading only when its data is what is missing', () => {
    expect(isExclusionPending({ ticker: 'SPY', reason: 'no_data' }, ['SPY'])).toBe(true)
    expect(isExclusionPending({ ticker: 'SPY', reason: 'no_data' }, [])).toBe(false)
    expect(isExclusionPending({ ticker: 'FRED:DGS10', reason: 'not_investable' }, ['FRED:DGS10'])).toBe(false)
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
    // Shown in parentheses after the ticker
    for (const reason of ['not_investable', 'no_data', 'non_positive_price', 'no_variation'] as const) {
      expect(formatPortfolioExclusionReason(reason)).not.toMatch(/[()]/)
    }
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

describe('portfolio benchmark', () => {
  it('is loaded only when the view needs it and nothing else provides it', () => {
    expect(getPortfolioBenchmarkToLoad('portfolio', ['GLD'], 'SPY')).toBe('SPY')
    expect(getPortfolioBenchmarkToLoad('overview', ['GLD'], 'SPY')).toBeNull()
    expect(getPortfolioBenchmarkToLoad('portfolio', ['GLD', 'SPY'], 'SPY')).toBeNull()
    expect(getPortfolioBenchmarkToLoad('portfolio', [], 'SPY')).toBeNull()
    expect(getPortfolioBenchmarkToLoad('portfolio', ['GLD'], 'CSV:Fund')).toBeNull()
  })

  it('describes the period in the terms of the portfolio dates', () => {
    const dates = ['2025-01-01', '2025-03-01']
    expect(formatBenchmarkPeriod({ dates, observations: 2, frequency: 'monthly' }, 'monthly')).toBe(
      '2 monthly returns, Jan 2025 to Mar 2025'
    )
    // A monthly benchmark compared with a daily portfolio is measured on real days.
    expect(formatBenchmarkPeriod({ dates, observations: 1, frequency: 'monthly' }, 'daily')).toBe(
      '1 monthly return, 2025-01-01 to 2025-03-01'
    )
  })

  it('explains a missing comparison', () => {
    expect(formatBenchmarkReason({ ticker: 'FRED:DGS10', reason: 'not_investable' })).toMatch(/rate/)
    expect(formatBenchmarkReason({ ticker: 'CSV:x', reason: 'no_data' })).toMatch(/not imported/)
  })
})

describe('weight presets', () => {
  const preset: WeightPresetResponse = {
    method: 'min_variance',
    weights: { GLD: 0.333333, TLT: 0.666667 },
    excluded: [{ ticker: 'FRED:DGS10', reason: 'not_investable' }],
    reason: null,
    start: '2024-01-01',
    end: '2025-12-01',
    observations: 23,
    frequency: 'monthly',
    limited_by: 'TLT',
    note: '',
    data_version: 'abc123def456',
    holdout: null,
  }

  it('turns fractions into input weights, with 0 for what was left out', () => {
    expect(presetToWeights(['FRED:DGS10', 'GLD', 'TLT'], preset)).toEqual({
      'FRED:DGS10': 0,
      GLD: 33.3333,
      TLT: 66.6667,
    })
  })

  it('says what the weights were fitted to, or why there are none', () => {
    expect(formatPresetBasis(preset)).toBe(
      'Minimum variance, fitted to 23 monthly returns, Jan 2024 to Dec 2025 (start limited by TLT). ' +
        'Set to 0: FRED:DGS10 (not investable: rate, spread, index, or economic level).'
    )
    // Omits exclusions already listed in the portfolio Excluded banner
    expect(
      formatPresetBasis(preset, [{ ticker: 'FRED:DGS10', reason: 'not_investable' }])
    ).toBe(
      'Minimum variance, fitted to 23 monthly returns, Jan 2024 to Dec 2025 (start limited by TLT).'
    )
    // Keeps preset-only exclusions (such as no_variation) or different reasons
    expect(
      formatPresetBasis(
        {
          ...preset,
          excluded: [
            { ticker: 'FRED:DGS10', reason: 'not_investable' },
            { ticker: 'FLAT', reason: 'no_variation' },
          ],
        },
        [{ ticker: 'FRED:DGS10', reason: 'not_investable' }]
      )
    ).toBe(
      'Minimum variance, fitted to 23 monthly returns, Jan 2024 to Dec 2025 (start limited by TLT). ' +
        'Set to 0: FLAT (price never changed).'
    )
    expect(
      formatPresetBasis(preset, [{ ticker: 'FRED:DGS10', reason: 'no_data' }])
    ).toContain('Set to 0: FRED:DGS10')
    expect(formatPresetReason({ ...preset, reason: 'too_few_observations' })).toMatch(
      /Only 23 common monthly returns/
    )
  })

  it('distinguishes in-sample, partly in-sample, and other range against the displayed portfolio', () => {
    const range = '2024-01-01 2025-12-31'
    const matchingPortfolio = {
      dates: ['2024-01-01', '2025-06-01', '2025-12-01'],
      frequency: 'monthly' as const,
      reason: null,
    }

    expect(getPresetSampleStatus(preset, range, range, matchingPortfolio)).toBe('in_sample')
    expect(getPresetSampleStatus(preset, range, '2025-01-01 2025-12-31', matchingPortfolio)).toBe(
      'other_range'
    )

    // Different start date (e.g. a late asset received 0 weight and no longer cuts history)
    expect(
      getPresetSampleStatus(preset, range, range, {
        ...matchingPortfolio,
        dates: ['2023-01-01', '2025-12-01'],
      })
    ).toBe('partly_in_sample')

    // Different end date
    expect(
      getPresetSampleStatus(preset, range, range, {
        ...matchingPortfolio,
        dates: ['2024-01-01', '2025-12-15'],
      })
    ).toBe('partly_in_sample')

    // Different frequency (e.g. a monthly asset received 0 weight so the portfolio runs daily)
    expect(
      getPresetSampleStatus(preset, range, range, {
        ...matchingPortfolio,
        frequency: 'daily',
      })
    ).toBe('partly_in_sample')

    // While portfolio data is absent or errored on the same range, stays in_sample
    expect(getPresetSampleStatus(preset, range, range, null)).toBe('in_sample')
    expect(
      getPresetSampleStatus(preset, range, range, {
        dates: [],
        frequency: null,
        reason: 'no_assets',
      })
    ).toBe('in_sample')

    expect(getPresetSampleTag('in_sample')).toBe('In-sample')
    expect(getPresetSampleTag('partly_in_sample')).toBe('Partly in-sample')
    expect(getPresetSampleTag('other_range')).toBe('Other range')

    expect(getPresetSampleFootnote('in_sample')).toContain('fitted in-sample')
    expect(getPresetSampleFootnote('partly_in_sample')).toContain('partly in-sample')
    expect(getPresetSampleFootnote('other_range')).toBe('')
  })

  it('detects when portfolio data_version changed since the preset was fitted, only on the same range', () => {
    const same = '2024-01-01 2025-12-31'
    const other = '2025-01-01 2025-12-31'
    expect(isPresetDataStale({ data_version: 'aaa111' }, { data_version: 'aaa111' }, same, same)).toBe(
      false
    )
    expect(isPresetDataStale({ data_version: 'aaa111' }, { data_version: 'bbb222' }, same, same)).toBe(
      true
    )
    expect(
      isPresetDataStale({ data_version: 'aaa111' }, { data_version: 'bbb222' }, same, other)
    ).toBe(false)
    expect(isPresetDataStale(null, { data_version: 'aaa111' }, same, same)).toBe(false)
    expect(isPresetDataStale({ data_version: 'aaa111' }, null, same, same)).toBe(false)
    expect(isPresetDataStale({ data_version: '' }, { data_version: 'aaa111' }, same, same)).toBe(
      false
    )
  })
})

describe('calendar returns', () => {
  const row = (period: string, value: number | null, partial = false): CalendarReturn => ({
    period,
    start: `${period}-01`,
    end: `${period}-28`,
    return: value,
    partial,
  })

  it('joins the benchmark by period, newest first', () => {
    const benchmark = {
      calendar_returns: {
        // Ends earlier, where the portfolio had gained 2.5% and not yet 3%.
        monthly: [{ ...row('2025-02', 0.01), end: '2025-02-21', portfolio_return: 0.025 }],
        yearly: [],
      },
    } as unknown as PortfolioBenchmark
    const data = {
      calendar_returns: {
        monthly: [row('2025-01', -0.02, true), row('2025-02', 0.03)],
        yearly: [row('2025', 0.0094)],
      },
      benchmark,
    }
    const [feb, jan] = buildCalendarReturnRows(data, 'monthly')
    expect(feb).toMatchObject({ label: 'Feb 2025', portfolio: 0.03, benchmark: 0.01 })
    expect(feb.difference).toBeCloseTo(0.015)
    expect(feb.span).toBe('2025-02-01 to 2025-02-28')
    expect(feb.benchmarkSpan).toBe('2025-02-01 to 2025-02-21')
    expect(jan).toMatchObject({
      label: 'Jan 2025',
      benchmark: null,
      difference: null,
      benchmarkSpan: null,
      partial: true,
      span: '2025-01-01 to 2025-01-28',
    })
    expect(buildCalendarReturnRows({ ...data, benchmark: null }, 'yearly')[0].label).toBe('2025')
  })

  it('fits the drawdown axis to the deeper of both lines', () => {
    expect(computePortfolioDrawdownYRange([0, -0.1], [0, -0.3])).toEqual(
      computePortfolioDrawdownYRange([0, -0.3])
    )
  })
})

describe('holdout check', () => {
  const holdout: PresetHoldout = {
    reason: null,
    needed: null,
    frequency: 'monthly',
    fit: { start: '2020-01-01', end: '2023-07-01', observations: 42 },
    test: { start: '2023-08-01', end: '2025-01-01', observations: 18 },
    weights: { SPY: 1 },
    excluded: [{ ticker: 'NEW', reason: 'no_variation' }],
    preset: null,
    equal_weight: null,
    walk_forward: null,
  }

  it('names both spans and the assets left out', () => {
    expect(formatHoldoutBasis(holdout)).toBe(
      'Refitted to the first 42 returns (Jan 2020 to Jul 2023), then tested on the next 18 (Aug 2023 to Jan 2025), rebalanced to the same weights every period.' +
        ' Left out of both mixes, no price change before the split: NEW.'
    )
  })

  it('says which part is too short', () => {
    expect(formatHoldoutReason({ ...holdout, reason: 'too_few_fit', needed: 50 })).toContain(
      'first 70% has 42 returns, and fitting needs 50'
    )
    expect(formatHoldoutReason({ ...holdout, reason: 'too_few_test', needed: 10 })).toContain(
      'last 30% has 18 returns, and the test needs 10'
    )
    expect(formatHoldoutReason({ ...holdout, reason: 'no_assets' })).toContain('no asset has price')
  })
  const result = { total_return: 0.01, ann_return: 0.1, ann_vol: 0.1, sharpe: 1, max_drawdown: -0.02 }
  const part = { start: '2024-01-01', end: '2024-02-01', observations: 20 }
  const split = { fit: part, test: part, weights: {}, excluded: [], preset: result, equal_weight: result }
  const walk: WalkForward = {
    reason: null,
    needed: null,
    frequency: 'monthly',
    observations: 200,
    splits: [split, split, split],
    higher_return: 1,
    return_tests: 3,
    lower_volatility: 3,
    volatility_tests: 3,
  }

  it('counts how often the preset beat equal weight', () => {
    expect(formatWalkForward(walk)).toBe(
      'Refitted before each test to all earlier monthly returns. The preset beat equal weight on return in 1 of 3 tests, and had lower volatility in 3 of 3.'
    )
  })

  it('counts only the tests that compare two mixes, and says so', () => {
    const uncounted =
      ' Not counted: tests with a single asset, where both mixes are the same, or without a figure for both.'
    expect(
      formatWalkForward({ ...walk, return_tests: 1, lower_volatility: 1, volatility_tests: 2 })
    ).toBe(
      'Refitted before each test to all earlier monthly returns. The preset beat equal weight on return in 1 of 1 test, and had lower volatility in 1 of 2.' +
        uncounted
    )
    expect(
      formatWalkForward({ ...walk, higher_return: 0, return_tests: 0, volatility_tests: 3 })
    ).toContain('The preset had lower volatility in 3 of 3 tests.' + uncounted)
    expect(
      formatWalkForward({
        ...walk,
        higher_return: 0,
        return_tests: 0,
        lower_volatility: 0,
        volatility_tests: 0,
      })
    ).toContain('No test can compare the preset with equal weight.' + uncounted)
  })

  it('names the assets that some of the splits left out', () => {
    const late = { ...split, excluded: [{ ticker: 'NEW', reason: 'no_variation' as const }] }
    expect(formatWalkForward({ ...walk, splits: [late, late, split] })).toContain(
      ' Left out of tests before their first price change: NEW.'
    )
  })

  it('says why there is no walk-forward result', () => {
    expect(
      formatWalkForward({ ...walk, reason: 'too_few_returns', needed: 39, observations: 35, splits: [] })
    ).toBe('Not enough data for repeated tests: they need 39 monthly returns, and the range has 35.')
    expect(formatWalkForward({ ...walk, reason: 'no_assets', splits: [] })).toContain('no asset has price')
  })
})

describe('formatPrintLoadWarning', () => {
  const status = (state: 'ok' | 'error' | 'no_data' | 'running') => ({
    state,
    detail: null,
    jobId: null,
    startedAt: 0,
  })

  it('repeats what the chips say about loads that did not succeed', () => {
    const statuses = { A: status('error'), B: status('ok'), C: status('running'), D: status('no_data') }
    expect(formatPrintLoadWarning(['A', 'B', 'C', 'D'], statuses)).toBe(
      'When this was printed, the latest load failed for A; the latest load found no data for D; data was still loading for C. Older stored prices may have been used.'
    )
  })

  it('is silent when every load succeeded', () => {
    expect(formatPrintLoadWarning(['B', 'E'], { B: status('ok'), Z: status('error') })).toBeNull()
  })
})

describe('getCalendarVisibility', () => {
  it('does not offer a toggle when all rows fit within the collapsed limit', () => {
    expect(CALENDAR_COLLAPSED_ROWS).toBe(12)
    expect(getCalendarVisibility(5, 'monthly', false)).toEqual({
      visibleCount: 5,
      hiddenCount: 0,
      canToggle: false,
      summaryText: '',
      buttonLabel: '',
    })
    expect(getCalendarVisibility(12, 'monthly', false)).toEqual({
      visibleCount: 12,
      hiddenCount: 0,
      canToggle: false,
      summaryText: '',
      buttonLabel: '',
    })
  })

  it('collapses long tables with a clear count and show-all label', () => {
    expect(getCalendarVisibility(24, 'monthly', false)).toEqual({
      visibleCount: 12,
      hiddenCount: 12,
      canToggle: true,
      summaryText: 'Showing 12 of 24 months',
      buttonLabel: 'Show all 24 months',
    })
    expect(getCalendarVisibility(15, 'yearly', false)).toEqual({
      visibleCount: 12,
      hiddenCount: 3,
      canToggle: true,
      summaryText: 'Showing 12 of 15 years',
      buttonLabel: 'Show all 15 years',
    })
  })

  it('shows all rows and offers a collapse label when expanded', () => {
    expect(getCalendarVisibility(24, 'monthly', true)).toEqual({
      visibleCount: 24,
      hiddenCount: 0,
      canToggle: true,
      summaryText: 'Showing all 24 months',
      buttonLabel: 'Show latest 12',
    })
  })
})

describe('buildPortfolioPrintSummary', () => {
  it('summarises requested range, actual period, benchmark and active preset', () => {
    expect(
      buildPortfolioPrintSummary({
        requestedStart: '2021-01-01',
        requestedEnd: '2025-12-31',
        actualStart: '2021-01-04',
        actualEnd: '2025-12-31',
        observations: 1250,
        frequency: 'daily',
        benchmarkTicker: 'SPY',
        benchmarkPeriod: '2021-01-04 to 2025-12-31',
        presetMethod: 'min_variance',
        presetStatus: 'partly_in_sample',
      })
    ).toEqual({
      requestedRange: '2021-01-01 to 2025-12-31',
      actualPeriod: '2021-01-04 to 2025-12-31 (1,250 common days)',
      rebalanceLabel: 'Daily rebalanced',
      benchmarkLabel: 'SPY (2021-01-04 to 2025-12-31)',
      presetLabel: 'Minimum variance — Partly in-sample',
    })
  })

  it('handles missing actual period, benchmark and preset cleanly', () => {
    expect(
      buildPortfolioPrintSummary({
        requestedStart: '2024-01-01',
        requestedEnd: '2024-12-31',
        actualStart: null,
        actualEnd: null,
        observations: 0,
        frequency: 'monthly',
        benchmarkTicker: null,
        benchmarkPeriod: null,
        presetMethod: null,
        presetStatus: null,
      })
    ).toEqual({
      requestedRange: '2024-01-01 to 2024-12-31',
      actualPeriod: null,
      rebalanceLabel: 'Monthly rebalanced',
      benchmarkLabel: null,
      presetLabel: null,
    })
  })
})
