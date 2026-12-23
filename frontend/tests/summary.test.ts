import { describe, expect, it } from 'vitest'
import type {
  AssetStatRow,
  CorrelationMatrixResponse,
  DiversificationResponse,
} from '../src/api/marketApi.ts'
import { buildOverviewSummary, type SummaryPairSegment } from '../src/utils/summary.ts'

function makeStat(overrides: Partial<AssetStatRow> & { ticker: string }): AssetStatRow {
  return {
    kind: 'price',
    investable: true,
    observations: 250,
    start: '2025-01-02',
    end: '2025-12-31',
    last: 100,
    total_return: 0.1,
    ann_return: 0.1,
    ann_vol: 0.15,
    sharpe: 0.67,
    max_drawdown: -0.08,
    change: 10,
    ...overrides,
  }
}

const fullMatrix: CorrelationMatrixResponse = {
  tickers: ['SPY', 'QQQ', 'TLT', 'BTC-USD', 'FRED:DGS10'],
  missing: [],
  window: 90,
  order: ['SPY', 'QQQ', 'BTC-USD', 'TLT', 'FRED:DGS10'],
  matrix: {
    SPY: { SPY: 1, QQQ: 0.92, TLT: -0.48, 'BTC-USD': 0.46, 'FRED:DGS10': 0.15 },
    QQQ: { SPY: 0.92, QQQ: 1, TLT: -0.35, 'BTC-USD': 0.51, 'FRED:DGS10': 0.11 },
    TLT: { SPY: -0.48, QQQ: -0.35, TLT: 1, 'BTC-USD': -0.2, 'FRED:DGS10': -0.84 },
    'BTC-USD': { SPY: 0.46, QQQ: 0.51, TLT: -0.2, 'BTC-USD': 1, 'FRED:DGS10': 0.05 },
    'FRED:DGS10': { SPY: 0.15, QQQ: 0.11, TLT: -0.84, 'BTC-USD': 0.05, 'FRED:DGS10': 1 },
  },
  changes: {
    SPY: { SPY: 0, QQQ: 0.04, TLT: -0.12, 'BTC-USD': 0.34, 'FRED:DGS10': 0.02 },
    QQQ: { SPY: 0.04, QQQ: 0, TLT: -0.05, 'BTC-USD': 0.18, 'FRED:DGS10': -0.01 },
    TLT: { SPY: -0.12, QQQ: -0.05, TLT: 0, 'BTC-USD': -0.08, 'FRED:DGS10': -0.03 },
    'BTC-USD': { SPY: 0.34, QQQ: 0.18, TLT: -0.08, 'BTC-USD': 0, 'FRED:DGS10': 0.01 },
    'FRED:DGS10': { SPY: 0.02, QQQ: -0.01, TLT: -0.03, 'BTC-USD': 0.01, 'FRED:DGS10': 0 },
  },
  observations: {
    SPY: { SPY: 90, QQQ: 90, TLT: 90, 'BTC-USD': 90, 'FRED:DGS10': 90 },
    QQQ: { SPY: 90, QQQ: 90, TLT: 90, 'BTC-USD': 90, 'FRED:DGS10': 90 },
    TLT: { SPY: 90, QQQ: 90, TLT: 90, 'BTC-USD': 90, 'FRED:DGS10': 90 },
    'BTC-USD': { SPY: 90, QQQ: 90, TLT: 90, 'BTC-USD': 90, 'FRED:DGS10': 90 },
    'FRED:DGS10': { SPY: 90, QQQ: 90, TLT: 90, 'BTC-USD': 90, 'FRED:DGS10': 90 },
  },
}

const fullStats: AssetStatRow[] = [
  makeStat({ ticker: 'SPY', total_return: 0.184 }),
  makeStat({ ticker: 'QQQ', total_return: 0.241 }),
  makeStat({ ticker: 'TLT', total_return: -0.062 }),
  makeStat({ ticker: 'BTC-USD', total_return: 0.425 }),
  makeStat({ ticker: 'FRED:DGS10', kind: 'rate', investable: false, total_return: null }),
  makeStat({ ticker: 'FRED:CPIAUCSL', kind: 'price', investable: false, total_return: 0.031 }),
]

