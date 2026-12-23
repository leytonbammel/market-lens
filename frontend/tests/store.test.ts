import { beforeEach, describe, expect, it } from 'vitest'
import { useMarketStore } from '../src/store/useMarketStore.ts'

describe('useMarketStore view & pair state', () => {
  beforeEach(() => {
    useMarketStore.setState({
      selectedTickers: ['SPY', 'GLD', 'TLT'],
      tickerNames: {},
      focusPair: null,
      activeView: 'overview',
      heatmapClustered: true,
      heatmapViewMode: 'corr',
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

  it('preserves heatmap and scanner display settings across view switches', () => {
    const store = useMarketStore.getState()
    store.setHeatmapClustered(false)
    store.setHeatmapViewMode('change')
    store.setScannerMaxLag(20)
    store.setScannerShowNonSignificant(true)

    store.setActiveView('scanner')
    store.setActiveView('stats')
    store.setActiveView('overview')

    const next = useMarketStore.getState()
    expect(next.heatmapClustered).toBe(false)
    expect(next.heatmapViewMode).toBe('change')
    expect(next.scannerMaxLag).toBe(20)
    expect(next.scannerShowNonSignificant).toBe(true)
  })
})
