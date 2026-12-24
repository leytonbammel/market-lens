import type {
  BacktestSuccessResponse,
  CheckParam,
  CompactMetrics,
  StressGroup,
  StressResponse,
  SweepCell,
  SweepResponse,
} from '../../api/backtestApi.ts'
import { formatBacktestNumber, formatBacktestPct } from './results.ts'

export type CheckStatus = 'held_up' | 'mixed' | 'did_not' | 'not_run'

export interface HoldUpCheckItem {
  id: 'split' | 'stress' | 'sweep' | 'walk_forward' | 'resampled' | 'timing' | 'rolling_year'
  label: string
  tab: 'stress' | 'sweep' | 'walk_forward' | 'luck' | 'falls'
  status: CheckStatus
  detail: string
}

export const CHECK_STATUS_LABELS: Record<CheckStatus, string> = {
  held_up: 'Held up',
  mixed: 'Mixed',
  did_not: 'Did not',
  not_run: 'Not run',
}

export type SweepMetricKey = 'sharpe' | 'ann_return' | 'max_drawdown'

export const SWEEP_METRICS: ReadonlyArray<{
  key: SweepMetricKey
  label: string
  format: (v: number | null | undefined) => string
}> = [
  { key: 'sharpe', label: 'Sharpe ratio', format: (v) => formatBacktestNumber(v, 2, false) },
  { key: 'ann_return', label: 'Yearly return', format: (v) => formatBacktestPct(v, 1, true) },
  { key: 'max_drawdown', label: 'Worst fall', format: (v) => formatBacktestPct(v, 1, false) },
]

export const MAX_SWEEP_COMBINATIONS = 144

/**
 * Documented thresholds for the "Does it hold up?" checklist.
 * These are descriptive checks only, never an overall score or advice.
 *
 * - Out-of-sample split: Held up if after-split yearly return > 0 and >= 50% of before-split
 *   (or ahead of Holding after split); Did not if after-split <= 0 and behind Holding; else Mixed.
 * - Changed assumptions (stress): Held up if 2x costs and 1-day delay stay positive and within
 *   40% of base yearly return (and no single asset removal turns return <= 0 when base > 0);
 *   Did not if base <= 0 or 2x costs / 1-day delay flips negative; else Mixed.
 * - Parameter sweep: Held up if overfit_share <= 0.35 (or >= 60% of valid cells beat Holding
 *   on Sharpe when overfit_share is null); Did not if overfit_share >= 0.55; else Mixed.
 * - Walk-forward: Held up if chained yearly return > 0 and Sharpe >= hold Sharpe - 0.1;
 *   Did not if chained yearly return <= 0 and behind Holding; else Mixed.
 * - Luck of the order (resampled): Held up if loss_share <= 0.25; Did not if loss_share >= 0.5;
 *   else Mixed.
 * - Timing vs random times: Held up if better_share <= 0.15; Did not if better_share >= 0.45;
 *   else Mixed.
 * - Rolling 1-year: Held up if ahead_share >= 0.55; Did not if ahead_share <= 0.35; else Mixed.
 */