const fullDiversification: DiversificationResponse = {
  avg_corr: 0.24,
  effective_bets: 3.12,
  n_assets: 4,
  reason: null,
}

describe('buildOverviewSummary', () => {
  it('builds 5 descriptive past-tense sentences with clickable pairs when all data is present', () => {
    const sentences = buildOverviewSummary({
      matrix: fullMatrix,
      stats: fullStats,
      diversification: fullDiversification,
    })

    expect(sentences.map((s) => s.id)).toEqual([
      'tightest-pair',
      'most-negative-pair',
      'largest-change',
      'returns-range',
      'effective-bets',
    ])

    const tightest = sentences[0]
    expect(tightest.text).toContain('SPY × QQQ')
    expect(tightest.text).toContain('+0.92')
    expect(tightest.text).toContain('over the latest 90 common observations')
    expect(tightest.segments.find((seg): seg is SummaryPairSegment => seg.type === 'pair')).toEqual({
      type: 'pair',
      a: 'SPY',
      b: 'QQQ',
    })

    const mostNeg = sentences[1]
    expect(mostNeg.text).toContain('TLT × FRED:DGS10')
    expect(mostNeg.text).toContain('-0.84')
    expect(mostNeg.segments.find((seg): seg is SummaryPairSegment => seg.type === 'pair')).toEqual({
      type: 'pair',
      a: 'TLT',
      b: 'FRED:DGS10',
    })

    const largestChange = sentences[2]
    expect(largestChange.text).toContain('SPY × BTC-USD')
    expect(largestChange.text).toContain('+0.34')
    expect(largestChange.text).toContain('+0.12')
    expect(largestChange.text).toContain('+0.46')
    expect(
      largestChange.segments.find((seg): seg is SummaryPairSegment => seg.type === 'pair')
    ).toEqual({
      type: 'pair',
      a: 'SPY',
      b: 'BTC-USD',
    })

    const returns = sentences[3]
    expect(returns.text).toContain('BTC-USD')
    expect(returns.text).toContain('+42.5%')
    expect(returns.text).toContain('TLT')
    expect(returns.text).toContain('-6.2%')
    expect(returns.text).not.toContain('FRED:DGS10')
    expect(returns.text).not.toContain('FRED:CPIAUCSL')

    const bets = sentences[4]
    expect(bets.text).toContain('4 price assets')
    expect(bets.text).toContain('3.12')
    expect(bets.text).toContain('+0.24')

    const combined = sentences.map((s) => s.text).join(' ').toLowerCase()
    for (const forbidden of ['buy', 'sell', 'should', 'recommend', 'avoid', 'overweight']) {
      expect(combined).not.toContain(forbidden)
    }
  })

  it('returns an empty list when all inputs are missing', () => {
    expect(buildOverviewSummary({})).toEqual([])
    expect(
      buildOverviewSummary({ matrix: null, stats: null, diversification: null })
    ).toEqual([])
  })

  it('omits sentences whose underlying data is missing', () => {
    const posOnlyMatrix: CorrelationMatrixResponse = {
      tickers: ['SPY', 'QQQ'],
      missing: [],
      window: 60,
      order: ['SPY', 'QQQ'],
      matrix: {
        SPY: { SPY: 1, QQQ: 0.85 },
        QQQ: { SPY: 0.85, QQQ: 1 },
      },
      changes: {
        SPY: { SPY: 0, QQQ: null },
        QQQ: { SPY: null, QQQ: 0 },
      },
      observations: {
        SPY: { SPY: 60, QQQ: 60 },
        QQQ: { SPY: 60, QQQ: 60 },
      },
    }

    const sentences = buildOverviewSummary({
      matrix: posOnlyMatrix,
      stats: [makeStat({ ticker: 'FRED:DGS10', kind: 'rate', investable: false, total_return: null })],
      diversification: {
        avg_corr: 0.85,
        effective_bets: null,
        n_assets: 2,
        reason: 'too_few_observations',
      },
    })

    expect(sentences.map((s) => s.id)).toEqual(['tightest-pair'])
  })

  it('handles single investable asset and tied returns gracefully', () => {
    const single = buildOverviewSummary({
      stats: [
        makeStat({ ticker: 'SPY', total_return: 0.123 }),
        makeStat({ ticker: 'FRED:DGS10', kind: 'rate', investable: false, total_return: null }),
      ],
    })
    expect(single).toHaveLength(1)
    expect(single[0].id).toBe('returns-range')
    expect(single[0].text).toContain('SPY')
    expect(single[0].text).toContain('+12.3%')
    expect(single[0].text).not.toContain('lowest')

    const tied = buildOverviewSummary({
      stats: [
        makeStat({ ticker: 'SPY', total_return: 0.1 }),
        makeStat({ ticker: 'GLD', total_return: 0.1 }),
      ],
    })
    expect(tied).toHaveLength(1)
    expect(tied[0].text).toContain('SPY')
    expect(tied[0].text).toContain('GLD')
    expect(tied[0].text).toContain('+10.0%')
  })

  it('formats effective bets without avg_corr when avg_corr is null', () => {
    const sentences = buildOverviewSummary({
      diversification: {
        avg_corr: null,
        effective_bets: 2.5,
        n_assets: 3,
        reason: null,
      },
    })
    expect(sentences).toHaveLength(1)
    expect(sentences[0].id).toBe('effective-bets')
    expect(sentences[0].text).toContain('3 price assets')
    expect(sentences[0].text).toContain('2.50')
    expect(sentences[0].text).not.toContain('average')
  })

  it('omits prior-to-current detail in largest-change when currentCorr is null', () => {
    const deltaOnlyMatrix: CorrelationMatrixResponse = {
      tickers: ['SPY', 'GLD'],
      missing: [],
      window: 90,
      order: ['SPY', 'GLD'],
      matrix: {
        SPY: { SPY: 1, GLD: null },
        GLD: { SPY: null, GLD: 1 },
      },
      changes: {
        SPY: { SPY: 0, GLD: -0.25 },
        GLD: { SPY: -0.25, GLD: 0 },
      },
      observations: {
        SPY: { SPY: 90, GLD: 40 },
        GLD: { SPY: 40, GLD: 90 },
      },
    }

    const sentences = buildOverviewSummary({ matrix: deltaOnlyMatrix })
    expect(sentences.map((s) => s.id)).toEqual(['largest-change'])
    expect(sentences[0].text).toContain('-0.25')
    expect(sentences[0].text).not.toContain('from ')
  })

  it('uses the pair actual observations rather than the requested matrix window', () => {
    const shortObsMatrix: CorrelationMatrixResponse = {
      tickers: ['SPY', 'CSV:MONTHLY'],
      missing: [],
      window: 180,
      order: ['SPY', 'CSV:MONTHLY'],
      matrix: {
        SPY: { SPY: 1, 'CSV:MONTHLY': 0.72 },
        'CSV:MONTHLY': { SPY: 0.72, 'CSV:MONTHLY': 1 },
      },
      changes: {
        SPY: { SPY: 0, 'CSV:MONTHLY': null },
        'CSV:MONTHLY': { SPY: null, 'CSV:MONTHLY': 0 },
      },
      observations: {
        SPY: { SPY: 180, 'CSV:MONTHLY': 24 },
        'CSV:MONTHLY': { SPY: 24, 'CSV:MONTHLY': 24 },
      },
    }

    const sentences = buildOverviewSummary({ matrix: shortObsMatrix })
    expect(sentences).toHaveLength(1)
    expect(sentences[0].text).toContain('24 common observations')
    expect(sentences[0].text).not.toContain('180')
  })

  it('omits tightest and inverse sentences when |rho| is below the minimum threshold', () => {
    const weakMatrix: CorrelationMatrixResponse = {
      tickers: ['SPY', 'GLD', 'TLT'],
      missing: [],
      window: 90,
      order: ['SPY', 'GLD', 'TLT'],
      matrix: {
        SPY: { SPY: 1, GLD: 0.08, TLT: -0.05 },
        GLD: { SPY: 0.08, GLD: 1, TLT: -0.12 },
        TLT: { SPY: -0.05, GLD: -0.12, TLT: 1 },
      },
      changes: {
        SPY: { SPY: 0, GLD: 0, TLT: 0 },
        GLD: { SPY: 0, GLD: 0, TLT: 0 },
        TLT: { SPY: 0, GLD: 0, TLT: 0 },
      },
      observations: {
        SPY: { SPY: 90, GLD: 90, TLT: 90 },
        GLD: { SPY: 90, GLD: 90, TLT: 90 },
        TLT: { SPY: 90, GLD: 90, TLT: 90 },
      },
    }

    expect(buildOverviewSummary({ matrix: weakMatrix })).toEqual([])
  })

  it('names each asset date span when best and worst returns cover materially different periods', () => {
    const differentPeriods = buildOverviewSummary({
      stats: [
        makeStat({
          ticker: 'BTC-USD',
          total_return: 0.425,
          start: '2025-06-01',
          end: '2025-12-31',
        }),
        makeStat({
          ticker: 'TLT',
          total_return: -0.062,
          start: '2025-01-02',
          end: '2025-12-31',
        }),
      ],
    })
    expect(differentPeriods).toHaveLength(1)
    expect(differentPeriods[0].text).toContain('Over different date spans')
    expect(differentPeriods[0].text).toContain('2025-06-01 to 2025-12-31')
    expect(differentPeriods[0].text).toContain('2025-01-02 to 2025-12-31')

    const closePeriods = buildOverviewSummary({
      stats: [
        makeStat({
          ticker: 'BTC-USD',
          total_return: 0.425,
          start: '2025-01-01',
          end: '2025-12-31',
        }),
        makeStat({
          ticker: 'TLT',
          total_return: -0.062,
          start: '2025-01-04',
          end: '2025-12-30',
        }),
      ],
    })
    expect(closePeriods).toHaveLength(1)
    expect(closePeriods[0].text).toContain('Across the selected range')
    expect(closePeriods[0].text).not.toContain('Over different date spans')
  })

  it('gives the actual dates when returns cover only part of the selected range', () => {
    const range = { start: '2020-01-01', end: '2025-12-31' }
    const text = (rows: AssetStatRow[], r = range) =>
      buildOverviewSummary({ stats: rows, range: r })[0].text
    const spy = makeStat({ ticker: 'SPY', total_return: 0.2 })
    const gld = makeStat({ ticker: 'GLD', total_return: 0.1, end: '2025-12-30' })

    expect(text([spy])).toBe('From 2025-01-02 to 2025-12-31, SPY posted a total return of +20.0%.')
    expect(text([spy, gld])).toContain('From 2025-01-02 to 2025-12-31, SPY posted the highest')
    expect(text([spy, { ...gld, total_return: 0.2 }])).toContain('From 2025-01-02 to 2025-12-31, SPY and GLD')
    const ended = { ...spy, start: '2020-01-02', end: '2025-06-30' }
    expect(text([ended])).toContain('From 2020-01-02 to 2025-06-30, SPY')
    // One of them covers the range, the other does not.
    expect(text([spy, { ...gld, start: '2020-01-02' }])).toContain('Over different date spans')
    // A weekend or holiday at either end is not worth reporting.
    expect(text([spy, gld], { start: '2025-01-01', end: '2026-01-04' })).toContain(
      'Across the selected range'
    )
  })

  it('leaves out a largest change that is close to nothing', () => {
    const withChange = (delta: number) =>
      buildOverviewSummary({
        matrix: {
          tickers: ['SPY', 'GLD'],
          matrix: { SPY: { SPY: 1, GLD: 0.1 }, GLD: { SPY: 0.1, GLD: 1 } },
          changes: { SPY: { SPY: 0, GLD: delta }, GLD: { SPY: delta, GLD: 0 } },
          observations: { SPY: { SPY: 90, GLD: 90 }, GLD: { SPY: 90, GLD: 90 } },
        },
      }).map((s) => s.id)
    expect(withChange(0.049)).toEqual([])
    expect(withChange(-0.049)).toEqual([])
    expect(withChange(-0.05)).toEqual(['largest-change'])
  })
})
