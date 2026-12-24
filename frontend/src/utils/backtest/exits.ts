import type { ExitSummaryRow, TradeSummary } from '../../api/backtestApi.ts'
import { getSignedTone } from '../assetStats.ts'
import {
  DASH,
  formatBacktestNumber,
  formatBacktestPct,
} from './results.ts'

export const MIN_AFTER_EXITS = 5

export const PROFIT_FACTOR_HINT =
  'Money made by gaining trades divided by money lost by losing ones'

export const EXITS_METHOD_LINE =
  'Next 20 days: what the price did on average after the exit, seen from the side of the trade. Above the usual figure, leaving early cost something; below it, leaving helped. It is an average of few cases that often overlap, so small differences mean little.'

export interface ClosedTradeMetricTile {
  id: 'win-rate' | 'avg-gain' | 'avg-loss' | 'profit-factor'
  label: string
  value: string
  hint?: string
  tone?: 'positive' | 'negative' | 'neutral'
}

export interface AfterMoveCell {
  text: string
  title: string | undefined
}

export function normalizeExits(exits: ExitSummaryRow[] | null | undefined): ExitSummaryRow[] {
  return Array.isArray(exits) ? exits : []
}

export function hasClosedTrades(summary: Pick<TradeSummary, 'closed'> | null | undefined): boolean {
  return Boolean(summary && Number.isFinite(summary.closed) && summary.closed > 0)
}

function signedPctTone(value: number | null | undefined): 'positive' | 'negative' | 'neutral' {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'neutral'
  if (Math.abs(value) < 0.0005) return 'neutral'
  return getSignedTone(value)
}

export function buildClosedTradeMetrics(
  summary: TradeSummary | null | undefined
): ClosedTradeMetricTile[] {
  if (!summary || !hasClosedTrades(summary)) return []
  return [
    {
      id: 'win-rate',
      label: 'Win rate',
      value: formatBacktestPct(summary.win_rate, 1, false),
    },
    {
      id: 'avg-gain',
      label: 'Average gain',
      value: formatBacktestPct(summary.avg_gain, 1, true),
      tone: signedPctTone(summary.avg_gain),
    },
    {
      id: 'avg-loss',
      label: 'Average loss',
      value: formatBacktestPct(summary.avg_loss, 1, true),
      tone: signedPctTone(summary.avg_loss),
    },
    {
      id: 'profit-factor',
      label: 'Profit factor',
      value: formatBacktestNumber(summary.profit_factor, 2, false),
      hint: PROFIT_FACTOR_HINT,
    },
  ]
}

export function formatAfterMoveCell(
  value: number | null | undefined,
  afterCount: number | null | undefined
): AfterMoveCell {
  if (value !== null && value !== undefined && Number.isFinite(value)) {
    return {
      text: formatBacktestPct(value, 1, true),
      title: undefined,
    }
  }
  if (typeof afterCount === 'number' && Number.isFinite(afterCount) && afterCount < MIN_AFTER_EXITS) {
    const count = Math.max(0, Math.floor(afterCount))
    const detail = count === 0 ? 'none had 20 days left' : `${count} had 20 days left`
    return {
      text: DASH,
      title: `Fewer than ${MIN_AFTER_EXITS} exits had 20 trading days left in the test (${detail}).`,
    }
  }
  return {
    text: DASH,
    title: undefined,
  }
}