export function evaluateHoldUpChecklist(input: {
  result: BacktestSuccessResponse
  stress: StressResponse | null
  sweep: SweepResponse | null
}): HoldUpCheckItem[] {
  const { result, stress, sweep } = input
  const items: HoldUpCheckItem[] = []

  // 1. Out-of-sample split
  const split = result.split
  if (!split || !split.strategy.before || !split.strategy.after) {
    items.push({
      id: 'split',
      label: 'Out-of-sample stretch',
      tab: 'falls',
      status: 'not_run',
      detail: 'Out-of-sample split is off or the date range is too short.',
    })
  } else {
    const beforeAnn = split.strategy.before.ann_return
    const afterAnn = split.strategy.after.ann_return
    const holdAfterAnn = split.hold.after?.ann_return ?? null
    if (beforeAnn === null || afterAnn === null) {
      items.push({
        id: 'split',
        label: 'Out-of-sample stretch',
        tab: 'falls',
        status: 'not_run',
        detail: 'Not enough observations to compare before and after the split date.',
      })
    } else {
      const beatHold = holdAfterAnn !== null && afterAnn >= holdAfterAnn
      const keptHalf = beforeAnn > 0 ? afterAnn >= beforeAnn * 0.5 : afterAnn >= beforeAnn
      let status: CheckStatus = 'mixed'
      if (afterAnn > 0 && (keptHalf || beatHold)) {
        status = 'held_up'
      } else if (afterAnn <= 0 && !beatHold) {
        status = 'did_not'
      }
      items.push({
        id: 'split',
        label: 'Out-of-sample stretch',
        tab: 'falls',
        status,
        detail: `After ${split.date}: ${formatBacktestPct(afterAnn, 1, true)}/yr vs ${formatBacktestPct(beforeAnn, 1, true)}/yr before.`,
      })
    }
  }

  // 2. Changed assumptions (stress)
  if (!stress || stress.reason !== null) {
    items.push({
      id: 'stress',
      label: 'Changed assumptions',
      tab: 'stress',
      status: 'not_run',
      detail: 'Run the assumptions test to check higher costs, delays, periods, and single-asset removal.',
    })
  } else {
    const baseAnn = stress.base.ann_return
    const costGroup = stress.groups.find((g) => g.id === 'costs')
    const delayGroup = stress.groups.find((g) => g.id === 'delay')
    const twoX = costGroup?.rows.find((r) => r.label.includes('2×') || r.label.includes('0.1%'))
    const delay1 = delayGroup?.rows.find((r) => r.label.startsWith('1 day'))
    const keyRows = [twoX, delay1].filter((r): r is NonNullable<typeof r> => Boolean(r))
    if (baseAnn === null || keyRows.length === 0) {
      items.push({
        id: 'stress',
        label: 'Changed assumptions',
        tab: 'stress',
        status: 'mixed',
        detail: 'Completed, but yearly return was not available for all stress rows.',
      })
    } else {
      const worstKey = Math.min(...keyRows.map((r) => r.ann_return ?? -Infinity))
      let status: CheckStatus = 'mixed'
      if (baseAnn > 0 && worstKey > 0 && worstKey >= baseAnn * 0.6) {
        status = 'held_up'
      } else if (baseAnn <= 0 || worstKey <= 0) {
        status = 'did_not'
      }
      items.push({
        id: 'stress',
        label: 'Changed assumptions',
        tab: 'stress',
        status,
        detail: `Base ${formatBacktestPct(baseAnn, 1, true)}/yr; with 2× costs or 1-day delay lowest was ${formatBacktestPct(worstKey, 1, true)}/yr.`,
      })
    }
  }

  // 3. Parameter stability (sweep)
  if (!sweep || sweep.reason !== null) {
    items.push({
      id: 'sweep',
      label: 'Parameter stability',
      tab: 'sweep',
      status: 'not_run',
      detail: 'Run a parameter sweep to test nearby values and overfitting risk.',
    })
  } else {
    const validCells = sweep.cells.filter((c) => c.error === null && c.sharpe !== null)
    const holdSharpe = sweep.hold.sharpe
    const beatCount =
      holdSharpe !== null
        ? validCells.filter((c) => (c.sharpe ?? -Infinity) > holdSharpe).length
        : 0
    const beatShare = validCells.length > 0 ? beatCount / validCells.length : 0

    let status: CheckStatus = 'mixed'
    let detail = ''
    if (sweep.overfit_share !== null) {
      if (sweep.overfit_share <= 0.35) status = 'held_up'
      else if (sweep.overfit_share >= 0.55) status = 'did_not'
      detail = `Overfit share ${formatBacktestPct(sweep.overfit_share, 0, false)} (50% is random chance).`
    } else {
      if (beatShare >= 0.6) status = 'held_up'
      else if (beatShare <= 0.25) status = 'did_not'
      detail = `${beatCount} of ${validCells.length} parameter combinations had a higher Sharpe than Holding.`
    }
    items.push({
      id: 'sweep',
      label: 'Parameter stability',
      tab: 'sweep',
      status,
      detail,
    })
  }

  // 4. Walk-forward
  if (!sweep || sweep.reason !== null) {
    items.push({
      id: 'walk_forward',
      label: 'Walk-forward test',
      tab: 'walk_forward',
      status: 'not_run',
      detail: 'Available once a parameter sweep has run.',
    })
  } else if (!sweep.walk_forward) {
    items.push({
      id: 'walk_forward',
      label: 'Walk-forward test',
      tab: 'walk_forward',
      status: 'not_run',
      detail: 'Needs a longer date range and at least 2 parameter combinations.',
    })
  } else {
    const wfAnn = sweep.walk_forward.metrics.ann_return
    const wfSharpe = sweep.walk_forward.metrics.sharpe
    const holdAnn = sweep.walk_forward.hold_metrics.ann_return
    const holdSharpe = sweep.walk_forward.hold_metrics.sharpe
    let status: CheckStatus = 'mixed'
    if (
      wfAnn !== null &&
      wfAnn > 0 &&
      (holdSharpe === null || (wfSharpe !== null && wfSharpe >= holdSharpe - 0.1))
    ) {
      status = 'held_up'
    } else if (wfAnn !== null && wfAnn <= 0 && (holdAnn === null || wfAnn < holdAnn)) {
      status = 'did_not'
    }
    items.push({
      id: 'walk_forward',
      label: 'Walk-forward test',
      tab: 'walk_forward',
      status,
      detail: `Chained out-of-sample return ${formatBacktestPct(wfAnn, 1, true)}/yr vs Holding ${formatBacktestPct(holdAnn, 1, true)}/yr.`,
    })
  }

  // 5. Luck of the order (resampled)
  if (!result.resampled || result.resampled.loss_share === null) {
    items.push({
      id: 'resampled',
      label: 'Luck of the order',
      tab: 'luck',
      status: 'not_run',
      detail: 'Resampling is unavailable when equity hits zero or history is too short.',
    })
  } else {
    const loss = result.resampled.loss_share
    const status: CheckStatus = loss <= 0.25 ? 'held_up' : loss >= 0.5 ? 'did_not' : 'mixed'
    items.push({
      id: 'resampled',
      label: 'Luck of the order',
      tab: 'luck',
      status,
      detail: `${formatBacktestPct(loss, 0, false)} of ${result.resampled.paths} shuffled paths ended in a loss.`,
    })
  }

  // 6. Timing vs random times
  const timing = result.timing ?? null
  if (!timing || timing.better_share === null) {
    items.push({
      id: 'timing',
      label: 'Timing vs random times',
      tab: 'luck',
      status: 'not_run',
      detail: 'Needs enough trading days, changing weights, and full asset history.',
    })
  } else {
    const better = timing.better_share
    const status: CheckStatus = better <= 0.15 ? 'held_up' : better >= 0.45 ? 'did_not' : 'mixed'
    items.push({
      id: 'timing',
      label: 'Timing vs random times',
      tab: 'luck',
      status,
      detail: `Randomly shifted timing beat the strategy in ${formatBacktestPct(better, 0, false)} of ${timing.tries} tries.`,
    })
  }

  // 7. Rolling 1-year
  const rolling = result.rolling_year ?? null
  if (!rolling || rolling.ahead_share === null) {
    items.push({
      id: 'rolling_year',
      label: 'Rolling 1-year stretches',
      tab: 'falls',
      status: 'not_run',
      detail: 'Needs more than about a year of test history.',
    })
  } else {
    const ahead = rolling.ahead_share
    const status: CheckStatus = ahead >= 0.55 ? 'held_up' : ahead <= 0.35 ? 'did_not' : 'mixed'
    items.push({
      id: 'rolling_year',
      label: 'Rolling 1-year stretches',
      tab: 'falls',
      status,
      detail: `Ahead of Holding in ${formatBacktestPct(ahead, 0, false)} of one-year stretches.`,
    })
  }

  return items
}

