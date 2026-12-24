import { describe, expect, it } from 'vitest'
import {
  formatAnnVol,
  formatLevel,
  formatSignedChange,
  formatSignedPercent,
  getMissingStatTickers,
  getSignedTone,
  sortAssetStats,
} from '../src/utils/assetStats.ts'
import type { AssetStatRow } from '../src/api/marketApi.ts'

const SAMPLE_ROWS: AssetStatRow[] = [
  {
    ticker: 'SPY',
    kind: 'price',
    investable: true,
    observations: 252,
    start: '2025-01-02',
    end: '2025-12-31',
    last: 580.1,
    total_return: 0.145,
    ann_return: 0.146,
    ann_vol: 0.15,
    sharpe: 0.97,
    max_drawdown: -0.08,
    change: 73.5,
  },
  {
    ticker: 'FRED:DGS10',
    kind: 'rate',
    investable: false,
    observations: 250,
    start: '2025-01-02',
    end: '2025-12-31',
    last: 4.25,
    total_return: null,
    ann_return: null,
    ann_vol: 0.85,
    sharpe: null,
    max_drawdown: null,
    change: -0.35,
  },
  {
    ticker: 'FRED:T10Y2Y',
    kind: 'rate',
    investable: false,
    observations: 250,
    start: '2025-01-02',
    end: '2025-12-31',
    last: 0.45,
    total_return: null,
    ann_return: null,
    ann_vol: 0.42,
    sharpe: null,
    max_drawdown: null,
    change: 0.6,
  },
  {
    ticker: 'TLT',
    kind: 'price',
    investable: true,
    observations: 252,
    start: '2025-01-02',
    end: '2025-12-31',
    last: 91.2,
    total_return: -0.052,
    ann_return: -0.052,
    ann_vol: 0.14,
    sharpe: -0.37,
    max_drawdown: -0.16,
    change: -5.0,
  },
]

describe('assetStats utilities', () => {
  it('sorts numerically and always pushes null metrics to the bottom', () => {
    const desc = sortAssetStats(SAMPLE_ROWS, 'total_return', 'desc')
    expect(desc.map((r) => r.ticker)).toEqual(['SPY', 'TLT', 'FRED:DGS10', 'FRED:T10Y2Y'])

    const asc = sortAssetStats(SAMPLE_ROWS, 'total_return', 'asc')
    expect(asc.map((r) => r.ticker)).toEqual(['TLT', 'SPY', 'FRED:DGS10', 'FRED:T10Y2Y'])

    const byTicker = sortAssetStats(SAMPLE_ROWS, 'ticker', 'asc')
    expect(byTicker.map((r) => r.ticker)).toEqual(['FRED:DGS10', 'FRED:T10Y2Y', 'SPY', 'TLT'])
  })

  it('groups price and rate series separately when sorting unit-dependent columns (last, change, ann_vol)', () => {
    // Ann. Vol: rate 0.85 lvl must NOT sort ahead of price 15.0%
    const byVolDesc = sortAssetStats(SAMPLE_ROWS, 'ann_vol', 'desc')
    expect(byVolDesc.map((r) => r.ticker)).toEqual(['SPY', 'TLT', 'FRED:DGS10', 'FRED:T10Y2Y'])

    const byVolAsc = sortAssetStats(SAMPLE_ROWS, 'ann_vol', 'asc')
    expect(byVolAsc.map((r) => r.ticker)).toEqual(['TLT', 'SPY', 'FRED:T10Y2Y', 'FRED:DGS10'])

    // Last: ascending still keeps price rows grouped ahead of rate rows
    const byLastAsc = sortAssetStats(SAMPLE_ROWS, 'last', 'asc')
    expect(byLastAsc.map((r) => r.ticker)).toEqual(['TLT', 'SPY', 'FRED:T10Y2Y', 'FRED:DGS10'])

    // Change: descending sorts prices by price change, then rates by rate change
    const byChangeDesc = sortAssetStats(SAMPLE_ROWS, 'change', 'desc')
    expect(byChangeDesc.map((r) => r.ticker)).toEqual(['SPY', 'TLT', 'FRED:T10Y2Y', 'FRED:DGS10'])
  })

  it('uses significant digits for tiny prices and changes instead of 0.0000', () => {
    expect(formatLevel(0.00001234)).toBe('0.00001234')
    expect(formatLevel(0.000000456)).toBe('4.560e-7')
    expect(formatLevel(0.00001234)).not.toBe('0.0000')
    expect(formatSignedChange(0.00001234, 'price')).toBe('+0.00001234')
    expect(formatSignedChange(-0.00001234, 'price')).toBe('-0.00001234')
    expect(formatSignedChange(0.0025, 'rate')).toBe('+0.00250')
    expect(formatAnnVol(0.0045, 'rate')).toBe('0.00450 lvl')
  })

  it('formats signed percentages, levels, rate volatility, tones, and missing tickers', () => {
    expect(formatSignedPercent(0.145)).toBe('+14.5%')
    expect(formatSignedPercent(-0.052)).toBe('-5.2%')
    expect(formatSignedPercent(null)).toBe('—')
    expect(formatAnnVol(0.15, 'price')).toBe('15.0%')
    expect(formatAnnVol(0.85, 'rate')).toBe('0.85 lvl')
    expect(formatSignedChange(0.35, 'rate')).toBe('+0.35')
    expect(formatSignedChange(-5.0, 'price')).toBe('-5.00')
    expect(formatSignedChange(-47787.14, 'price')).toBe('-47,787.14')
    expect(formatLevel(4.25)).toBe('4.250')
    expect(formatLevel(1250.5)).toBe('1,250.50')
    expect(getSignedTone(0.01)).toBe('positive')
    expect(getSignedTone(-0.01)).toBe('negative')
    expect(getSignedTone(0)).toBe('neutral')
    expect(getSignedTone(null)).toBe('neutral')

    expect(getMissingStatTickers(['SPY', 'NODATA', 'TLT', 'BAD'], SAMPLE_ROWS)).toEqual([
      'NODATA',
      'BAD',
    ])
  })
})
