import { describe, expect, it } from 'vitest'
import {
  buildCcfAlt,
  buildPairSeriesAlt,
  buildPerformanceAlt,
  buildPortfolioChartAlt,
  buildRiskContributionAlt,
  buildRollingPairAlt,
  buildScatterAlt,
  buildSpreadAlt,
  sampleSeriesIndices,
} from '../src/utils/chartAlt.ts'

describe('chartAlt utilities', () => {
  it('samples series indices keeping start, end, and extrema within maxRows', () => {
    expect(sampleSeriesIndices(5, 16)).toEqual([0, 1, 2, 3, 4])
    const sampled = sampleSeriesIndices(100, 12, [17, 83])
    expect(sampled[0]).toBe(0)
    expect(sampled[sampled.length - 1]).toBe(99)
    expect(sampled).toContain(17)
    expect(sampled).toContain(83)
    expect(sampled.length).toBeLessThanOrEqual(12)
    expect([...sampled].sort((a, b) => a - b)).toEqual(sampled)
  })

  it('builds performance and drawdown chart alternatives', () => {
    const series = [
      {
        ticker: 'SPY',
        dates: ['2025-01-02', '2025-06-02', '2025-12-01'],
        index: [100, 108, 115.5],
        drawdown: [0, -0.04, -0.01],
      },
      {
        ticker: 'TLT',
        dates: ['2025-01-02', '2025-06-02', '2025-12-01'],
        index: [100, 96, 94.2],
        drawdown: [0, -0.095, -0.06],
      },
    ]

    const idxAlt = buildPerformanceAlt(series, 'index', '2025-01-02', '2025-12-01')
    expect(idxAlt.rows).toHaveLength(2)
    expect(idxAlt.summary).toContain('SPY (115.50)')
    expect(idxAlt.summary).toContain('TLT (94.20)')
    expect(idxAlt.rows[0].cells.latest).toBe('115.50')

    const ddAlt = buildPerformanceAlt(series, 'drawdown', '2025-01-02', '2025-12-01')
    expect(ddAlt.summary).toContain('TLT (-9.5%)')
    expect(ddAlt.rows[1].cells.worst).toBe('-9.5%')
  })

  it('builds pair series alternative handling mixed price and rate kinds', () => {
    const alt = buildPairSeriesAlt(
      { a: 'SPY', b: 'FRED:DGS10' },
      {
        dates: ['2025-01-02', '2025-02-03', '2025-03-03'],
        a: [100, 103.5, 106.2],
        b: [4.1, 4.35, 4.2],
        a_kind: 'price',
        b_kind: 'rate',
      }
    )
    expect(alt.columns.map((c) => c.label)).toEqual([
      'Date',
      'SPY (base 100)',
      'FRED:DGS10 (level)',
    ])
    expect(alt.rows).toHaveLength(3)
    expect(alt.summary).toContain('SPY (base 100)')
    expect(alt.summary).toContain('FRED:DGS10 (level)')
  })

  it('builds rolling correlation & beta alternative with per-chart summaries', () => {
    const alt = buildRollingPairAlt(
      { a: 'SPY', b: 'GLD' },
      {
        dates: ['2025-07-01', '2025-08-01', '2025-09-01'],
        corr: [0.2, 0.55, 0.4],
        beta: [0.8, 1.1, 0.95],
      },
      90
    )
    expect(alt.corrSummary).toContain('+0.400')
    expect(alt.betaSummary).toContain('0.95')
    expect(alt.rows).toHaveLength(3)
  })

  it('builds scatter, CCF, and cointegration spread alternatives', () => {
    const scatter = buildScatterAlt(
      { a: 'SPY', b: 'GLD' },
      {
        points: [
          { date: '2025-01-02', x: -0.01, y: -0.008 },
          { date: '2025-01-03', x: 0.02, y: 0.016 },
        ],
        beta: 0.85,
        alpha: 0.0005,
        r2: 0.72,
        n: 2,
        x_label: 'GLD return',
        y_label: 'SPY return',
      }
    )
    expect(scatter.summary).toContain('β = 0.85')
    expect(scatter.rows).toHaveLength(2)

    const ccf = buildCcfAlt(
      { a: 'SPY', b: 'GLD' },
      {
        lags: [
          { lag: -1, corr: 0.05 },
          { lag: 0, corr: 0.52 },
          { lag: 1, corr: 0.21 },
        ],
        n: 200,
        bound: 0.139,
        threshold: 0.25,
        best: { lag: 0, corr: 0.52, significant: true },
      },
      'trading day'
    )
    expect(ccf.rows).toHaveLength(3)
    expect(ccf.rows[1].cells.note).toBe('Exceeds multi-lag threshold')
    expect(ccf.rows[2].cells.note).toBe('Exceeds 95% bound')
    expect(ccf.rows[0].cells.note).toBe('Within 95% bound')

    const unbounded = buildCcfAlt(
      { a: 'SPY', b: 'GLD' },
      { lags: [{ lag: 0, corr: 0.05 }, { lag: 1, corr: null }], n: 3, bound: null, threshold: null, best: null },
      'trading day'
    )
    expect(unbounded.rows.map((row) => row.cells.note)).toEqual(['—', 'Unavailable'])

    const spread = buildSpreadAlt(
      { a: 'SPY', b: 'GLD' },
      {
        is_cointegrated: false,
        p_value: 0.3,
        interpretation: 'No cointegration',
        hedge_ratio: 0.9,
        intercept: 0.1,
        half_life: null,
        spread: { dates: ['2025-01-02', '2025-01-03'], z: [-2.15, 0.45] },
      }
    )
    expect(spread.summary).toContain('1 observation at or beyond ±2σ')
    expect(spread.rows[0].cells.z).toBe('-2.15σ')
  })

  it('builds portfolio growth/drawdown and risk contribution alternatives', () => {
    const portfolioData = {
      dates: ['2025-07-01', '2025-08-01', '2025-09-01'],
      index: [100, 104, 108.5],
      drawdown: [0, -0.02, -0.005],
      calendar_returns: { monthly: [], yearly: [] },
      ann_return: 0.12,
      ann_vol: 0.1,
      sharpe: 1.2,
      risk_free: null,
      max_drawdown: -0.02,
      risk_contribution: { SPY: 0.65, TLT: 0.35 },
      excluded: [],
      weights: { SPY: 0.5, TLT: 0.5 },
      reason: null,
      limited_by: null,
      end_limited_by: null,
      stale_in_last_period: [],
      frequency: 'monthly' as const,
      frequency_limited_by: null,
      benchmark: {
        ticker: 'SPY',
        reason: null,
        dates: ['2025-07-01', '2025-08-01', '2025-09-01'],
        index: [100, 102, 106],
        drawdown: [0, -0.03, 0],
        calendar_returns: { monthly: [], yearly: [] },
        beta: 0.7,
        ann_return: 0.1,
        portfolio_ann_return: 0.12,
        tracking_difference: 0.02,
        tracking_error: 0.05,
        observations: 2,
        frequency: 'monthly' as const,
        stale_in_last_period: [],
      },
      data_version: 'v1',
    }

    const growthAlt = buildPortfolioChartAlt(portfolioData, 'index')
    expect(growthAlt.columns.map((c) => c.key)).toEqual(['date', 'portfolio', 'benchmark'])
    expect(growthAlt.rows[0].cells.date).toBe('Jul 2025')
    expect(growthAlt.summary).toContain('108.50')
    expect(growthAlt.summary).toContain('SPY benchmark ended at 106.00')

    const ddAlt = buildPortfolioChartAlt(portfolioData, 'drawdown')
    expect(ddAlt.summary).toContain('deepest -2.0%')

    const riskAlt = buildRiskContributionAlt([
      { ticker: 'SPY', weightPct: 50, riskPct: 65 },
      { ticker: 'TLT', weightPct: 50, riskPct: 35 },
    ])
    expect(riskAlt.rows).toHaveLength(2)
    expect(riskAlt.summary).toContain('SPY (65.0% of variance vs 50.0% weight)')
    expect(riskAlt.rows[0].cells.diff).toBe('+15.0')
  })
})