/** Neutral one-sentence summary for a stress group. */
export function summarizeStressGroup(group: StressGroup, base: CompactMetrics): string {
  const rows = group.rows.filter((r) => r.ann_return !== null)
  if (rows.length === 0) return 'Yearly return could not be computed for these scenarios.'

  const baseAnn = base.ann_return
  const baseText = formatBacktestPct(baseAnn, 1, false)

  if (group.id === 'costs') {
    const highest = rows[rows.length - 1]
    const nextText = formatBacktestPct(highest.ann_return, 1, false)
    if (baseAnn !== null && highest.ann_return !== null) {
      const verb = highest.ann_return < baseAnn ? 'fell' : highest.ann_return > baseAnn ? 'rose' : 'stayed'
      return `With ${highest.label.toLowerCase()} the yearly return ${verb} from ${baseText} to ${nextText}.`
    }
    return `With ${highest.label.toLowerCase()} the yearly return was ${nextText}.`
  }

  if (group.id === 'delay') {
    const oneDay = rows[0]
    const lastDay = rows[rows.length - 1]
    const target = lastDay ?? oneDay
    const nextText = formatBacktestPct(target.ann_return, 1, false)
    if (baseAnn !== null && target.ann_return !== null) {
      const verb = target.ann_return < baseAnn ? 'fell' : target.ann_return > baseAnn ? 'rose' : 'stayed'
      return `Entering ${target.label.toLowerCase()}, the yearly return ${verb} from ${baseText} to ${nextText}.`
    }
    return `Entering ${target.label.toLowerCase()}, the yearly return was ${nextText}.`
  }

  if (group.id === 'period') {
    const sorted = [...rows].sort((a, b) => (a.ann_return ?? 0) - (b.ann_return ?? 0))
    const worst = sorted[0]
    const best = sorted[sorted.length - 1]
    return `Across sub-periods, yearly return ranged from ${formatBacktestPct(worst.ann_return, 1, true)} (${worst.label}) to ${formatBacktestPct(best.ann_return, 1, true)} (${best.label}).`
  }

  if (group.id === 'assets') {
    const sorted = [...rows].sort((a, b) => (a.ann_return ?? 0) - (b.ann_return ?? 0))
    const worst = sorted[0]
    if (baseAnn !== null && worst.ann_return !== null && worst.ann_return < baseAnn) {
      return `${worst.label} it fell most (from ${baseText} to ${formatBacktestPct(worst.ann_return, 1, false)}).`
    }
    return `Removing any single asset left the lowest yearly return at ${formatBacktestPct(worst.ann_return, 1, true)} (${worst.label}).`
  }

  const worst = [...rows].sort((a, b) => (a.ann_return ?? 0) - (b.ann_return ?? 0))[0]
  return `Lowest yearly return in this group was ${formatBacktestPct(worst.ann_return, 1, true)} (${worst.label}).`
}

