import type { BacktestSuccessResponse } from '../../api/backtestApi.ts'
import { formatFixed, formatSigned } from '../numbers.ts'

const LOW_TRADE_THRESHOLD = 30

function pct(value: number | null | undefined, signed = true): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '–'
  const num = value * 100
  return signed ? `${formatSigned(num, 1)}%` : `${formatFixed(num, 1)}%`
}

/**
 * One-paragraph plain-language verdict in neutral past tense.
 * Covers return vs holding all assets, worst fall vs holding,
 * out-of-sample holdout consistency, and low-trade-count caution (<30 closed).
 */
export function buildBacktestVerdict(result: BacktestSuccessResponse): string {
  const parts: string[] = []
  const strat = result.metrics
  const hold = result.comparisons.find((c) => c.id === 'hold')?.metrics ?? null

  if (result.bust) {
    parts.push(
      `From ${result.start} to ${result.end}, the strategy lost all equity and stopped early.`
    )
  } else if (strat.total_return !== null && hold?.total_return !== null && hold !== null) {
    const diff = strat.total_return - hold.total_return
    const comparison =
      Math.abs(diff) < 0.005
        ? `matching holding all assets equally (${pct(hold.total_return)})`
        : diff > 0
          ? `ahead of holding all assets equally (${pct(hold.total_return)})`
          : `behind holding all assets equally (${pct(hold.total_return)})`
    parts.push(
      `From ${result.start} to ${result.end}, the strategy returned ${pct(strat.total_return)}, ${comparison}.`
    )
  } else {
    parts.push(
      `From ${result.start} to ${result.end}, the strategy returned ${pct(strat.total_return)}.`
    )
  }

  if (strat.max_drawdown !== null) {
    const stratFall = pct(Math.abs(strat.max_drawdown), false)
    if (hold?.max_drawdown !== null && hold !== null) {
      const holdFall = pct(Math.abs(hold.max_drawdown), false)
      const diffFall = Math.abs(strat.max_drawdown) - Math.abs(hold.max_drawdown)
      const fallRelation =
        Math.abs(diffFall) < 0.005
          ? `similar to holding (${holdFall})`
          : diffFall < 0
            ? `smaller than holding (${holdFall})`
            : `deeper than holding (${holdFall})`
      parts.push(`Its worst fall from a peak was ${stratFall}, ${fallRelation}.`)
    } else {
      parts.push(`Its worst fall from a peak was ${stratFall}.`)
    }
  }

  const before = result.split?.strategy.before ?? null
  const after = result.split?.strategy.after ?? null
  const holdAfter = result.split?.hold.after ?? null
  if (result.split && before?.ann_return !== null && after?.ann_return !== null && before && after) {
    const heldUpReturn =
      holdAfter?.total_return !== null && holdAfter !== null && after.total_return !== null
        ? after.total_return >= holdAfter.total_return
        : after.ann_return > 0
    const sharpeHeldUp =
      before.sharpe !== null && after.sharpe !== null
        ? after.sharpe >= before.sharpe * 0.5 && after.sharpe > 0
        : heldUpReturn
    if (heldUpReturn && sharpeHeldUp) {
      parts.push(
        `In the out-of-sample period after ${result.split.date}, results held up (${pct(after.total_return)} total return).`
      )
    } else if (after.total_return !== null && after.total_return < 0) {
      parts.push(
        `In the out-of-sample period after ${result.split.date}, performance weakened to ${pct(after.total_return)}.`
      )
    } else {
      parts.push(
        `In the out-of-sample period after ${result.split.date}, results softened compared with the earlier stretch (${pct(after.total_return)} total return).`
      )
    }
  }

  const closed = result.trade_summary.closed
  if (closed === 0) {
    parts.push('No closed trades were recorded over this window, so there is little trade evidence to judge.')
  } else if (closed < LOW_TRADE_THRESHOLD) {
    parts.push(
      `Only ${closed} closed ${closed === 1 ? 'trade' : 'trades'} occurred (fewer than ${LOW_TRADE_THRESHOLD}), which is too small a sample to draw firm conclusions.`
    )
  }

  return parts.join(' ')
}
