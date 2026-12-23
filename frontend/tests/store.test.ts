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
})