/** Generate ~8-12 clean suggested values for a parameter from its min/max/step. */
export function suggestSweepValues(param: CheckParam, targetCount = 10): number[] {
  const min = param.min ?? (param.default > 0 ? Math.max(param.whole ? 1 : 0.01, param.default * 0.5) : param.default - 1)
  const max = param.max ?? (param.default > 0 ? param.default * 2 : param.default + 1)
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    return [param.value]
  }
  const baseStep = param.step && param.step > 0 ? param.step : (max - min) / Math.max(1, targetCount - 1)
  const rawSteps = Math.round((max - min) / baseStep)

  let step = baseStep
  if (rawSteps > targetCount + 1) {
    const mult = Math.ceil(rawSteps / (targetCount - 1))
    step = baseStep * mult
  }
  if (param.whole) {
    step = Math.max(1, Math.round(step))
  }

  const values: number[] = []
  for (let v = min; v <= max + step * 1e-6 && values.length < 12; v += step) {
    const rounded = param.whole ? Math.round(v) : Number(v.toFixed(6))
    if (rounded >= min - 1e-9 && rounded <= max + 1e-9) {
      if (values.length === 0 || Math.abs(values[values.length - 1] - rounded) > 1e-9) {
        values.push(rounded)
      }
    }
  }

  // Ensure current value is included if within bounds and room allows
  const current = param.whole ? Math.round(param.value) : Number(param.value.toFixed(6))
  if (
    current >= min - 1e-9 &&
    current <= max + 1e-9 &&
    !values.some((v) => Math.abs(v - current) < 1e-9)
  ) {
    values.push(current)
    values.sort((a, b) => a - b)
  }

  return values.length > 0 ? values : [current]
}

