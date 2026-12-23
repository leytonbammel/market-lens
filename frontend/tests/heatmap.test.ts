import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  getHeatmapCellTextColor,
  getOrderedTickers,
  moveHeatmapCursor,
} from '../src/utils/heatmap.ts'

describe('heatmap utilities', () => {
  it('uses backend clustered order when available', () => {
    const ordered = getOrderedTickers({
      tickers: ['SPY', 'GLD', 'TLT'],
      order: ['TLT', 'SPY', 'GLD'],
      matrix: { SPY: {}, GLD: {}, TLT: {} },
    })
    assert.deepEqual(ordered, ['TLT', 'SPY', 'GLD'])
  })

  it('falls back to tickers when order is empty', () => {
    const ordered = getOrderedTickers({
      tickers: ['SPY', 'GLD'],
      order: [],
      matrix: { SPY: {}, GLD: {} },
    })
    assert.deepEqual(ordered, ['SPY', 'GLD'])
  })

  it('keeps cell text readable across saturated and neutral correlations', () => {
    assert.equal(getHeatmapCellTextColor(0.85, '#191919'), '#ffffff')
    assert.equal(getHeatmapCellTextColor(-0.6, '#efefef'), '#ffffff')
    assert.equal(getHeatmapCellTextColor(0.12, '#191919'), '#191919')
    assert.equal(getHeatmapCellTextColor(0, '#efefef'), '#efefef')
    assert.equal(getHeatmapCellTextColor(null, '#efefef'), '#efefef')
  })

  it('moves keyboard cursor within grid boundaries', () => {
    assert.deepEqual(moveHeatmapCursor({ row: 0, col: 0 }, 'ArrowUp', 4), { row: 0, col: 0 })
    assert.deepEqual(moveHeatmapCursor({ row: 0, col: 0 }, 'ArrowDown', 4), { row: 1, col: 0 })
    assert.deepEqual(moveHeatmapCursor({ row: 1, col: 2 }, 'ArrowRight', 4), { row: 1, col: 3 })
    assert.deepEqual(moveHeatmapCursor({ row: 1, col: 3 }, 'ArrowRight', 4), { row: 1, col: 3 })
    assert.deepEqual(moveHeatmapCursor({ row: 2, col: 2 }, 'Home', 4), { row: 2, col: 0 })
    assert.deepEqual(moveHeatmapCursor({ row: 2, col: 0 }, 'End', 4), { row: 2, col: 3 })
  })
})
