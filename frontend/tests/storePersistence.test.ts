import { beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'marketlens-state-v1'

/** A freshly loaded store, as after a page reload. */
async function loadStore(stored: Record<string, unknown> | null, search = '') {
  const items = new Map<string, string>()
  if (stored) items.set(KEY, JSON.stringify({ state: stored, version: 0 }))
  const localStorage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  }
  vi.stubGlobal('localStorage', localStorage)
  vi.stubGlobal('window', { location: { search }, localStorage })
  vi.resetModules()
  const { useMarketStore } = await import('../src/store/useMarketStore.ts')
  return { store: useMarketStore, saved: () => JSON.parse(items.get(KEY) ?? '{}').state }
}

describe('stress settings across reloads', () => {
  beforeEach(() => vi.unstubAllGlobals())

  it('saves and restores the regime and benchmark', async () => {
    const first = await loadStore({ selectedTickers: ['XLK', 'XLF'] })
    first.store.getState().setHeatmapRegime('stress')
    first.store.getState().setStressBenchmark('^VIX')
    expect(first.saved()).toMatchObject({ heatmapRegime: 'stress', stressBenchmark: '^VIX' })

    const second = await loadStore(first.saved())
    expect(second.store.getState()).toMatchObject({ heatmapRegime: 'stress', stressBenchmark: '^VIX' })
  })

  it('prefers the link over storage', async () => {
    const stored = { selectedTickers: ['XLK'], heatmapRegime: 'stress', stressBenchmark: '^VIX' }
    const linked = await loadStore(stored, '?t=GLD,TLT&regime=calm&bench=QQQ')
    expect(linked.store.getState()).toMatchObject({ heatmapRegime: 'calm', stressBenchmark: 'QQQ' })
    const plain = await loadStore(stored, '?t=GLD,TLT')
    expect(plain.store.getState()).toMatchObject({ heatmapRegime: 'all', stressBenchmark: 'SPY' })
  })

  it('keeps the portfolio benchmark apart from the stress benchmark', async () => {
    const first = await loadStore({ selectedTickers: ['XLK'], portfolioBenchmark: 'a/b' })
    expect(first.store.getState().baseCurrency).toBeNull() // states saved before it existed
    expect(first.store.getState().portfolioBenchmark).toBe('SPY')
    first.store.getState().setPortfolioBenchmark('agg')
    first.store.getState().setPortfolioBenchmark('a/b') // refused
    expect(first.saved()).toMatchObject({ portfolioBenchmark: 'AGG', stressBenchmark: 'SPY' })
    const second = await loadStore(first.saved())
    expect(second.store.getState().portfolioBenchmark).toBe('AGG')
    const linked = await loadStore(first.saved(), '?t=GLD')
    expect(linked.store.getState().portfolioBenchmark).toBe('SPY')
  })

  it('keeps the risk-free rate, which is 0 unless chosen', async () => {
    const first = await loadStore({ selectedTickers: ['XLK'] })
    expect(first.store.getState().riskFree).toBeNull()
    first.store.getState().setRiskFree('tbill')
    expect(first.saved()).toMatchObject({ riskFree: 'tbill' })
    expect((await loadStore(first.saved())).store.getState().riskFree).toBe('tbill')
    expect((await loadStore(first.saved(), '?t=GLD')).store.getState().riskFree).toBeNull()
    expect((await loadStore({}, '?t=GLD&rf=tbill')).store.getState().riskFree).toBe('tbill')
    expect((await loadStore({ riskFree: 'x' })).store.getState().riskFree).toBeNull()
  })

  it('replaces unusable stored values by the defaults', async () => {
    const { store } = await loadStore({ heatmapRegime: 'panic', stressBenchmark: 'a/b' })
    expect(store.getState()).toMatchObject({ heatmapRegime: 'all', stressBenchmark: 'SPY' })
  })
})

describe('ticker spelling in stored state', () => {
  beforeEach(() => vi.unstubAllGlobals())

  it('is made uniform everywhere, not only in the basket', async () => {
    const { store } = await loadStore({
      selectedTickers: ['spy', 'gld', 'CSV:Sales'],
      tickerNames: { spy: 'S&P 500', 'CSV:Sales': 'Imported', gld: 7 },
      portfolioWeights: { spy: 60, gld: 30, 'CSV:Sales': 10 },
      focusPair: { a: 'spy', b: 'CSV:Sales' },
      stressBenchmark: 'qqq',
    })
    expect(store.getState()).toMatchObject({
      selectedTickers: ['SPY', 'GLD', 'CSV:Sales'],
      portfolioWeights: { SPY: 60, GLD: 30, 'CSV:Sales': 10 },
      focusPair: { a: 'SPY', b: 'CSV:Sales' },
      stressBenchmark: 'QQQ',
    })
    expect(store.getState().tickerNames).toEqual({ SPY: 'S&P 500', 'CSV:Sales': 'Imported' })
  })

  it('prefers the uniform spelling when both are stored', async () => {
    const { store } = await loadStore({
      selectedTickers: ['SPY'],
      portfolioWeights: { SPY: 60, spy: 5 },
      focusPair: { a: 'SPY', b: 'spy' },
    })
    expect(store.getState().portfolioWeights).toEqual({ SPY: 60 })
    expect(store.getState().focusPair).toBeNull()
  })

  it('ignores a stored pair that is not one', async () => {
    const { store } = await loadStore({ selectedTickers: ['SPY'], focusPair: { a: 1 } })
    expect(store.getState().focusPair).toBeNull()
    expect(store.getState().selectedTickers).toEqual(['SPY'])
  })

  it('does not persist appliedWeightPreset to localStorage', async () => {
    const first = await loadStore({ selectedTickers: ['SPY', 'GLD'] })
    first.store.getState().setPortfolioWeights({ SPY: 60, GLD: 40 })
    first.store.getState().setAppliedWeightPreset({
      response: {
        method: 'inverse_volatility',
        weights: { SPY: 0.6, GLD: 0.4 },
        excluded: [],
        reason: null,
        start: '2025-01-01',
        end: '2025-12-01',
        observations: 200,
        frequency: 'daily',
        limited_by: null,
        note: '',
        data_version: 'abc123def456',
        holdout: null,
      },
      weights: { SPY: 60, GLD: 40 },
      tickersKey: 'SPY\u0000GLD',
      rangeKey: '2025-01-01 2025-12-01',
      riskFree: null,
    })
    expect(first.store.getState().appliedWeightPreset).not.toBeNull()
    expect(first.saved()).not.toHaveProperty('appliedWeightPreset')
  })
})
