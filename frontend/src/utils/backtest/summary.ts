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
 * Covers return vs holding all assets (and Sharpe divergence when opposite),
 * worst fall vs holding, out-of-sample holdout yearly return vs before & holding,
 * and low-trade-count caution (<30 closed).
 */
const LATE_ASSET_DAYS = 31

/** Assets whose prices begin well after the test does, earliest first. */
export function findLateAssets(
  result: Pick<BacktestSuccessResponse, 'start' | 'assets'>
): { ticker: string; first: string }[] {
  const start = Date.parse(result.start)
  return result.assets
    .flatMap(({ ticker, first }) =>
      first && (Date.parse(first) - start) / 86_400_000 > LATE_ASSET_DAYS ? [{ ticker, first }] : []
    )
    .sort((a, b) => a.first.localeCompare(b.first))
}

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

    if (
      strat.sharpe !== null &&
      hold.sharpe !== null &&
      Math.abs(diff) >= 0.005 &&
      Math.abs(strat.sharpe - hold.sharpe) >= 0.05
    ) {
      if (diff < 0 && strat.sharpe > hold.sharpe) {
        parts.push(
          `Even with the lower return, its return per unit of risk (Sharpe ${formatFixed(strat.sharpe, 2)}) was higher than holding (${formatFixed(hold.sharpe, 2)}).`
        )
      } else if (diff > 0 && strat.sharpe < hold.sharpe) {
        parts.push(
          `Despite the higher return, its return per unit of risk (Sharpe ${formatFixed(strat.sharpe, 2)}) was lower than holding (${formatFixed(hold.sharpe, 2)}).`
        )
      }
    }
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
  if (
    result.split &&
    before?.ann_return !== null &&
    after?.ann_return !== null &&
    before &&
    after
  ) {
    const holdText =
      holdAfter?.ann_return !== null && holdAfter !== null
        ? `; holding returned ${pct(holdAfter.ann_return)} a year`
        : ''
    parts.push(
      `After ${result.split.date} it returned ${pct(after.ann_return)} a year, against ${pct(before.ann_return)} before${holdText}.`
    )
  }

  const closed = result.trade_summary.closed
  if (closed === 0) {
    parts.push(
      result.trade_summary.open > 0
        ? 'Every position it opened was still held at the end, so there are no finished trades to judge it by.'
        : 'It held nothing in this period.'
    )
  } else if (closed < LOW_TRADE_THRESHOLD) {
    parts.push(
      `Only ${closed} closed ${closed === 1 ? 'trade' : 'trades'} occurred (fewer than ${LOW_TRADE_THRESHOLD}), which is too small a sample to draw firm conclusions.`
    )
  }

  return parts.join(' ')
}
