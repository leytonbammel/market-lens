import { describe, expect, it } from 'vitest'
import { canonicalTicker, FRED_SERIES, sanitizeTickers, THEMED_PRESETS, TICKER_RE } from '../src/utils/presets.ts'
import { parseUrlState } from '../src/utils/urlState.ts'

describe('presets and FRED catalogue', () => {
  it('matches the 5 required themed presets and exact tickers', () => {
    const byId = Object.fromEntries(
      THEMED_PRESETS.map((p) => [p.id, p.assets.map((a) => a.ticker)])
    )
    expect(byId['cross-asset']).toEqual(['SPY', 'GLD', 'TLT', 'BTC-USD', 'DX-Y.NYB', 'CL=F'])
    expect(byId['us-sectors']).toEqual(['XLK', 'XLF', 'XLE', 'XLV', 'XLY', 'XLP', 'XLI', 'XLU'])
    expect(byId['crypto']).toEqual(['BTC-USD', 'ETH-USD', 'SOL-USD', 'SPY'])
    expect(byId['macro']).toEqual(['SPY', 'TLT', 'GLD', 'FRED:DGS10', 'FRED:T10Y2Y'])
    expect(byId['global-equities']).toEqual(['SPY', 'EFA', 'EEM', 'EWJ', 'VGK'])
  })

  it('validates all preset and FRED tickers against backend TICKER_RE', () => {
    expect(FRED_SERIES).toHaveLength(6)
    for (const item of [
      ...FRED_SERIES,
      ...THEMED_PRESETS.flatMap((preset) => preset.assets),
    ]) {
      expect(item.ticker).toMatch(TICKER_RE)
    }
  })

  it('keeps every loadable ticker and drops malformed ones, repeats and overflow', () => {
    expect(
      sanitizeTickers(['M&M.NS', ' ^GSPC ', 'NIFTY_FIN_SERVICE.NS', 'A B', 'SPY/x', '', 7, 'M&M.NS'])
    ).toEqual(['M&M.NS', '^GSPC', 'NIFTY_FIN_SERVICE.NS'])
    expect(sanitizeTickers(Array.from({ length: 40 }, (_, i) => `T${i}`))).toHaveLength(25)
  })
})

describe('ticker spelling', () => {
  it('treats different cases as one asset, except for imported series', () => {
    expect(sanitizeTickers(['aapl', 'AAPL', 'fred:dgs10', 'CSV:Fund_a'])).toEqual([
      'AAPL',
      'FRED:DGS10',
      'CSV:Fund_a',
    ])
    expect(canonicalTicker(' brk-b ')).toBe('BRK-B')
  })

  it('applies to the pair and the benchmark in a link too', () => {
    const parsed = parseUrlState('?t=spy,gld&pair=spy,gld&bench=^vix', '2026-01-01')
    expect(parsed.focusPair).toEqual({ a: 'SPY', b: 'GLD' })
    expect(parsed.stressBenchmark).toBe('^VIX')
  })
})
