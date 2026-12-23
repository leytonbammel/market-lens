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

  it('replaces unusable stored values by the defaults', async () => {
    const { store } = await loadStore({ heatmapRegime: 'panic', stressBenchmark: 'a/b' })
    expect(store.getState()).toMatchObject({ heatmapRegime: 'all', stressBenchmark: 'SPY' })
  })
})
