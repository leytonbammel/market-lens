import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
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
    assert.equal(initial.length, 1)
    assert.equal(initial[0].name, 'Macro Core')
    assert.deepEqual(initial[0].tickers, ['SPY', 'TLT'])
    assert.equal(initial[0].tickerNames.TLT, 'iShares 20+ Year Treasury Bond ETF')

    const updated = upsertWatchlist(
      initial,
      'macro core',
      ['GLD', 'FRED:DGS10'],
      {},
      '2026-01-02T00:00:00.000Z'
    )
    assert.equal(updated.length, 1)
    assert.equal(updated[0].id, initial[0].id)
    assert.deepEqual(updated[0].tickers, ['GLD', 'FRED:DGS10'])

    const afterDelete = deleteWatchlist(updated, updated[0].id)
    assert.deepEqual(afterDelete, [])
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
    assert.equal(saved.ok, true)
    assert.equal(saved.error, null)
    assert.deepEqual(
      saved.watchlists.map((w) => w.name),
      ['Local', 'Other Tab']
    )

    const removed = persistDeleteWatchlist('tab-b', storage)
    assert.equal(removed.ok, true)
    assert.deepEqual(
      removed.watchlists.map((w) => w.name),
      ['Local']
    )

    // Failing storage write must report ok: false with an error message
    const failing = createMemoryStorage(true)
    const failedSave = persistUpsertWatchlist('Blocked', ['SPY'], {}, failing)
    assert.equal(failedSave.ok, false)
    assert.ok(failedSave.error && failedSave.error.includes('Failed to save'))
    assert.deepEqual(failedSave.watchlists, [])

    const failedDelete = persistDeleteWatchlist('missing', failing)
    assert.equal(failedDelete.ok, false)
    assert.ok(failedDelete.error && failedDelete.error.includes('Failed to update'))
  })

  it('ignores blank names or empty ticker lists and safely parses malformed JSON', () => {
    assert.deepEqual(upsertWatchlist([], '   ', ['SPY'], {}), [])
    assert.deepEqual(upsertWatchlist([], 'Empty', [], {}), [])
    assert.deepEqual(parseWatchlists('{invalid'), [])
    assert.deepEqual(parseWatchlists(JSON.stringify([{ id: '1', name: '', tickers: ['SPY'] }])), [])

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
    assert.equal(parsed.length, 1)
    assert.deepEqual(watchlistToPresetAssets(parsed[0]), [
      { ticker: 'TLT', name: 'iShares 20+ Year Treasury Bond ETF' },
      { ticker: 'FRED:DGS10', name: '10-Year Treasury Yield' },
    ])
    assert.equal(normalizeWatchlistName('a'.repeat(80)).length, 48)
  })
})
