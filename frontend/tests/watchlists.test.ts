import { describe, expect, it } from 'vitest'
import {
  deleteWatchlist,
  normalizeWatchlistName,
  parseWatchlists,
  persistDeleteWatchlist,
  persistUpsertWatchlist,
  upsertWatchlist,
  WATCHLISTS_STORAGE_KEY,
  watchlistToPresetAssets,
} from '../src/utils/watchlists.ts'
import type { StorageLike } from '../src/utils/watchlists.ts'

function createMemoryStorage(failWrites = false): StorageLike {
  const map = new Map<string, string>()
  return {
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null
    },
    setItem(key: string, value: string) {
      if (failWrites) {
        throw new Error('QuotaExceededError')
      }
      map.set(key, value)
    },
  }
}

describe('watchlists utilities', () => {
  it('creates, updates by case-insensitive name, and deletes watchlists', () => {
    const initial = upsertWatchlist(
      [],
      '  Macro   Core  ',
      ['SPY', 'TLT', 'SPY'],
      { SPY: 'S&P 500 ETF' },
      '2026-01-01T00:00:00.000Z'
    )
    expect(initial).toHaveLength(1)
    expect(initial[0].name).toBe('Macro Core')
    expect(initial[0].tickers).toEqual(['SPY', 'TLT'])
    expect(initial[0].tickerNames.TLT).toBe('iShares 20+ Year Treasury Bond ETF')

    const updated = upsertWatchlist(
      initial,
      'macro core',
      ['GLD', 'FRED:DGS10'],
      {},
      '2026-01-02T00:00:00.000Z'
    )
    expect(updated).toHaveLength(1)
    expect(updated[0].id).toBe(initial[0].id)
    expect(updated[0].tickers).toEqual(['GLD', 'FRED:DGS10'])

    const afterDelete = deleteWatchlist(updated, updated[0].id)
    expect(afterDelete).toEqual([])
  })

  it('re-reads storage before each mutation and reports failed storage writes', () => {
    const storage = createMemoryStorage(false)
    // Simulate another tab writing a watchlist first
    storage.setItem(
      WATCHLISTS_STORAGE_KEY,
      JSON.stringify([
        {
          id: 'tab-b',
          name: 'Other Tab',
          tickers: ['QQQ'],
          tickerNames: {},
          savedAt: '2026-01-01T00:00:00.000Z',
        },
      ])
    )

    const saved = persistUpsertWatchlist('Local', ['SPY', 'GLD'], {}, storage)
    expect(saved.ok).toBe(true)
    expect(saved.error).toBeNull()
    expect(saved.watchlists.map((w) => w.name)).toEqual(['Local', 'Other Tab'])

    const removed = persistDeleteWatchlist('tab-b', storage)
    expect(removed.ok).toBe(true)
    expect(removed.watchlists.map((w) => w.name)).toEqual(['Local'])

    // Failing storage write must report ok: false with an error message
    const failing = createMemoryStorage(true)
    const failedSave = persistUpsertWatchlist('Blocked', ['SPY'], {}, failing)
    expect(failedSave.ok).toBe(false)
    expect(failedSave.error).toContain('Failed to save')
    expect(failedSave.watchlists).toEqual([])

    const failedDelete = persistDeleteWatchlist('missing', failing)
    expect(failedDelete.ok).toBe(false)
    expect(failedDelete.error).toContain('Failed to update')
  })

  it('ignores blank names or empty ticker lists and safely parses malformed JSON', () => {
    expect(upsertWatchlist([], '   ', ['SPY'], {})).toEqual([])
    expect(upsertWatchlist([], 'Empty', [], {})).toEqual([])
    expect(parseWatchlists('{invalid')).toEqual([])
    expect(parseWatchlists(JSON.stringify([{ id: '1', name: '', tickers: ['SPY'] }]))).toEqual([])

    const validJson = JSON.stringify([
      {
        id: 'wl-1',
        name: 'Rates',
        tickers: ['TLT', 'FRED:DGS10'],
        tickerNames: {},
        savedAt: '2026-01-01T00:00:00.000Z',
      },
    ])
    const parsed = parseWatchlists(validJson)
    expect(parsed).toHaveLength(1)
    expect(watchlistToPresetAssets(parsed[0])).toEqual([
      { ticker: 'TLT', name: 'iShares 20+ Year Treasury Bond ETF' },
      { ticker: 'FRED:DGS10', name: '10-Year Treasury Yield' },
    ])
    expect(normalizeWatchlistName('a'.repeat(80))).toHaveLength(48)
  })

  it('saves, sanitizes, and restores portfolio weights on watchlists', () => {
    const storage = createMemoryStorage(false)
    const saved = persistUpsertWatchlist(
      '60/40 Mix',
      ['SPY', 'TLT'],
      { SPY: 'S&P 500' },
      storage,
      '2026-01-03T00:00:00.000Z',
      { spy: 60, TLT: 40, UNKNOWN: 10, BAD: -5 }
    )
    expect(saved.ok).toBe(true)
    expect(saved.watchlists[0].portfolioWeights).toEqual({ SPY: 60, TLT: 40 })

    // All-zero custom weights are preserved as well
    const zeroSaved = persistUpsertWatchlist(
      'Zeroed',
      ['SPY', 'GLD'],
      {},
      storage,
      '2026-01-04T00:00:00.000Z',
      { SPY: 0, GLD: 0 }
    )
    expect(zeroSaved.ok).toBe(true)
    expect(zeroSaved.watchlists[0].portfolioWeights).toEqual({ SPY: 0, GLD: 0 })

    // Legacy stored watchlists without portfolioWeights default to {}
    const parsedLegacy = parseWatchlists(
      JSON.stringify([
        {
          id: 'legacy-1',
          name: 'Legacy',
          tickers: ['SPY', 'GLD'],
          tickerNames: {},
          savedAt: '2026-01-01T00:00:00.000Z',
        },
      ])
    )
    expect(parsedLegacy[0].portfolioWeights).toEqual({})

    // Reloading from storage preserves weights
    const reloaded = parseWatchlists(storage.getItem(WATCHLISTS_STORAGE_KEY))
    expect(reloaded.find((w) => w.name === '60/40 Mix')?.portfolioWeights).toEqual({
      SPY: 60,
      TLT: 40,
    })
    expect(reloaded.find((w) => w.name === 'Zeroed')?.portfolioWeights).toEqual({
      SPY: 0,
      GLD: 0,
    })
  })
})
