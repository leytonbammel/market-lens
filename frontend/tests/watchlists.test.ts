import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  deleteWatchlist,
  normalizeWatchlistName,
  parseWatchlists,
  upsertWatchlist,
  watchlistToPresetAssets,
} from '../src/utils/watchlists.ts'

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
