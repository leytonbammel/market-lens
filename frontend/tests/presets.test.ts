import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { FRED_SERIES, THEMED_PRESETS, TICKER_RE } from '../src/utils/presets.ts'

describe('presets and FRED catalogue', () => {
  it('matches the 5 required themed presets and exact tickers', () => {
    const byId = Object.fromEntries(
      THEMED_PRESETS.map((p) => [p.id, p.assets.map((a) => a.ticker)])
    )
    assert.deepEqual(byId['cross-asset'], ['SPY', 'GLD', 'TLT', 'BTC-USD', 'DX-Y.NYB', 'CL=F'])
    assert.deepEqual(byId['us-sectors'], ['XLK', 'XLF', 'XLE', 'XLV', 'XLY', 'XLP', 'XLI', 'XLU'])
    assert.deepEqual(byId['crypto'], ['BTC-USD', 'ETH-USD', 'SOL-USD', 'SPY'])
    assert.deepEqual(byId['macro'], ['SPY', 'TLT', 'GLD', 'FRED:DGS10', 'FRED:T10Y2Y'])
    assert.deepEqual(byId['global-equities'], ['SPY', 'EFA', 'EEM', 'EWJ', 'VGK'])
  })

  it('validates all preset and FRED tickers against backend TICKER_RE', () => {
    assert.equal(FRED_SERIES.length, 6)
    for (const item of [
      ...FRED_SERIES,
      ...THEMED_PRESETS.flatMap((preset) => preset.assets),
    ]) {
      assert.match(item.ticker, TICKER_RE)
    }
  })
})
