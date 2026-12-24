import { describe, expect, it } from 'vitest'
import { parseUrlState, serializeUrlState } from '../src/utils/urlState.ts'

describe('urlState utilities', () => {
  it('returns hasParams: false for empty or unrelated query strings', () => {
    const empty = parseUrlState('', '2026-12-23')
    expect(empty.hasParams).toBe(false)
    expect(empty.selectedTickers).toBeUndefined()
    expect(empty.datePreset).toBeUndefined()
    expect(empty.window).toBeUndefined()
    expect(empty.focusPair).toBeUndefined()

    const unrelated = parseUrlState('?utm_source=demo', '2026-12-23')
    expect(unrelated.hasParams).toBe(false)
  })

  it('parses custom start/end query parameters including FRED and special tickers', () => {
    const parsed = parseUrlState(
      '?t=SPY,FRED%3ADGS10,DX-Y.NYB,CL%3DF&start=2024-01-01&end=2025-12-31&w=180&pair=SPY,FRED%3ADGS10',
      '2026-12-23'
    )
    expect(parsed.hasParams).toBe(true)
    expect(parsed.selectedTickers).toEqual(['SPY', 'FRED:DGS10', 'DX-Y.NYB', 'CL=F'])
    expect(parsed.datePreset).toBe('custom')
    expect(parsed.customDateRange).toEqual({ start: '2024-01-01', end: '2025-12-31' })
    expect(parsed.window).toBe(180)
    expect(parsed.focusPair).toEqual({ a: 'SPY', b: 'FRED:DGS10' })
  })

  it('prefers relative range= preset over absolute start/end on parse', () => {
    const parsed = parseUrlState(
      '?t=SPY,GLD&range=1Y&start=2020-01-01&end=2021-01-01&w=90',
      '2026-12-23'
    )
    expect(parsed.datePreset).toBe('1Y')
    expect(parsed.customDateRange).toEqual({ start: '2025-12-23', end: '2026-12-23' })
    expect(parsed.focusPair).toBeNull()
  })

  it('serializes relative presets as range= without absolute start/end', () => {
    const qs = serializeUrlState({
      selectedTickers: ['SPY', 'GLD', 'FRED:DGS10'],
      datePreset: '1Y',
      dateRange: { start: '2025-12-23', end: '2026-12-23' },
      window: 90,
      focusPair: { a: 'SPY', b: 'FRED:DGS10' },
    })
    expect(qs).toBe('?t=SPY,GLD,FRED%3ADGS10&range=1Y&w=90&pair=SPY,FRED%3ADGS10')

    const reparsed = parseUrlState(qs, '2027-03-15')
    expect(reparsed.datePreset).toBe('1Y')
    expect(reparsed.customDateRange).toEqual({ start: '2026-03-15', end: '2027-03-15' })
    expect(reparsed.focusPair).toEqual({ a: 'SPY', b: 'FRED:DGS10' })
  })

  it('serializes custom ranges as start/end without range=', () => {
    const qs = serializeUrlState({
      selectedTickers: ['SPY', 'GLD'],
      datePreset: 'custom',
      dateRange: { start: '2023-01-01', end: '2024-12-31' },
      window: 180,
      focusPair: null,
    })
    expect(qs).toBe('?t=SPY,GLD&start=2023-01-01&end=2024-12-31&w=180')

    const reparsed = parseUrlState(qs, '2026-12-23')
    expect(reparsed.datePreset).toBe('custom')
    expect(reparsed.customDateRange).toEqual({ start: '2023-01-01', end: '2024-12-31' })
  })

  it('validates tickers, window bounds, dates, and pair membership', () => {
    const parsed = parseUrlState(
      '?t=SPY,GLD,SPY,BAD%20TICKER!&start=2025-05-01&end=2024-01-01&w=999&pair=SPY,TLT',
      '2026-12-23'
    )
    expect(parsed.selectedTickers).toEqual(['SPY', 'GLD'])
    expect(parsed.datePreset).toBeUndefined()
    expect(parsed.window).toBeUndefined()
    expect(parsed.focusPair).toBeNull()
  })

  it('round-trips tickers containing an ampersand', () => {
    const qs = serializeUrlState({
      selectedTickers: ['M&M.NS', 'SPY'],
      datePreset: '1Y',
      dateRange: { start: '2025-12-23', end: '2026-12-23' },
      window: 90,
      focusPair: { a: 'M&M.NS', b: 'SPY' },
    })
    const parsed = parseUrlState(qs, '2026-12-23')
    expect(parsed.selectedTickers).toEqual(['M&M.NS', 'SPY'])
    expect(parsed.focusPair).toEqual({ a: 'M&M.NS', b: 'SPY' })
  })

  it('caps a future end date at today and ignores unusable ranges', () => {
    const range = (start: string, end: string) =>
      parseUrlState(`?t=SPY&start=${start}&end=${end}`, '2026-12-23').customDateRange
    expect(range('2024-01-01', '9999-12-31')).toEqual({ start: '2024-01-01', end: '2026-12-23' })
    expect(range('0001-01-01', '2024-01-01')).toBeUndefined()
    expect(range('2027-01-01', '2028-01-01')).toBeUndefined()
    expect(range('2024-02-31', '2024-03-01')).toBeUndefined()
  })

  it('parses, validates, and round-trips view= query parameter', () => {
    expect(parseUrlState('?view=pair', '2026-12-23')).toMatchObject({
      hasParams: true,
      activeView: 'pair',
    })
    expect(parseUrlState('?view=SCANNER', '2026-12-23')).toMatchObject({
      hasParams: true,
      activeView: 'scanner',
    })
    expect(parseUrlState('?view=stats', '2026-12-23')).toMatchObject({
      hasParams: true,
      activeView: 'stats',
    })
    expect(parseUrlState('?view=invalid', '2026-12-23')).toEqual({
      hasParams: false,
    })

    const qs = serializeUrlState({
      selectedTickers: ['SPY', 'GLD'],
      datePreset: '2Y',
      dateRange: { start: '2024-12-23', end: '2026-12-23' },
      window: 90,
      focusPair: { a: 'SPY', b: 'GLD' },
      activeView: 'pair',
    })
    expect(qs).toBe('?t=SPY,GLD&range=2Y&w=90&pair=SPY,GLD&view=pair')

    const reparsed = parseUrlState(qs, '2026-12-23')
    expect(reparsed.activeView).toBe('pair')
    expect(reparsed.focusPair).toEqual({ a: 'SPY', b: 'GLD' })
  })

  it('round-trips the stress regime and benchmark, omitting defaults', () => {
    const base = {
      selectedTickers: ['XLK', 'XLF'],
      datePreset: '2Y' as const,
      dateRange: { start: '2024-12-23', end: '2026-12-23' },
      window: 90,
      focusPair: null,
    }
    const plain = '?t=XLK,XLF&range=2Y&w=90'
    expect(serializeUrlState({ ...base, heatmapRegime: 'all', stressBenchmark: 'SPY' })).toBe(plain)

    const qs = serializeUrlState({ ...base, heatmapRegime: 'stress_diff', stressBenchmark: '^VIX' })
    expect(qs).toBe(`${plain}&regime=stress_diff&bench=%5EVIX`)
    expect(parseUrlState(qs, '2026-12-23')).toMatchObject({
      heatmapRegime: 'stress_diff',
      stressBenchmark: '^VIX',
    })
    // A benchmark chosen earlier survives a reload in the "all" regime.
    expect(serializeUrlState({ ...base, heatmapRegime: 'all', stressBenchmark: 'GLD' })).toBe(
      `${plain}&bench=GLD`
    )
  })

  it('round-trips the portfolio benchmark, omitting the default', () => {
    const base = {
      selectedTickers: ['XLK'],
      datePreset: '2Y' as const,
      dateRange: { start: '2024-12-23', end: '2026-12-23' },
      window: 90,
      focusPair: null,
    }
    expect(serializeUrlState({ ...base, portfolioBenchmark: 'SPY' })).not.toContain('bench')
    const qs = serializeUrlState({ ...base, portfolioBenchmark: 'CSV:Fund' })
    expect(qs).toContain('&bench_p=CSV%3AFund')
    expect(parseUrlState(qs, '2026-12-23')).toMatchObject({
      portfolioBenchmark: 'CSV:Fund',
      stressBenchmark: 'SPY',
    })
    expect(parseUrlState('?t=XLK&bench_p=a/b', '2026-12-23').portfolioBenchmark).toBe('SPY')
  })

  it('round-trips the base currency, and resets it for a basket without one', () => {
    const base = {
      selectedTickers: ['7203.T'],
      datePreset: '2Y' as const,
      dateRange: { start: '2024-12-23', end: '2026-12-23' },
      window: 90,
      focusPair: null,
    }
    expect(serializeUrlState({ ...base, baseCurrency: null })).not.toContain('cur=')
    const qs = serializeUrlState({ ...base, baseCurrency: 'EUR' })
    expect(qs).toContain('&cur=EUR')
    expect(parseUrlState(qs, '2026-12-23').baseCurrency).toBe('EUR')
    expect(parseUrlState('?t=7203.T&cur=GBX', '2026-12-23').baseCurrency).toBeNull()
    expect(parseUrlState('?w=30', '2026-12-23').baseCurrency).toBeUndefined()
  })

  it('round-trips the risk-free rate, and resets it for a basket without one', () => {
    const base = {
      selectedTickers: ['SPY'],
      datePreset: '2Y' as const,
      dateRange: { start: '2024-12-23', end: '2026-12-23' },
      window: 90,
      focusPair: null,
    }
    expect(serializeUrlState({ ...base, riskFree: null })).not.toContain('rf=')
    const qs = serializeUrlState({ ...base, riskFree: 'tbill' })
    expect(qs).toContain('&rf=tbill')
    expect(parseUrlState(qs, '2026-12-23').riskFree).toBe('tbill')
    expect(parseUrlState('?rf=tbill', '2026-12-23')).toMatchObject({ hasParams: true, riskFree: 'tbill' })
    expect(parseUrlState('?t=SPY&rf=5', '2026-12-23').riskFree).toBeNull()
    expect(parseUrlState('?w=30', '2026-12-23').riskFree).toBeUndefined()
  })

  it('resets the regime for a shared basket without one, and ignores bad values', () => {
    const defaults = { heatmapRegime: 'all', stressBenchmark: 'SPY' }
    expect(parseUrlState('?t=XLK,XLF', '2026-12-23')).toMatchObject(defaults)
    expect(parseUrlState('?t=XLK,XLF&regime=panic&bench=a/b', '2026-12-23')).toMatchObject(defaults)
    expect(parseUrlState('?regime=calm', '2026-12-23')).toEqual({
      hasParams: true,
      heatmapRegime: 'calm',
    })
    expect(parseUrlState('?regime=panic&bench=a/b', '2026-12-23')).toEqual({ hasParams: false })
  })

  it('parses, validates, and round-trips portfolio view and w_p= weights parameter', () => {
    const qs = serializeUrlState({
      selectedTickers: ['SPY', 'GLD', 'TLT'],
      datePreset: '2Y',
      dateRange: { start: '2024-12-23', end: '2026-12-23' },
      window: 90,
      focusPair: null,
      activeView: 'portfolio',
      portfolioWeights: { SPY: 60, GLD: 25, TLT: 15 },
    })
    expect(qs).toBe('?t=SPY,GLD,TLT&range=2Y&w=90&view=portfolio&w_p=60,25,15')

    const parsed = parseUrlState(qs, '2026-12-23')
    expect(parsed.activeView).toBe('portfolio')
    expect(parsed.portfolioWeights).toEqual({ SPY: 60, GLD: 25, TLT: 15 })

    // Mismatched or invalid w_p falls back to empty (equal weights)
    const mismatched = parseUrlState('?t=SPY,GLD&w_p=50,30,20', '2026-12-23')
    expect(mismatched.portfolioWeights).toEqual({})

    const invalidWp = parseUrlState('?t=SPY,GLD&w_p=-10,50', '2026-12-23')
    expect(invalidWp.portfolioWeights).toEqual({})

    // w_p without t= is returned as portfolioWeightsList for store alignment
    const weightsOnly = parseUrlState('?w_p=70,30&view=portfolio', '2026-12-23')
    expect(weightsOnly.hasParams).toBe(true)
    expect(weightsOnly.portfolioWeightsList).toEqual([70, 30])

    // Default equal weights ({}) omit w_p=
    const noWeightsQs = serializeUrlState({
      selectedTickers: ['SPY', 'GLD'],
      datePreset: '2Y',
      dateRange: { start: '2024-12-23', end: '2026-12-23' },
      window: 90,
      focusPair: null,
      activeView: 'portfolio',
      portfolioWeights: {},
    })
    expect(noWeightsQs).toBe('?t=SPY,GLD&range=2Y&w=90&view=portfolio')

    // All-zero custom weights are preserved in w_p= and round-tripped
    const zeroWeightsQs = serializeUrlState({
      selectedTickers: ['SPY', 'GLD'],
      datePreset: '2Y',
      dateRange: { start: '2024-12-23', end: '2026-12-23' },
      window: 90,
      focusPair: null,
      activeView: 'portfolio',
      portfolioWeights: { SPY: 0, GLD: 0 },
    })
    expect(zeroWeightsQs).toBe('?t=SPY,GLD&range=2Y&w=90&view=portfolio&w_p=0,0')
    expect(parseUrlState(zeroWeightsQs, '2026-12-23').portfolioWeights).toEqual({
      SPY: 0,
      GLD: 0,
    })
  })
})
