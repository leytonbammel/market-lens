import { beforeEach, describe, expect, it } from 'vitest'
import { useMarketStore } from '../src/store/useMarketStore.ts'

describe('useMarketStore view & pair state', () => {
  beforeEach(() => {
    useMarketStore.setState({
      selectedTickers: ['SPY', 'GLD', 'TLT'],
      tickerNames: {},
      focusPair: null,
      activeView: 'overview',
      portfolioWeights: {},
      heatmapClustered: true,
      heatmapViewMode: 'corr',
      heatmapRegime: 'all',
      stressBenchmark: 'SPY',
      scannerMaxLag: 10,
      scannerShowNonSignificant: false,
    })
  })

  it('setFocusPair updates the pair without switching activeView', () => {
    useMarketStore.getState().setFocusPair({ a: 'SPY', b: 'GLD' })
    const state = useMarketStore.getState()
    expect(state.focusPair).toEqual({ a: 'SPY', b: 'GLD' })
    expect(state.activeView).toBe('overview')
  })

  it('selectPair updates the pair and switches activeView to pair', () => {
    useMarketStore.getState().selectPair({ a: 'SPY', b: 'TLT' })
    const state = useMarketStore.getState()
    expect(state.focusPair).toEqual({ a: 'SPY', b: 'TLT' })
    expect(state.activeView).toBe('pair')
  })

  it('ignores invalid pairs in both setFocusPair and selectPair', () => {
    useMarketStore.getState().setFocusPair({ a: 'SPY', b: 'SPY' })
    expect(useMarketStore.getState().focusPair).toBeNull()

    useMarketStore.getState().selectPair({ a: 'SPY', b: 'NVDA' })
    expect(useMarketStore.getState().focusPair).toBeNull()
    expect(useMarketStore.getState().activeView).toBe('overview')
  })

  it('preserves heatmap, stress, and scanner display settings across view switches', () => {
    const store = useMarketStore.getState()
    store.setHeatmapClustered(false)
    store.setHeatmapViewMode('change')
    store.setHeatmapRegime('stress_diff')
    store.setStressBenchmark('FRED:DGS10')
    store.setScannerMaxLag(20)
    store.setScannerShowNonSignificant(true)

    store.setActiveView('scanner')
    store.setActiveView('portfolio')
    store.setActiveView('stats')
    store.setActiveView('overview')

    const next = useMarketStore.getState()
    expect(next.heatmapClustered).toBe(false)
    expect(next.heatmapViewMode).toBe('change')
    expect(next.heatmapRegime).toBe('stress_diff')
    expect(next.stressBenchmark).toBe('FRED:DGS10')
    expect(next.scannerMaxLag).toBe(20)
    expect(next.scannerShowNonSignificant).toBe(true)
  })

  it('sanitizes, removes, and resets portfolioWeights with basket changes', () => {
    const store = useMarketStore.getState()
    store.setPortfolioWeights({ SPY: 60, GLD: 30, TLT: 10, UNKNOWN: 50, BAD: -5 })
    expect(useMarketStore.getState().portfolioWeights).toEqual({ SPY: 60, GLD: 30, TLT: 10 })

    store.removeTicker('GLD')
    expect(useMarketStore.getState().portfolioWeights).toEqual({ SPY: 60, TLT: 10 })

    store.resetPortfolioWeights()
    expect(useMarketStore.getState().portfolioWeights).toEqual({})

    store.setPortfolioWeights({ SPY: 80, TLT: 20 })
    store.replaceTickers([
      { ticker: 'BTC-USD', name: 'Bitcoin' },
      { ticker: 'ETH-USD', name: 'Ethereum' },
    ])
    expect(useMarketStore.getState().portfolioWeights).toEqual({})

    store.replaceTickers(
      [
        { ticker: 'SPY', name: 'S&P 500' },
        { ticker: 'TLT', name: '20Y Treasury' },
      ],
      { spy: 60, TLT: 40, EXTRA: 10, NEG: -1 }
    )
    expect(useMarketStore.getState().portfolioWeights).toEqual({ SPY: 60, TLT: 40 })
  })

  it('keeps appliedWeightPreset across view switches and clears it on weight or basket changes', () => {
    const store = useMarketStore.getState()
    const applied = {
      response: {
        method: 'min_variance' as const,
        weights: { SPY: 0.7, GLD: 0.3 },
        excluded: [],
        reason: null,
        start: '2025-01-01',
        end: '2025-12-01',
        observations: 200,
        frequency: 'daily' as const,
        limited_by: null,
        note: 'In-sample.',
        data_version: 'abc123def456',
        holdout: null,
      },
      weights: { SPY: 70, GLD: 30, TLT: 0 },
      tickersKey: 'SPY\u0000GLD\u0000TLT',
      rangeKey: '2025-01-01 2025-12-01',
      riskFree: null,
    }
    store.setPortfolioWeights(applied.weights)
    store.setAppliedWeightPreset(applied)

    store.setActiveView('overview')
    store.setActiveView('stats')
    store.setActiveView('portfolio')
    expect(useMarketStore.getState().appliedWeightPreset).toEqual(applied)

    store.setDatePreset('1Y')
    expect(useMarketStore.getState().appliedWeightPreset).toEqual(applied)

    store.setPortfolioWeights({ SPY: 50, GLD: 50, TLT: 0 })
    expect(useMarketStore.getState().appliedWeightPreset).toBeNull()

    store.setAppliedWeightPreset(applied)
    store.resetPortfolioWeights()
    expect(useMarketStore.getState().appliedWeightPreset).toBeNull()

    store.setAppliedWeightPreset(applied)
    store.removeTicker('TLT')
    expect(useMarketStore.getState().appliedWeightPreset).toBeNull()
  })
})
