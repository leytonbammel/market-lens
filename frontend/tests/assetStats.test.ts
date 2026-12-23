import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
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
    assert.deepEqual(
      desc.map((r) => r.ticker),
      ['SPY', 'TLT', 'FRED:DGS10', 'FRED:T10Y2Y']
    )

    const asc = sortAssetStats(SAMPLE_ROWS, 'total_return', 'asc')
    assert.deepEqual(
      asc.map((r) => r.ticker),
      ['TLT', 'SPY', 'FRED:DGS10', 'FRED:T10Y2Y']
    )

    const byTicker = sortAssetStats(SAMPLE_ROWS, 'ticker', 'asc')
    assert.deepEqual(
      byTicker.map((r) => r.ticker),
      ['FRED:DGS10', 'FRED:T10Y2Y', 'SPY', 'TLT']
    )
  })

  it('groups price and rate series separately when sorting unit-dependent columns (last, change, ann_vol)', () => {
    // Ann. Vol: rate 0.85 lvl must NOT sort ahead of price 15.0%
    const byVolDesc = sortAssetStats(SAMPLE_ROWS, 'ann_vol', 'desc')
    assert.deepEqual(
      byVolDesc.map((r) => r.ticker),
      ['SPY', 'TLT', 'FRED:DGS10', 'FRED:T10Y2Y']
    )

    const byVolAsc = sortAssetStats(SAMPLE_ROWS, 'ann_vol', 'asc')
    assert.deepEqual(
      byVolAsc.map((r) => r.ticker),
      ['TLT', 'SPY', 'FRED:T10Y2Y', 'FRED:DGS10']
    )

    // Last: ascending still keeps price rows grouped ahead of rate rows
    const byLastAsc = sortAssetStats(SAMPLE_ROWS, 'last', 'asc')
    assert.deepEqual(
      byLastAsc.map((r) => r.ticker),
      ['TLT', 'SPY', 'FRED:T10Y2Y', 'FRED:DGS10']
    )

    // Change: descending sorts prices by price change, then rates by rate change
    const byChangeDesc = sortAssetStats(SAMPLE_ROWS, 'change', 'desc')
    assert.deepEqual(
      byChangeDesc.map((r) => r.ticker),
      ['SPY', 'TLT', 'FRED:T10Y2Y', 'FRED:DGS10']
    )
  })

  it('uses significant digits for tiny prices and changes instead of 0.0000', () => {
    assert.equal(formatLevel(0.00001234), '0.00001234')
    assert.equal(formatLevel(0.000000456), '4.560e-7')
    assert.notEqual(formatLevel(0.00001234), '0.0000')
    assert.equal(formatSignedChange(0.00001234, 'price'), '+0.00001234')
    assert.equal(formatSignedChange(-0.00001234, 'price'), '-0.00001234')
    assert.equal(formatSignedChange(0.0025, 'rate'), '+0.00250')
    assert.equal(formatAnnVol(0.0045, 'rate'), '0.00450 lvl')
  })

  it('formats signed percentages, levels, rate volatility, tones, and missing tickers', () => {
    assert.equal(formatSignedPercent(0.145), '+14.5%')
    assert.equal(formatSignedPercent(-0.052), '-5.2%')
    assert.equal(formatSignedPercent(null), '—')
    assert.equal(formatAnnVol(0.15, 'price'), '15.0%')
    assert.equal(formatAnnVol(0.85, 'rate'), '0.85 lvl')
    assert.equal(formatSignedChange(0.35, 'rate'), '+0.35')
    assert.equal(formatSignedChange(-5.0, 'price'), '-5.00')
    assert.equal(formatSignedChange(-47787.14, 'price'), '-47,787.14')
    assert.equal(formatLevel(4.25), '4.250')
    assert.equal(formatLevel(1250.5), '1,250.50')
    assert.equal(getSignedTone(0.01), 'positive')
    assert.equal(getSignedTone(-0.01), 'negative')
    assert.equal(getSignedTone(0), 'neutral')
    assert.equal(getSignedTone(null), 'neutral')

    assert.deepEqual(
      getMissingStatTickers(['SPY', 'NODATA', 'TLT', 'BAD'], SAMPLE_ROWS),
      ['NODATA', 'BAD']
    )
  })
})
