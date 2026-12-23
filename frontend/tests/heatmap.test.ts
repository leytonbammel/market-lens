import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  contrastRatio,
  formatHeatmapCellText,
  getHeatmapCellTextColor,
  getHeatmapLabelSpec,
  getHeatmapMatrixValues,
  getOrderedTickers,
  hasAnyOffDiagonalValue,
  interpolateCellRgb,
  moveHeatmapCursor,
  parseHexColor,
  relativeLuminance,
} from '../src/utils/heatmap.ts'

const DARK_SCALE = { neg: '#eb6263', mid: '#383838', pos: '#338ced' }
const LIGHT_SCALE = { neg: '#eb6263', mid: '#efefef', pos: '#338ced' }

describe('heatmap utilities', () => {
  it('uses backend clustered order when available', () => {
    const ordered = getOrderedTickers({
      tickers: ['SPY', 'GLD', 'TLT'],
      order: ['TLT', 'SPY', 'GLD'],
      matrix: { SPY: {}, GLD: {}, TLT: {} },
    })
    assert.deepEqual(ordered, ['TLT', 'SPY', 'GLD'])
  })

  it('falls back to tickers when order is empty or clustering is disabled', () => {
    const ordered = getOrderedTickers({
      tickers: ['SPY', 'GLD'],
      order: [],
      matrix: { SPY: {}, GLD: {} },
    })
    assert.deepEqual(ordered, ['SPY', 'GLD'])

    const unclustered = getOrderedTickers(
      {
        tickers: ['SPY', 'GLD', 'TLT'],
        order: ['TLT', 'SPY', 'GLD'],
        matrix: { SPY: {}, GLD: {}, TLT: {} },
      },
      false
    )
    assert.deepEqual(unclustered, ['SPY', 'GLD', 'TLT'])
  })

  it('selects correlation vs change matrix values and formats cells cleanly', () => {
    const sample = {
      tickers: ['SPY', 'GLD'],
      matrix: { SPY: { SPY: 1, GLD: 0.42 }, GLD: { SPY: 0.42, GLD: 1 } },
      changes: { SPY: { SPY: 0, GLD: -0.18 }, GLD: { SPY: -0.18, GLD: 0 } },
    }
    assert.equal(getHeatmapMatrixValues(sample, 'corr').SPY.GLD, 0.42)
    assert.equal(getHeatmapMatrixValues(sample, 'change').SPY.GLD, -0.18)
    assert.equal(hasAnyOffDiagonalValue(['SPY', 'GLD'], sample.changes), true)
    assert.equal(
      hasAnyOffDiagonalValue(['SPY', 'GLD'], {
        SPY: { SPY: 0, GLD: null },
        GLD: { SPY: null, GLD: 0 },
      }),
      false
    )
    assert.equal(formatHeatmapCellText(0.42, 'corr'), '0.42')
    assert.equal(formatHeatmapCellText(0.18, 'change'), '+0.18')
    assert.equal(formatHeatmapCellText(-0.18, 'change'), '-0.18')
    assert.equal(formatHeatmapCellText(null, 'change'), '—')
  })

  it('picks readable cell text from interpolated luminance across dark and light scales', () => {
    // Light theme mid-blue (+0.5) must use dark text, never unreadable white.
    assert.equal(getHeatmapCellTextColor(0.5, LIGHT_SCALE, '#191919'), '#0b0b0b')
    // Dark theme neutral (0) must use light text.
    assert.equal(getHeatmapCellTextColor(0, DARK_SCALE, '#efefef'), '#ffffff')
    // Null falls back to neutral text color.
    assert.equal(getHeatmapCellTextColor(null, LIGHT_SCALE, '#191919'), '#191919')

    // Every sample point in both themes must pick the higher-contrast ink (>= 4.4:1 optimum).
    for (const scale of [DARK_SCALE, LIGHT_SCALE]) {
      for (const value of [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1]) {
        const bgRgb = interpolateCellRgb(value, scale)!
        const bgLum = relativeLuminance(bgRgb)
        const textHex = getHeatmapCellTextColor(value, scale, '#191919')
        const otherHex = textHex === '#ffffff' ? '#0b0b0b' : '#ffffff'
        const chosenRatio = contrastRatio(bgLum, relativeLuminance(parseHexColor(textHex)!))
        const otherRatio = contrastRatio(bgLum, relativeLuminance(parseHexColor(otherHex)!))
        assert.ok(chosenRatio >= otherRatio)
        assert.ok(
          chosenRatio >= 4.4,
          `Expected >=4.4 contrast for ${value}, got ${chosenRatio.toFixed(2)}`
        )
      }
    }
  })

  it('hides or shrinks cell labels when container is narrow (390px) and shows them on desktop', () => {
    const mobile8 = getHeatmapLabelSpec(340, 360, 8)
    assert.equal(mobile8.showLabels, false)

    const mobile6 = getHeatmapLabelSpec(340, 360, 6)
    assert.equal(mobile6.showLabels, true)
    assert.equal(mobile6.fontSize, 9)

    const desktop6 = getHeatmapLabelSpec(680, 520, 6)
    assert.equal(desktop6.showLabels, true)
    assert.equal(desktop6.fontSize, 11)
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
