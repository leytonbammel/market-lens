import { describe, expect, it } from 'vitest'
import type { TradeRow } from '../src/api/backtestApi.ts'
import {
  buildPositionMarksAndSpans,
  buildSpanPolygonCoords,
  buildSpanStripCoords,
  computeLocalPriceRange,
  computeTradeZoomRange,
  countSpansInWindow,
  describePricePositionsChart,
  formatSignificantPrice,
  reconstructAssetPrices,
  shouldDefaultLogScale,
} from '../src/utils/backtest/pricePositions.ts'

function makeTrade(overrides: Partial<TradeRow> = {}): TradeRow {
  return {
    ticker: 'SPY',
    side: 'long',
    entry: '2025-02-03',
    exit: '2025-03-10',
    entry_price: 500,
    exit_price: 525,
    days: 35,
    pnl: 500,
    return: 0.05,
    costs: 5,
    worst: -0.01,
    best: 0.06,
    exit_reason: 'rule',
    ...overrides,
  }
}

describe('pricePositions utilities', () => {
  it('reconstructs raw prices from asset_series index and statLast', () => {
    const out = reconstructAssetPrices(
      {
        kind: 'price',
        investable: true,
        dates: ['2025-01-02', '2025-01-03', '2025-01-06'],
        index: [100, 105, 110],
        drawdown: [0, 0, 0],
      },
      550
    )
    expect(out.isRebased).toBe(false)
    expect(out.prices).toEqual([500, 525, 550])
  })

  it('prefers trade entry_price scale over statLast and preserves tiny prices without rounding to 0', () => {
    const out = reconstructAssetPrices(
      {
        kind: 'price',
        investable: true,
        dates: ['2025-02-03', '2025-02-04'],
        index: [100, 120],
        drawdown: [0, 0],
      },
      999,
      [makeTrade({ entry: '2025-02-03', entry_price: 0.0000123 })]
    )
    expect(out.isRebased).toBe(false)
    expect(out.prices[0]).toBeCloseTo(0.0000123, 10)
    expect(out.prices[1]).toBeCloseTo(0.00001476, 10)
    expect(formatSignificantPrice(0.0000123)).toBe('0.0000123')
  })

  it('ends open trades at entry + days and uses bust wording after a wipe-out', () => {
    const openTrade = makeTrade({
      ticker: 'SPY',
      side: 'long',
      entry: '2025-02-01',
      exit: null,
      days: 15,
      entry_price: 500,
      exit_price: null,
      exit_reason: null,
    })

    const res = buildPositionMarksAndSpans([openTrade], 'SPY', '2025-12-01', 'USD', null, true)
    expect(res.longSpans[0].end).toBe('2025-02-16')
    expect(res.longEntries.text[0]).toContain('Still open when the account was wiped out')
    // Unconverted price has no currency prefix, while PnL still uses run baseCurrency (USD)
    expect(res.longEntries.text[0]).toContain('Price: 500')
    expect(res.longEntries.text[0]).not.toContain('Price: USD 500')
    expect(res.longEntries.text[0]).toContain('USD 500')

    const zoom = computeTradeZoomRange(openTrade, '2025-01-01', '2025-12-01')
    expect(zoom.end < '2025-05-01').toBe(true)
  })

  it('defaults to log scale when max/min price exceeds 5x and builds span strips', () => {
    expect(shouldDefaultLogScale([100, 200, 450])).toBe(false)
    expect(shouldDefaultLogScale([100, 300, 501])).toBe(true)

    const spans = [
      { start: '2025-01-02', end: '2025-02-01', side: 'long' as const, isOpen: false },
      { start: '2025-03-01', end: '2025-04-01', side: 'long' as const, isOpen: false },
    ]
    expect(countSpansInWindow(spans, '2025-02-15', '2025-05-01')).toBe(1)
    const strip = buildSpanStripCoords(spans, 10)
    expect(strip.x).toEqual(['2025-01-02', '2025-02-01', null, '2025-03-01', '2025-04-01', null])
    expect(strip.y).toEqual([10, 10, null, 10, 10, null])
  })

  it('builds marks and spans for open, closed long, and short trades', () => {
    const trades: TradeRow[] = [
      makeTrade({
        ticker: 'SPY',
        side: 'long',
        entry: '2025-02-03',
        exit: '2025-03-10',
        entry_price: 500,
        exit_price: 525,
        exit_reason: 'stop_loss',
      }),
      makeTrade({
        ticker: 'SPY',
        side: 'short',
        entry: '2025-04-01',
        exit: '2025-05-01',
        entry_price: 530,
        exit_price: 505,
        return: 0.047,
        pnl: 470,
        exit_reason: 'take_profit',
      }),
      makeTrade({
        ticker: 'SPY',
        side: 'long',
        entry: '2025-06-02',
        exit: null,
        days: 182,
        entry_price: 515,
        exit_price: null,
        return: 0.02,
        pnl: 200,
        exit_reason: null,
      }),
      makeTrade({
        ticker: 'GLD',
        side: 'long',
        entry: '2025-02-03',
        exit: '2025-03-10',
      }),
    ]

    const res = buildPositionMarksAndSpans(trades, 'SPY', '2025-12-01', 'USD')
    expect(res.longEntries.x).toEqual(['2025-02-03', '2025-06-02'])
    expect(res.longExits.x).toEqual(['2025-03-10']) // open trade has no exit mark
    expect(res.shortEntries.x).toEqual(['2025-04-01'])
    expect(res.shortExits.x).toEqual(['2025-05-01'])

    // Open trade span extends to runEnd
    expect(res.longSpans).toEqual([
      { start: '2025-02-03', end: '2025-03-10', side: 'long', isOpen: false },
      { start: '2025-06-02', end: '2025-12-01', side: 'long', isOpen: true },
    ])
    expect(res.shortSpans).toEqual([
      { start: '2025-04-01', end: '2025-05-01', side: 'short', isOpen: false },
    ])

    // Hover text includes date, price, worded reason, and result
    expect(res.longExits.text[0]).toContain('2025-03-10')
    expect(res.longExits.text[0]).toContain('USD 525')
    expect(res.longExits.text[0]).toContain('Stop loss')
    expect(res.longExits.text[0]).toContain('+5.0%')

    expect(res.longEntries.text[1]).toContain('Still open')
    expect(res.shortExits.text[0]).toContain('Take profit')
  })

  it('keeps trace arrays O(1) and builds a single polygon trace for 500 trades', () => {
    const manyTrades: TradeRow[] = Array.from({ length: 500 }, (_, i) => {
      const month = String((i % 11) + 1).padStart(2, '0')
      const day = String((i % 20) + 1).padStart(2, '0')
      const exitDay = String((i % 20) + 5).padStart(2, '0')
      return makeTrade({
        ticker: 'SPY',
        side: i % 3 === 0 ? 'short' : 'long',
        entry: `2024-${month}-${day}`,
        exit: `2024-${month}-${exitDay}`,
        entry_price: 400 + (i % 25),
        exit_price: 405 + (i % 25),
      })
    })

    const res = buildPositionMarksAndSpans(manyTrades, 'SPY', '2024-12-31', 'USD')
    expect(res.longSpans.length + res.shortSpans.length).toBe(500)
    expect(res.longEntries.x.length).toBe(res.longSpans.length)
    expect(res.shortEntries.x.length).toBe(res.shortSpans.length)

    const longPoly = buildSpanPolygonCoords(res.longSpans, 390, 440)
    expect(longPoly.x.length).toBe(res.longSpans.length * 6)
    expect(longPoly.x[5]).toBeNull()
    expect(longPoly.y[5]).toBeNull()
  })

  it('computes zoom window with room on both sides and frames local prices', () => {
    const trade = makeTrade({ entry: '2025-05-01', exit: '2025-05-15' })
    const zoom = computeTradeZoomRange(trade, '2025-01-01', '2025-12-31')
    expect(zoom.start < '2025-05-01').toBe(true)
    expect(zoom.end > '2025-05-15').toBe(true)

    const range = computeLocalPriceRange(
      ['2025-04-20', '2025-05-01', '2025-05-15', '2025-08-01'],
      [495, 500, 525, 900],
      zoom.start,
      zoom.end,
      trade
    )
    expect(range).not.toBeNull()
    expect(range![0]).toBeLessThan(495)
    expect(range![1]).toBeGreaterThan(525)
    expect(range![1]).toBeLessThan(600) // 900 outside window is excluded
  })

  it('builds a descriptive accessible summary for the chart', () => {
    const t1 = makeTrade({ side: 'long' })
    const t2 = makeTrade({ side: 'short', exit: null, exit_price: null, exit_reason: null })
    const text = describePricePositionsChart('SPY', '2025-01-01', '2025-12-01', [t1, t2], t1)
    expect(text).toContain('SPY')
    expect(text).toContain('2 trades')
    expect(text).toContain('1 long, 1 short, 1 still open')
    expect(text).toContain('Zoomed to long trade')
  })
})
