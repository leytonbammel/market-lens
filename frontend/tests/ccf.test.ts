import { describe, expect, it } from 'vitest'
import { describeCCFLeadLag, inferLagUnit, leadLagThreshold } from '../src/utils/ccf.ts'

describe('CCF plain-English lead/lag summary', () => {
  it('claims lead/lag only when |best.corr| > 3.3 / sqrt(n)', () => {
    // n = 200 -> 95% bound ~= 0.139, Bonferroni threshold ~= 0.233
    expect(leadLagThreshold(200)).toBeCloseTo(3.3 / Math.sqrt(200), 9)

    // Weak peak above 95% line (0.18 > 0.139) but below 3.3/sqrt(n) (~0.233) must NOT claim lead/lag
    const weak = describeCCFLeadLag('SPY', 'GLD', {
      n: 200,
      bound: 0.139,
      best: { lag: 3, corr: 0.18 },
    })
    expect(weak.significant).toBe(false)
    expect(weak.sentence).toMatch(/No clear lead\/lag relationship/)
    expect(weak.sentence).toMatch(/weak peak/)

    // Strong peak above 3.3/sqrt(n) claims A leads B in trading days
    const strongPos = describeCCFLeadLag(
      'SPY',
      'GLD',
      { n: 200, bound: 0.139, best: { lag: 3, corr: 0.312 } },
      'trading day'
    )
    expect(strongPos.significant).toBe(true)
    expect(strongPos.sentence).toMatch(/^SPY leads GLD by 3 trading days/)
    expect(strongPos.sentence).toMatch(/positively/)
  })

  it('describes negative lag as B leads A with singular unit', () => {
    const out = describeCCFLeadLag(
      'SPY',
      'TLT',
      { n: 200, bound: 0.139, best: { lag: -1, corr: -0.295 } },
      'trading day'
    )
    expect(out.significant).toBe(true)
    expect(out.sentence).toMatch(/^TLT leads SPY by 1 trading day\b/)
    expect(out.sentence).toMatch(/inversely/)
  })

  it('describes lag 0 as contemporaneous when above multiple-lag threshold', () => {
    const out = describeCCFLeadLag(
      'BTC-USD',
      'ETH-USD',
      { n: 300, bound: 0.113, best: { lag: 0, corr: 0.812 } },
      'day'
    )
    expect(out.significant).toBe(true)
    expect(out.sentence).toMatch(/contemporaneously/)
  })

  it('infers trading days vs calendar days vs periods appropriately', () => {
    expect(inferLagUnit('SPY', 'GLD')).toBe('trading day')
    expect(inferLagUnit('SPY', 'BTC-USD')).toBe('trading day')
    expect(inferLagUnit('BTC-USD', 'ETH-USD')).toBe('day')
    expect(inferLagUnit('SPY', 'FRED:CPIAUCSL')).toBe('period')
    expect(
      inferLagUnit('SPY', 'GLD', ['2025-01-01', '2025-02-01', '2025-03-01'])
    ).toBe('period')
  })

  it('handles insufficient data gracefully', () => {
    const out = describeCCFLeadLag('SPY', 'GLD', { n: 0, bound: null, best: null })
    expect(out.significant).toBe(false)
    expect(out.sentence).toMatch(/Not enough overlapping observations/)
  })
})
