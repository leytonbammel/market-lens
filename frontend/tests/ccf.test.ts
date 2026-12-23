import { describe, expect, it } from 'vitest'
import { describeCCFLeadLag, inferLagUnit } from '../src/utils/ccf.ts'

describe('CCF plain-English lead/lag summary', () => {
  it('claims lead/lag only when the backend marks the peak significant', () => {
    const base = { n: 200, bound: 0.139, threshold: 0.237 }

    const weak = describeCCFLeadLag('SPY', 'GLD', {
      ...base,
      best: { lag: 3, corr: 0.18, significant: false },
    })
    expect(weak.significant).toBe(false)
    expect(weak.sentence).toMatch(/No clear lead\/lag relationship/)
    expect(weak.sentence).toMatch(/weak peak/)
    expect(weak.sentence).toContain('±0.237')

    const strongPos = describeCCFLeadLag(
      'SPY',
      'GLD',
      { ...base, best: { lag: 3, corr: 0.312, significant: true } },
      'trading day'
    )
    expect(strongPos.significant).toBe(true)
    expect(strongPos.sentence).toMatch(
      /^Historically, changes in SPY were followed by changes in GLD 3 trading days later \(peak ρ = \+0\.312/
    )
    expect(strongPos.sentence).toMatch(/positively/)
    expect(strongPos.sentence).toContain('±0.237')
    expect(strongPos.sentence).toMatch(/One pair in isolation, not predictive\.$/)
  })

  it('does not claim a lead above the threshold when the robust test fails', () => {
    const out = describeCCFLeadLag('FRED:DGS10', 'SPY', {
      n: 495,
      bound: 0.0881,
      threshold: 0.1505,
      best: { lag: 24, corr: 0.1878, significant: false },
    })
    expect(out.significant).toBe(false)
    expect(out.sentence).toMatch(/^No clear lead\/lag relationship/)
    expect(out.sentence).toMatch(/changing volatility/)
    expect(out.sentence).not.toMatch(/weak|within/)
  })

  it('describes negative lag as B leads A with singular unit', () => {
    const out = describeCCFLeadLag(
      'SPY',
      'TLT',
      { n: 200, bound: 0.139, threshold: 0.237, best: { lag: -1, corr: -0.295, significant: true } },
      'trading day'
    )
    expect(out.significant).toBe(true)
    expect(out.sentence).toMatch(
      /^Historically, changes in TLT were followed by changes in SPY 1 trading day later \(peak ρ = -0\.295/
    )
    expect(out.sentence).toMatch(/inversely/)
    expect(out.sentence).toMatch(/One pair in isolation, not predictive\.$/)
  })

  it('describes lag 0 as contemporaneous when above multiple-lag threshold', () => {
    const out = describeCCFLeadLag(
      'BTC-USD',
      'ETH-USD',
      { n: 300, bound: 0.113, threshold: 0.193, best: { lag: 0, corr: 0.812, significant: true } },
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
    const out = describeCCFLeadLag('SPY', 'GLD', { n: 0, bound: null, threshold: null, best: null })
    expect(out.significant).toBe(false)
    expect(out.sentence).toMatch(/Not enough overlapping observations/)
  })
})
