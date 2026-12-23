import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { computeMatrixInsights } from '../src/utils/insights.ts'

describe('computeMatrixInsights', () => {
  it('identifies strongest positive, most negative, and biggest change off-diagonal pairs', () => {
    const insights = computeMatrixInsights({
      tickers: ['SPY', 'QQQ', 'TLT', 'DX-Y.NYB'],
      matrix: {
        SPY: { SPY: 1, QQQ: 0.91, TLT: -0.22, 'DX-Y.NYB': -0.48 },
        QQQ: { SPY: 0.91, QQQ: 1, TLT: -0.15, 'DX-Y.NYB': -0.31 },
        TLT: { SPY: -0.22, QQQ: -0.15, TLT: 1, 'DX-Y.NYB': 0.12 },
        'DX-Y.NYB': { SPY: -0.48, QQQ: -0.31, TLT: 0.12, 'DX-Y.NYB': 1 },
      },
      changes: {
        SPY: { SPY: 0, QQQ: 0.04, TLT: -0.45, 'DX-Y.NYB': 0.18 },
        QQQ: { SPY: 0.04, QQQ: 0, TLT: -0.2, 'DX-Y.NYB': 0.05 },
        TLT: { SPY: -0.45, QQQ: -0.2, TLT: 0, 'DX-Y.NYB': 0.32 },
        'DX-Y.NYB': { SPY: 0.18, QQQ: 0.05, TLT: 0.32, 'DX-Y.NYB': 0 },
      },
      observations: {
        SPY: { SPY: 90, QQQ: 90, TLT: 90, 'DX-Y.NYB': 88 },
        QQQ: { SPY: 90, QQQ: 90, TLT: 90, 'DX-Y.NYB': 88 },
        TLT: { SPY: 90, QQQ: 90, TLT: 90, 'DX-Y.NYB': 88 },
        'DX-Y.NYB': { SPY: 88, QQQ: 88, TLT: 88, 'DX-Y.NYB': 88 },
      },
    })

    assert.equal(insights.strongestPositive?.a, 'SPY')
    assert.equal(insights.strongestPositive?.b, 'QQQ')
    assert.equal(insights.strongestPositive?.value, 0.91)

    assert.equal(insights.mostNegative?.a, 'SPY')
    assert.equal(insights.mostNegative?.b, 'DX-Y.NYB')
    assert.equal(insights.mostNegative?.value, -0.48)

    assert.equal(insights.biggestChange?.a, 'SPY')
    assert.equal(insights.biggestChange?.b, 'TLT')
    assert.equal(insights.biggestChange?.value, -0.45)
    assert.equal(insights.biggestChange?.currentCorr, -0.22)
    assert.ok(Math.abs((insights.biggestChange?.priorCorr ?? 0) - 0.23) < 1e-9)
  })

  it('returns null slots when no positive, negative, or change data exists', () => {
    const insights = computeMatrixInsights({
      tickers: ['SPY', 'QQQ'],
      matrix: {
        SPY: { SPY: 1, QQQ: 0.85 },
        QQQ: { SPY: 0.85, QQQ: 1 },
      },
      changes: {
        SPY: { SPY: 0, QQQ: null },
        QQQ: { SPY: null, QQQ: 0 },
      },
      observations: {
        SPY: { SPY: 30, QQQ: 30 },
        QQQ: { SPY: 30, QQQ: 30 },
      },
    })

    assert.equal(insights.strongestPositive?.value, 0.85)
    assert.equal(insights.mostNegative, null)
    assert.equal(insights.biggestChange, null)
  })
})
