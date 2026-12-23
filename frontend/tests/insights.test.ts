import { describe, expect, it } from 'vitest'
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

    expect(insights.strongestPositive?.a).toBe('SPY')
    expect(insights.strongestPositive?.b).toBe('QQQ')
    expect(insights.strongestPositive?.value).toBe(0.91)

    expect(insights.mostNegative?.a).toBe('SPY')
    expect(insights.mostNegative?.b).toBe('DX-Y.NYB')
    expect(insights.mostNegative?.value).toBe(-0.48)

    expect(insights.biggestChange?.a).toBe('SPY')
    expect(insights.biggestChange?.b).toBe('TLT')
    expect(insights.biggestChange?.value).toBe(-0.45)
    expect(insights.biggestChange?.currentCorr).toBe(-0.22)
    expect(insights.biggestChange?.priorCorr).toBeCloseTo(0.23, 9)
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

    expect(insights.strongestPositive?.value).toBe(0.85)
    expect(insights.mostNegative).toBeNull()
    expect(insights.biggestChange).toBeNull()
  })
})