export function parseSweepValuesInput(raw: string, whole: boolean): number[] {
  const parts = raw
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  const out: number[] = []
  const seen = new Set<number>()
  for (const p of parts) {
    const n = Number(p)
    if (!Number.isFinite(n)) continue
    const val = whole ? Math.round(n) : Number(n.toFixed(6))
    if (!seen.has(val)) {
      seen.add(val)
      out.push(val)
    }
    if (out.length >= 50) break
  }
  return out.sort((a, b) => a - b)
}

export function countSweepCombinations(lists: readonly (readonly number[])[]): number {
  if (lists.length === 0) return 0
  return lists.reduce((acc, list) => acc * list.length, 1)
}

export function findBestSweepCell(
  cells: readonly SweepCell[],
  metric: SweepMetricKey
): SweepCell | null {
  let best: SweepCell | null = null
  let bestVal = -Infinity
  for (const cell of cells) {
    if (cell.error !== null) continue
    const v = cell[metric]
    if (v === null || !Number.isFinite(v)) continue
    if (v > bestVal) {
      bestVal = v
      best = cell
    }
  }
  return best
}

export function isCellMatchingParams(
  cell: SweepCell,
  currentParams: Readonly<Record<string, number>>
): boolean {
  const keys = Object.keys(cell.params)
  if (keys.length === 0) return false
  return keys.every((k) => {
    const cur = currentParams[k]
    return cur !== undefined && Math.abs(cell.params[k] - cur) < 1e-6
  })
}

export function describeOverfitShare(share: number | null | undefined): string {
  if (share === null || share === undefined || !Number.isFinite(share)) {
    return 'Not enough combinations or history to estimate overfitting risk.'
  }
  if (share <= 0.25) {
    return 'Low: the top setting in one half usually stayed above the median in the other half.'
  }
  if (share <= 0.45) {
    return 'Moderate: some sign of persistence, though luck still plays a part.'
  }
  if (share < 0.6) {
    return 'Near random (50%): the best setting in one half was no better than a coin flip in the other.'
  }
  return 'High: the best setting in one half usually did worse than the median in the other half.'
}

export interface RangeBarGeometry {
  min: number
  max: number
  p5Pct: number
  p25Pct: number
  p50Pct: number
  p75Pct: number
  p95Pct: number
  actualPct: number | null
}

/** Map [p5, p25, p50, p75, p95] and actual onto 0..100% horizontal positions. */
export function computeRangeBarGeometry(input: {
  p5: number | null
  p25?: number | null
  p50: number | null
  p75?: number | null
  p95: number | null
  actual: number | null
}): RangeBarGeometry | null {
  const nums = [input.p5, input.p25, input.p50, input.p75, input.p95, input.actual].filter(
    (v): v is number => v !== null && v !== undefined && Number.isFinite(v)
  )
  if (nums.length < 2 || input.p5 === null || input.p50 === null || input.p95 === null) {
    return null
  }
  const lo = Math.min(...nums)
  const hi = Math.max(...nums)
  const span = hi - lo || 1
  const pad = span * 0.05
  const min = lo - pad
  const max = hi + pad
  const toPct = (v: number) => Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100))

  return {
    min,
    max,
    p5Pct: toPct(input.p5),
    p25Pct: toPct(input.p25 ?? input.p5),
    p50Pct: toPct(input.p50),
    p75Pct: toPct(input.p75 ?? input.p95),
    p95Pct: toPct(input.p95),
    actualPct: input.actual !== null && Number.isFinite(input.actual) ? toPct(input.actual) : null,
  }
}
