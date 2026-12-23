import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { describeCCFLeadLag, inferLagUnit, leadLagThreshold } from '../src/utils/ccf.ts'

describe('CCF plain-English lead/lag summary', () => {
  it('claims lead/lag only when |best.corr| > 3.3 / sqrt(n)', () => {
    // n = 200 -> 95% bound ~= 0.139, Bonferroni threshold ~= 0.233
    assert.ok(Math.abs((leadLagThreshold(200) ?? 0) - 3.3 / Math.sqrt(200)) < 1e-9)

    // Weak peak above 95% line (0.18 > 0.139) but below 3.3/sqrt(n) (~0.233) must NOT claim lead/lag
    const weak = describeCCFLeadLag('SPY', 'GLD', {
      n: 200,
      bound: 0.139,
      best: { lag: 3, corr: 0.18 },
    })
    assert.equal(weak.significant, false)
    assert.match(weak.sentence, /No clear lead\/lag relationship/)
    assert.match(weak.sentence, /weak peak/)

    // Strong peak above 3.3/sqrt(n) claims A leads B in trading days
    const strongPos = describeCCFLeadLag(
      'SPY',
      'GLD',
      { n: 200, bound: 0.139, best: { lag: 3, corr: 0.312 } },
      'trading day'
    )
    assert.equal(strongPos.significant, true)
    assert.match(strongPos.sentence, /^SPY leads GLD by 3 trading days/)
    assert.match(strongPos.sentence, /positively/)
  })

  it('describes negative lag as B leads A with singular unit', () => {
    const out = describeCCFLeadLag(
      'SPY',
      'TLT',
      { n: 200, bound: 0.139, best: { lag: -1, corr: -0.295 } },
      'trading day'
    )
    assert.equal(out.significant, true)
    assert.match(out.sentence, /^TLT leads SPY by 1 trading day\b/)
    assert.match(out.sentence, /inversely/)
  })

  it('describes lag 0 as contemporaneous when above multiple-lag threshold', () => {
    const out = describeCCFLeadLag(
      'BTC-USD',
      'ETH-USD',
      { n: 300, bound: 0.113, best: { lag: 0, corr: 0.812 } },
      'day'
    )
    assert.equal(out.significant, true)
    assert.match(out.sentence, /contemporaneously/)
  })

  it('infers trading days vs calendar days vs periods appropriately', () => {
    assert.equal(inferLagUnit('SPY', 'GLD'), 'trading day')
    assert.equal(inferLagUnit('SPY', 'BTC-USD'), 'trading day')
    assert.equal(inferLagUnit('BTC-USD', 'ETH-USD'), 'day')
    assert.equal(inferLagUnit('SPY', 'FRED:CPIAUCSL'), 'period')
    assert.equal(
      inferLagUnit('SPY', 'GLD', ['2025-01-01', '2025-02-01', '2025-03-01']),
      'period'
    )
  })

  it('handles insufficient data gracefully', () => {
    const out = describeCCFLeadLag('SPY', 'GLD', { n: 0, bound: null, best: null })
    assert.equal(out.significant, false)
    assert.match(out.sentence, /Not enough overlapping observations/)
  })
})
