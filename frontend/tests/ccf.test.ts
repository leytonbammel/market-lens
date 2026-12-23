import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { describeCCFLeadLag } from '../src/utils/ccf.ts'

describe('CCF plain-English lead/lag summary', () => {
  it('describes positive lag as A leads B when above bound', () => {
    const out = describeCCFLeadLag('SPY', 'GLD', {
      n: 200,
      bound: 0.139,
      best: { lag: 3, corr: 0.312 },
    })
    assert.equal(out.significant, true)
    assert.match(out.sentence, /^SPY leads GLD by 3 periods/)
    assert.match(out.sentence, /positively/)
  })

  it('describes negative lag as B leads A when above bound', () => {
    const out = describeCCFLeadLag('SPY', 'TLT', {
      n: 200,
      bound: 0.139,
      best: { lag: -1, corr: -0.245 },
    })
    assert.equal(out.significant, true)
    assert.match(out.sentence, /^TLT leads SPY by 1 period\b/)
    assert.match(out.sentence, /inversely/)
  })

  it('describes lag 0 as contemporaneous when above bound', () => {
    const out = describeCCFLeadLag('BTC-USD', 'ETH-USD', {
      n: 300,
      bound: 0.113,
      best: { lag: 0, corr: 0.812 },
    })
    assert.equal(out.significant, true)
    assert.match(out.sentence, /contemporaneously/)
  })

  it('reports no clear lead/lag when |corr| is below bound', () => {
    const out = describeCCFLeadLag('SPY', 'CL=F', {
      n: 150,
      bound: 0.16,
      best: { lag: 4, corr: 0.11 },
    })
    assert.equal(out.significant, false)
    assert.match(out.sentence, /No clear lead\/lag relationship/)
  })

  it('handles insufficient data gracefully', () => {
    const out = describeCCFLeadLag('SPY', 'GLD', { n: 0, bound: null, best: null })
    assert.equal(out.significant, false)
    assert.match(out.sentence, /Not enough overlapping observations/)
  })
})
