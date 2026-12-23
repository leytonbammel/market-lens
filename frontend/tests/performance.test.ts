import { describe, expect, it } from 'vitest'
import {
  computeDrawdownYRange,
  extractPriceSeries,
  getSeriesLineStyle,
  shouldHidePerformanceWeekends,
  toDrawdownPercent,
} from '../src/utils/performance.ts'

describe('performance utils', () => {
  it('extracts price-kind series in selected order and tracks excluded rates and missing tickers', () => {
    const result = extractPriceSeries(['SPY', 'FRED:DGS10', 'GLD', 'MISSING'], {
      GLD: {
        kind: 'price',
        investable: true,
        dates: ['2025-01-02', '2025-01-03'],
        index: [100, 101.5],
        drawdown: [0, 0],
      },
      SPY: {
        kind: 'price',
        investable: true,
        dates: ['2025-01-02', '2025-01-03'],
        index: [100, 99],
        drawdown: [0, -0.01],
      },
      'FRED:DGS10': {
        kind: 'rate',
        investable: false,
        dates: ['2025-01-02', '2025-01-03'],
        index: [4.2, 4.25],
        drawdown: null,
      },
    })

    expect(result.series.map((s) => s.ticker)).toEqual(['SPY', 'GLD'])
    expect(result.excluded).toEqual(['FRED:DGS10'])
    expect(result.missingTickers).toEqual(['MISSING'])
  })

  it('hides weekends only when no plotted price series has weekend or monthly dates', () => {
    const weekdayOnly = [
      {
        ticker: 'SPY',
        dates: ['2025-01-02', '2025-01-03', '2025-01-06'],
        index: [100, 101, 102],
        drawdown: [0, 0, 0],
      },
      {
        ticker: 'GLD',
        dates: ['2025-01-02', '2025-01-03', '2025-01-06'],
        index: [100, 99, 100],
        drawdown: [0, -0.01, 0],
      },
    ]
    expect(shouldHidePerformanceWeekends(weekdayOnly)).toBe(true)

    const withCrypto = [
      ...weekdayOnly,
      {
        ticker: 'BTC-USD',
        dates: ['2025-01-03', '2025-01-04', '2025-01-05'],
        index: [100, 102, 101],
        drawdown: [0, 0, -0.01],
      },
    ]
    expect(shouldHidePerformanceWeekends(withCrypto)).toBe(false)
  })

  it('converts fractional drawdown to percent while preserving nulls and computes y-range', () => {
    expect(toDrawdownPercent([0, -0.12345, null])).toEqual([0, -12.345, null])

    const [minY, maxY] = computeDrawdownYRange([
      {
        ticker: 'SPY',
        dates: ['2025-01-02', '2025-01-03'],
        index: [100, 80],
        drawdown: [0, -0.2],
      },
    ])
    expect(minY).toBeCloseTo(-21.6, 5)
    expect(maxY).toBeGreaterThan(0)
    expect(maxY).toBeLessThan(2)

    const flatRange = computeDrawdownYRange([
      {
        ticker: 'SPY',
        dates: ['2025-01-02'],
        index: [100],
        drawdown: [0],
      },
    ])
    expect(flatRange).toEqual([-1, 0.2])
  })

  it('cycles series palette colors and dash styles deterministically', () => {
    const palette = ['#111', '#222', '#333', '#444', '#555']
    expect(getSeriesLineStyle(0, palette)).toEqual({ color: '#111', dash: 'solid' })
    expect(getSeriesLineStyle(4, palette)).toEqual({ color: '#555', dash: 'solid' })
    expect(getSeriesLineStyle(5, palette)).toEqual({ color: '#111', dash: 'dash' })
  })

  it('excludes price-kind index levels that cannot be held, such as CPI', () => {
    const item = { kind: 'price' as const, dates: ['2025-01-01'], index: [100], drawdown: [0] }
    const out = extractPriceSeries(['SPY', 'FRED:CPIAUCSL'], {
      SPY: { ...item, investable: true },
      'FRED:CPIAUCSL': { ...item, investable: false },
    })
    expect(out.series.map((s) => s.ticker)).toEqual(['SPY'])
    expect(out.excluded).toEqual(['FRED:CPIAUCSL'])
  })
})
