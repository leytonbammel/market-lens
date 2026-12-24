import { describe, expect, it } from 'vitest'
import type { ExitSummaryRow, TradeSummary } from '../src/api/backtestApi.ts'
import {
  buildClosedTradeMetrics,
  EXITS_METHOD_LINE,
  formatAfterMoveCell,
  hasClosedTrades,
  MIN_AFTER_EXITS,
  normalizeExits,
  PROFIT_FACTOR_HINT,
} from '../src/utils/backtest/exits.ts'
import { DASH } from '../src/utils/backtest/results.ts'

describe('backtest exits summary and formatting', () => {
  it('treats missing, null, or empty exits as an empty list', () => {
    expect(normalizeExits(undefined)).toEqual([])
    expect(normalizeExits(null)).toEqual([])
    expect(normalizeExits([])).toEqual([])

    const sample: ExitSummaryRow[] = [
      {
        reason: 'rule',
        count: 5,
        win_rate: 0.8,
        avg_return: 0.031,
        avg_days: 27.6,
        pnl: 980,
        after_count: 5,
        after: 0.014,
        usual: 0.019,
      },
    ]
    expect(normalizeExits(sample)).toEqual(sample)
  })

  it('hides closed trade figures when no trades are closed or summary is missing', () => {
    expect(hasClosedTrades(null)).toBe(false)
    expect(hasClosedTrades(undefined)).toBe(false)
    expect(hasClosedTrades({ closed: 0 })).toBe(false)
    expect(hasClosedTrades({ closed: 1 })).toBe(true)

    const zeroClosed: TradeSummary = {
      closed: 0,
      open: 2,
      win_rate: null,
      profit_factor: null,
      avg_return: null,
      avg_gain: null,
      avg_loss: null,
      avg_days: null,
    }
    expect(buildClosedTradeMetrics(zeroClosed)).toEqual([])
    expect(buildClosedTradeMetrics(null)).toEqual([])
    expect(buildClosedTradeMetrics(undefined)).toEqual([])
  })

  it('formats closed trade figures including null fields and zero values', () => {
    const populated: TradeSummary = {
      closed: 8,
      open: 1,
      win_rate: 0.625,
      profit_factor: 2.1,
      avg_return: 0.016,
      avg_gain: 0.032,
      avg_loss: -0.015,
      avg_days: 22.4,
    }
    expect(buildClosedTradeMetrics(populated)).toEqual([
      { id: 'win-rate', label: 'Win rate', value: '62.5%' },
      { id: 'avg-gain', label: 'Average gain', value: '+3.2%', tone: 'positive' },
      { id: 'avg-loss', label: 'Average loss', value: '-1.5%', tone: 'negative' },
      {
        id: 'profit-factor',
        label: 'Profit factor',
        value: '2.10',
        hint: PROFIT_FACTOR_HINT,
      },
    ])

    const allNull: TradeSummary = {
      closed: 3,
      open: 0,
      win_rate: null,
      profit_factor: null,
      avg_return: null,
      avg_gain: null,
      avg_loss: null,
      avg_days: null,
    }
    expect(buildClosedTradeMetrics(allNull)).toEqual([
      { id: 'win-rate', label: 'Win rate', value: DASH },
      { id: 'avg-gain', label: 'Average gain', value: DASH, tone: 'neutral' },
      { id: 'avg-loss', label: 'Average loss', value: DASH, tone: 'neutral' },
      {
        id: 'profit-factor',
        label: 'Profit factor',
        value: DASH,
        hint: PROFIT_FACTOR_HINT,
      },
    ])

    const allZero: TradeSummary = {
      closed: 2,
      open: 0,
      win_rate: 0,
      profit_factor: 0,
      avg_return: 0,
      avg_gain: 0,
      avg_loss: 0,
      avg_days: 0,
    }
    expect(buildClosedTradeMetrics(allZero)).toEqual([
      { id: 'win-rate', label: 'Win rate', value: '0.0%' },
      { id: 'avg-gain', label: 'Average gain', value: '0.0%', tone: 'neutral' },
      { id: 'avg-loss', label: 'Average loss', value: '0.0%', tone: 'neutral' },
      {
        id: 'profit-factor',
        label: 'Profit factor',
        value: '0.00',
        hint: PROFIT_FACTOR_HINT,
      },
    ])
  })

  it('formats 20-day post-exit cells for values, zero, and fewer than 5 exits', () => {
    expect(formatAfterMoveCell(0.014, 5)).toEqual({ text: '+1.4%', title: undefined })
    expect(formatAfterMoveCell(-0.023, 8)).toEqual({ text: '-2.3%', title: undefined })
    expect(formatAfterMoveCell(0, 6)).toEqual({ text: '0.0%', title: undefined })

    const few = formatAfterMoveCell(null, 3)
    expect(few.text).toBe(DASH)
    expect(few.title).toContain(`Fewer than ${MIN_AFTER_EXITS} exits`)
    expect(few.title).toContain('3 had 20 days left')

    const none = formatAfterMoveCell(null, 0)
    expect(none.text).toBe(DASH)
    expect(none.title).toContain(`Fewer than ${MIN_AFTER_EXITS} exits`)
    expect(none.title).toContain('none had 20 days left')

    expect(formatAfterMoveCell(null, 5)).toEqual({ text: DASH, title: undefined })
    expect(formatAfterMoveCell(undefined, undefined)).toEqual({ text: DASH, title: undefined })
    expect(formatAfterMoveCell(Number.NaN, 2).text).toBe(DASH)
  })

  it('keeps exact plain-language hint and method line', () => {
    expect(PROFIT_FACTOR_HINT).toBe(
      'Money made by gaining trades divided by money lost by losing ones'
    )
    expect(EXITS_METHOD_LINE).toBe(
      'Next 20 days: what the price did on average after the exit, seen from the side of the trade. Above the usual figure, leaving early cost something; below it, leaving helped. It is an average of few cases that often overlap, so small differences mean little.'
    )
  })
})
