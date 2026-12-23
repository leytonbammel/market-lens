import { describe, expect, it } from 'vitest'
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
    expect(ordered).toEqual(['TLT', 'SPY', 'GLD'])
  })

  it('falls back to tickers when order is empty or clustering is disabled', () => {
    const ordered = getOrderedTickers({
      tickers: ['SPY', 'GLD'],
      order: [],
      matrix: { SPY: {}, GLD: {} },
    })
    expect(ordered).toEqual(['SPY', 'GLD'])

    const unclustered = getOrderedTickers(
      {
        tickers: ['SPY', 'GLD', 'TLT'],
        order: ['TLT', 'SPY', 'GLD'],
        matrix: { SPY: {}, GLD: {}, TLT: {} },
      },
      false
    )
    expect(unclustered).toEqual(['SPY', 'GLD', 'TLT'])
  })

  it('selects correlation vs change matrix values and formats cells cleanly', () => {
    const sample = {
      tickers: ['SPY', 'GLD'],
      matrix: { SPY: { SPY: 1, GLD: 0.42 }, GLD: { SPY: 0.42, GLD: 1 } },
      changes: { SPY: { SPY: 0, GLD: -0.18 }, GLD: { SPY: -0.18, GLD: 0 } },
    }
    expect(getHeatmapMatrixValues(sample, 'corr').SPY.GLD).toBe(0.42)
    expect(getHeatmapMatrixValues(sample, 'change').SPY.GLD).toBe(-0.18)
    expect(hasAnyOffDiagonalValue(['SPY', 'GLD'], sample.changes)).toBe(true)
    expect(
      hasAnyOffDiagonalValue(['SPY', 'GLD'], {
        SPY: { SPY: 0, GLD: null },
        GLD: { SPY: null, GLD: 0 },
      })
    ).toBe(false)
    expect(formatHeatmapCellText(0.42, 'corr')).toBe('0.42')
    expect(formatHeatmapCellText(0.18, 'change')).toBe('+0.18')
    expect(formatHeatmapCellText(-0.18, 'change')).toBe('-0.18')
    expect(formatHeatmapCellText(null, 'change')).toBe('—')
  })

  it('picks readable cell text from interpolated luminance across dark and light scales', () => {
    // Light theme mid-blue (+0.5) must use dark text, never unreadable white.
    expect(getHeatmapCellTextColor(0.5, LIGHT_SCALE, '#191919')).toBe('#0b0b0b')
    // Dark theme neutral (0) must use light text.
    expect(getHeatmapCellTextColor(0, DARK_SCALE, '#efefef')).toBe('#ffffff')
    // Null falls back to neutral text color.
    expect(getHeatmapCellTextColor(null, LIGHT_SCALE, '#191919')).toBe('#191919')

    // Every sample point in both themes must pick the higher-contrast ink (>= 4.4:1 optimum).
    for (const scale of [DARK_SCALE, LIGHT_SCALE]) {
      for (const value of [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1]) {
        const bgRgb = interpolateCellRgb(value, scale)!
        const bgLum = relativeLuminance(bgRgb)
        const textHex = getHeatmapCellTextColor(value, scale, '#191919')
        const otherHex = textHex === '#ffffff' ? '#0b0b0b' : '#ffffff'
        const chosenRatio = contrastRatio(bgLum, relativeLuminance(parseHexColor(textHex)!))
        const otherRatio = contrastRatio(bgLum, relativeLuminance(parseHexColor(otherHex)!))
        expect(chosenRatio).toBeGreaterThanOrEqual(otherRatio)
        expect(chosenRatio).toBeGreaterThanOrEqual(4.4)
      }
    }
  })

  it('hides or shrinks cell labels when container is narrow (390px) and shows them on desktop', () => {
    const mobile8 = getHeatmapLabelSpec(340, 360, 8)
    expect(mobile8.showLabels).toBe(false)

    const mobile6 = getHeatmapLabelSpec(340, 360, 6)
    expect(mobile6.showLabels).toBe(true)
    expect(mobile6.fontSize).toBe(9)

    const desktop6 = getHeatmapLabelSpec(680, 520, 6)
    expect(desktop6.showLabels).toBe(true)
    expect(desktop6.fontSize).toBe(11)
  })

  it('moves keyboard cursor within grid boundaries', () => {
    expect(moveHeatmapCursor({ row: 0, col: 0 }, 'ArrowUp', 4)).toEqual({ row: 0, col: 0 })
    expect(moveHeatmapCursor({ row: 0, col: 0 }, 'ArrowDown', 4)).toEqual({ row: 1, col: 0 })
    expect(moveHeatmapCursor({ row: 1, col: 2 }, 'ArrowRight', 4)).toEqual({ row: 1, col: 3 })
    expect(moveHeatmapCursor({ row: 1, col: 3 }, 'ArrowRight', 4)).toEqual({ row: 1, col: 3 })
    expect(moveHeatmapCursor({ row: 2, col: 2 }, 'Home', 4)).toEqual({ row: 2, col: 0 })
    expect(moveHeatmapCursor({ row: 2, col: 0 }, 'End', 4)).toEqual({ row: 2, col: 3 })
  })
})
