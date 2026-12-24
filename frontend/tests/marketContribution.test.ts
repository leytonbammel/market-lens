import { describe, expect, it } from 'vitest'
import type { ComparisonSeries } from '../src/api/backtestApi.ts'
import {
  buildMarketContribution,
  computeAlphaIntervalLayout,
  describeBeyondThat,
  describeCapture,
  describeMovedWith,
  describeSameRisk,
} from '../src/utils/backtest/marketContribution.ts'

const FORBIDDEN = /\b(skill|edge|outperform\w*|buy\w*|bought|sell\w*|sold|NaN|undefined)\b/i

describe('marketContribution wording', () => {
  it('describes beta and correlation in plain words and handles nulls', () => {
    const ok = describeMovedWith('Holding', 0.62, 0.84)
    expect(ok.isMissing).toBe(false)
    expect(ok.betaText).toBe('0.62')
    expect(ok.corrText).toBe('0.84')
    expect(ok.summary).toContain('A 1% day for Holding was on average a 0.62% day here.')
    expect(ok.summary).toContain('Correlation 0.84')
    expect(ok.summary).not.toMatch(FORBIDDEN)

    const missing = describeMovedWith('Holding', null, null)
    expect(missing.isMissing).toBe(true)
    expect(missing.betaText).toBe('–')
    expect(missing.corrText).toBe('–')
    expect(missing.summary).toMatch(/short test|flat line/i)
    expect(missing.summary).not.toMatch(FORBIDDEN)
  })

  it('describes alpha 95% range including 0, above 0, and below 0 without forbidden words', () => {
    const incZero = describeBeyondThat('Holding', 0.021, -0.015, 0.057, null, true)
    expect(incZero.position).toBe('includes_zero')
    expect(incZero.summary).toContain('cannot be told apart from chance')
    expect(incZero.summary).not.toMatch(FORBIDDEN)

    const above = describeBeyondThat('SPY', 0.064, 0.018, 0.11, null, true)
    expect(above.position).toBe('above')
    expect(above.summary).toContain('lies above 0%')
    expect(above.summary).not.toContain('cannot be told apart from chance')
    expect(above.summary).not.toMatch(FORBIDDEN)

    const below = describeBeyondThat('SPY', -0.052, -0.095, -0.009, null, true)
    expect(below.position).toBe('below')
    expect(below.summary).toContain('lies below 0%')
    expect(below.summary).not.toMatch(FORBIDDEN)
  })

  it('explains why alpha is missing (no risk-free quotes vs short test vs no beta)', () => {
    const noRf = describeBeyondThat(
      'Holding',
      null,
      null,
      null,
      { ticker: 'FRED:DTB3', currency: 'USD', rate: null },
      true
    )
    expect(noRf.isMissing).toBe(true)
    expect(noRf.summary).toContain('risk-free quotes')
    expect(noRf.summary).toContain('FRED:DTB3')
    expect(noRf.summary).not.toMatch(FORBIDDEN)

    const shortTest = describeBeyondThat('Holding', null, null, null, null, true)
    expect(shortTest.summary).toMatch(/30 days/i)
    expect(shortTest.summary).not.toMatch(FORBIDDEN)

    const noBeta = describeBeyondThat('Holding', null, null, null, null, false)
    expect(noBeta.summary).toMatch(/not enough overlapping/i)
  })

  it('computes normalized interval layout centered on 0% with separated end labels', () => {
    const layout = computeAlphaIntervalLayout(0.03, -0.02, 0.08)
    expect(layout.zeroPct).toBe(50)
    expect(layout.lowPct).toBeLessThan(50)
    expect(layout.highPct).toBeGreaterThan(50)
    expect(layout.pointPct).toBeGreaterThan(layout.lowPct)
    expect(layout.pointPct).toBeLessThan(layout.highPct)
    expect(layout.highLabelPct - layout.lowLabelPct).toBeGreaterThanOrEqual(24)

    // Narrow positive range still separates end labels cleanly
    const narrow = computeAlphaIntervalLayout(0.04, 0.035, 0.045)
    expect(narrow.highLabelPct - narrow.lowLabelPct).toBeGreaterThanOrEqual(23.9)
  })

  it('describes same-risk return for share below 1, share above 1 (with and without rf), and nulls', () => {
    const cashMix = describeSameRisk('Holding', 0.082, 0.72, 0.105, null, true, true)
    expect(cashMix.mode).toBe('cash_mix')
    expect(cashMix.summary).toContain('Mixing 72% Holding with 28% cash')
    expect(cashMix.summary).toContain('+8.2%/yr')
    expect(cashMix.summary).toContain('+10.5%/yr')
    expect(cashMix.summary).not.toMatch(FORBIDDEN)

    const borrowedFree = describeSameRisk('Holding', 0.14, 1.35, 0.12, null, true, true)
    expect(borrowedFree.mode).toBe('borrowed')
    expect(borrowedFree.summary).toContain('135% Holding')
    expect(borrowedFree.summary).toContain('borrowed cash')
    expect(borrowedFree.summary).toContain('borrowing free')
    expect(borrowedFree.summary).not.toMatch(FORBIDDEN)

    const borrowedRf = describeSameRisk(
      'SPY',
      0.13,
      1.25,
      0.11,
      { ticker: 'FRED:DTB3', currency: 'USD', rate: 0.043 },
      true,
      true
    )
    expect(borrowedRf.mode).toBe('borrowed')
    expect(borrowedRf.summary).toContain('borrowing at the risk-free rate (FRED:DTB3)')
    expect(borrowedRf.summary).not.toMatch(FORBIDDEN)

    const wipedOut = describeSameRisk('Holding', null, null, 0.12, null, true, true)
    expect(wipedOut.isMissing).toBe(true)
    expect(wipedOut.summary).toContain('wiped out')
    expect(wipedOut.summary).not.toMatch(FORBIDDEN)

    const missingRf = describeSameRisk(
      'Holding',
      null,
      null,
      0.12,
      { ticker: 'FRED:DTB3', currency: 'USD', rate: null },
      true,
      false
    )
    expect(missingRf.summary).toContain('risk-free quotes')
  })

  it('describes up and down capture for 0..1, negative, above 1, zero, and null values', () => {
    const typical = describeCapture('Holding', 0.71, 0.45)
    expect(typical.summary).toBe(
      'In months when Holding rose, it made 71% of the rise; when it fell, it took 45% of the fall.'
    )
    expect(typical.summary).not.toMatch(FORBIDDEN)

    const aboveOne = describeCapture('Holding', 1.28, 1.15)
    expect(aboveOne.summary).toContain('rose 128% as much as Holding')
    expect(aboveOne.summary).toContain('fell 115% as much as Holding')
    expect(aboveOne.summary).not.toMatch(FORBIDDEN)

    const negative = describeCapture('SPY', -0.22, -0.35)
    expect(negative.summary).toContain('moved the opposite way and fell 22% as much as SPY rose')
    expect(negative.summary).toContain('moved the opposite way and rose 35% as much as SPY fell')
    expect(negative.summary).not.toMatch(FORBIDDEN)

    const zero = describeCapture('Holding', 0, 0)
    expect(zero.summary).toContain('stayed flat (0%)')
    expect(zero.summary).not.toMatch(FORBIDDEN)

    const partial = describeCapture('Holding', 0.8, null)
    expect(partial.isMissing).toBe(false)
    expect(partial.summary).toContain('fewer than 6 falling months')

    const bothNull = describeCapture('Holding', null, null)
    expect(bothNull.isMissing).toBe(true)
    expect(bothNull.upText).toBe('–')
    expect(bothNull.downText).toBe('–')
    expect(bothNull.summary).toContain('6 rising months')
    expect(bothNull.summary).toContain('6 falling months')
    expect(bothNull.summary).toContain('30 days')
    expect(bothNull.summary).not.toMatch(FORBIDDEN)
  })

  it('builds a full MarketContributionView from ComparisonSeries', () => {
    const comp: ComparisonSeries = {
      id: 'hold',
      label: 'Hold all, equal weights',
      values: [10000, 10500],
      metrics: {
        start: '2024-01-02',
        end: '2025-12-01',
        total_return: 0.1,
        ann_return: 0.08,
        ann_vol: 0.12,
        sharpe: 0.9,
        sortino: 1.2,
        calmar: 1.1,
        max_drawdown: -0.07,
        longest_fall_days: 30,
        best_day: 0.02,
        worst_day: -0.02,
      },
      beta: 0.75,
      correlation: 0.82,
      alpha: 0.032,
      alpha_low: -0.01,
      alpha_high: 0.074,
      same_risk_return: 0.068,
      same_risk_share: 0.85,
      up_capture: 0.78,
      down_capture: 0.52,
    }
    const view = buildMarketContribution(comp, 'Holding', 0.105, null)
    expect(view.target).toBe('Holding')
    expect(view.alphaLayout).not.toBeNull()
    expect(view.beyondThat.position).toBe('includes_zero')
    expect(view.sameRisk.mode).toBe('cash_mix')
  })
})
