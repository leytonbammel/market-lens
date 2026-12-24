import type {
  BacktestSuccessResponse,
  CheckParam,
  CompactMetrics,
  MarketConditionId,
  MarketConditionRow,
  StressGroup,
  StressResponse,
  SweepCell,
  SweepResponse,
} from '../../api/backtestApi.ts'
import { formatBacktestNumber, formatBacktestPct, HOLDING_LABEL } from './results.ts'

export type CheckStatus = 'held_up' | 'mixed' | 'did_not' | 'not_run'

export interface HoldUpCheckItem {
  id: 'split' | 'stress' | 'sweep' | 'walk_forward' | 'resampled' | 'timing' | 'rolling_year'
  label: string
  tab: 'stress' | 'sweep' | 'walk_forward' | 'luck' | 'falls'
  status: CheckStatus
  detail: string
  rule: string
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
 * Effective yearly return for a stress row: treats any full wipe-out (`total_return <= -1`)
 * as -1 (-100%/yr) even when the API left `ann_return` null.
 */
export function effectiveStressAnnReturn(row: CompactMetrics): number | null {
  if (row.total_return !== null && Number.isFinite(row.total_return) && row.total_return <= -1) {
    return -1
  }
  if (row.ann_return !== null && Number.isFinite(row.ann_return)) {
    return row.ann_return
  }
  return null
}

/**
 * Documented thresholds for the "Does it hold up?" checklist.
 * Descriptive checks only — never an overall score or advice.
 *
 * - Out-of-sample stretch: Held up if later yearly return > 0 and >= 2/3 of earlier yearly return
 *   (when earlier > 0); Mixed if later yearly return > 0 otherwise; Did not if later <= 0.
 * - Changed assumptions: Includes costs (excluding "No costs"), delay, schedule, period, and
 *   assets rows. Did not if base <= 0 or any scenario return turns <= 0 while base > 0;
 *   Mixed if any scenario falls below half of base; Held up if all stay >= half of base.
 * - Parameter stability: Held up if overfit_share <= 35% (or >= 60% of cells beat Holding on
 *   Sharpe when overfit_share is null); Did not if overfit_share >= 55%; else Mixed.
 * - Walk-forward: Held up if chained yearly return > 0 and Sharpe >= Holding Sharpe - 0.1;
 *   Did not if chained yearly return <= 0 and behind Holding; else Mixed.
 * - Range of outcomes (resampled): Held up if the 5% outcome is a gain (> 0); Mixed if
 *   loss_share < 25%; Did not if loss_share >= 25%.
 * - Timing vs random times: Held up if better_share <= 10%; Mixed up to 50%; Did not > 50%.
 * - Rolling 1-year: Held up if ahead_share >= 60%; Mixed 40–60%; Did not < 40%.
 */
export function evaluateHoldUpChecklist(input: {
  result: BacktestSuccessResponse
  stress: StressResponse | null
  sweep: SweepResponse | null
}): HoldUpCheckItem[] {
  const { result, stress, sweep } = input
  const items: HoldUpCheckItem[] = []
  const holdMetrics = result.comparisons.find((c) => c.id === 'hold')?.metrics ?? null

  // 1. Out-of-sample stretch
  const splitRule =
    'Held up: later yearly return > 0 and at least 2/3 of earlier. Mixed: later > 0 otherwise. Did not: later <= 0.'
  const split = result.split
  if (!split || !split.strategy.before || !split.strategy.after) {
    items.push({
      id: 'split',
      label: 'Out-of-sample stretch',
      tab: 'falls',
      status: 'not_run',
      detail: 'Out-of-sample split is off or the date range is too short.',
      rule: splitRule,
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
        rule: splitRule,
      })
    } else {
      let status: CheckStatus = 'did_not'
      if (afterAnn > 0) {
        status = beforeAnn > 0 && afterAnn >= beforeAnn * (2 / 3) ? 'held_up' : 'mixed'
      }
      const holdPart =
        holdAfterAnn !== null
          ? ` (${HOLDING_LABEL}: ${formatBacktestPct(holdAfterAnn, 1, true)}/yr)`
          : ''
      items.push({
        id: 'split',
        label: 'Out-of-sample stretch',
        tab: 'falls',
        status,
        detail: `After ${split.date}: ${formatBacktestPct(afterAnn, 1, true)}/yr vs ${formatBacktestPct(beforeAnn, 1, true)}/yr before${holdPart}.`,
        rule: splitRule,
      })
    }
  }

  // 2. Changed assumptions (stress: costs, delay, schedule, period, assets)
  const stressRule =
    'Includes costs, delay, rebalancing day, sub-periods, and single-asset removal. Held up: all stay >= half the base yearly return. Mixed: any below half. Did not: base <= 0 or any turns negative.'
  if (!stress || stress.reason !== null) {
    items.push({
      id: 'stress',
      label: 'Changed assumptions',
      tab: 'stress',
      status: 'not_run',
      detail: 'Run to check costs, delays, rebalancing day, sub-periods, and leaving one asset out.',
      rule: stressRule,
    })
  } else {
    const baseAnn = effectiveStressAnnReturn(stress.base)
    const stressRows = stress.groups.flatMap((g) =>
      g.rows
        .filter((r) => !(g.id === 'costs' && r.label === 'No costs'))
        .map((r) => ({ groupId: g.id, ...r }))
    )
    const judged = stressRows
      .map((row) => ({ row, ann: effectiveStressAnnReturn(row) }))
      .filter((entry): entry is { row: (typeof stressRows)[number]; ann: number } => entry.ann !== null)
    const unjudgedCount = stressRows.length - judged.length
    const unjudgedNote =
      unjudgedCount > 0
        ? ` (${unjudgedCount} ${unjudgedCount === 1 ? 'row' : 'rows'} could not be judged)`
        : ''
    if (baseAnn === null || judged.length === 0) {
      items.push({
        id: 'stress',
        label: 'Changed assumptions',
        tab: 'stress',
        status: 'mixed',
        detail:
          unjudgedCount > 0
            ? `Completed, but ${unjudgedCount} of ${stressRows.length} ${stressRows.length === 1 ? 'row' : 'rows'} could not be judged.`
            : 'Completed, but yearly return was not available for all stress rows.',
        rule: stressRule,
      })
    } else {
      const worstEntry = judged.reduce((w, entry) => (entry.ann < w.ann ? entry : w))
      const worstAnn = worstEntry.ann
      let status: CheckStatus = 'held_up'
      if (baseAnn <= 0 || worstAnn <= 0) {
        status = 'did_not'
      } else if (worstAnn < baseAnn * 0.5) {
        status = 'mixed'
      }
      const holdPart =
        holdMetrics?.ann_return !== null && holdMetrics?.ann_return !== undefined
          ? ` (${HOLDING_LABEL}: ${formatBacktestPct(holdMetrics.ann_return, 1, true)}/yr)`
          : ''
      items.push({
        id: 'stress',
        label: 'Changed assumptions',
        tab: 'stress',
        status,
        detail: `Base ${formatBacktestPct(baseAnn, 1, true)}/yr; lowest was ${formatBacktestPct(worstAnn, 1, true)}/yr (${worstEntry.row.label})${holdPart}${unjudgedNote}.`,
        rule: stressRule,
      })
    }
  }

  // 3. Parameter stability (sweep)
  const sweepRule =
    'Held up: overfit share <= 35% (or >= 60% of combinations beat Holding on Sharpe). Mixed: 35–55%. Did not: >= 55%.'
  if (!sweep || sweep.reason !== null) {
    items.push({
      id: 'sweep',
      label: 'Parameter stability',
      tab: 'sweep',
      status: 'not_run',
      detail: 'Run a parameter sweep to test nearby values and overfitting risk.',
      rule: sweepRule,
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
    const vsHold =
      holdSharpe !== null ? ` (${beatCount}/${validCells.length} beat ${HOLDING_LABEL} Sharpe)` : ''
    let detail = ''
    if (sweep.overfit_share !== null) {
      if (sweep.overfit_share <= 0.35) status = 'held_up'
      else if (sweep.overfit_share >= 0.55) status = 'did_not'
      detail = `Overfit share ${formatBacktestPct(sweep.overfit_share, 0, false)}${vsHold}.`
    } else {
      if (beatShare >= 0.6) status = 'held_up'
      else if (beatShare <= 0.25) status = 'did_not'
      detail = `${beatCount} of ${validCells.length} combinations beat ${HOLDING_LABEL} on Sharpe.`
    }
    items.push({
      id: 'sweep',
      label: 'Parameter stability',
      tab: 'sweep',
      status,
      detail,
      rule: sweepRule,
    })
  }

  // 4. Walk-forward
  const wfRule =
    'Held up: chained yearly return > 0 and Sharpe within 0.1 of Holding or higher. Did not: chained <= 0 and behind Holding. Else Mixed.'
  if (!sweep || sweep.reason !== null) {
    items.push({
      id: 'walk_forward',
      label: 'Walk-forward test',
      tab: 'walk_forward',
      status: 'not_run',
      detail: 'Available once a parameter sweep has run.',
      rule: wfRule,
    })
  } else if (!sweep.walk_forward) {
    items.push({
      id: 'walk_forward',
      label: 'Walk-forward test',
      tab: 'walk_forward',
      status: 'not_run',
      detail: 'Needs a longer date range and at least 2 parameter combinations.',
      rule: wfRule,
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
      detail: `Chained ${formatBacktestPct(wfAnn, 1, true)}/yr vs ${HOLDING_LABEL} ${formatBacktestPct(holdAnn, 1, true)}/yr.`,
      rule: wfRule,
    })
  }

  // 5. Range of outcomes (resampled)
  const rangeRule =
    'Held up: 5th-percentile outcome is a gain (> 0%). Mixed: loss share under 25%. Did not: loss share 25% or more.'
  if (!result.resampled || result.resampled.loss_share === null) {
    items.push({
      id: 'resampled',
      label: 'Range of outcomes',
      tab: 'luck',
      status: 'not_run',
      detail: 'Unavailable when equity hits zero or history is too short.',
      rule: rangeRule,
    })
  } else {
    const p5 = result.resampled.total_return['5']
    const loss = result.resampled.loss_share
    let status: CheckStatus = 'did_not'
    if (p5 !== null && p5 > 0) {
      status = 'held_up'
    } else if (loss < 0.25) {
      status = 'mixed'
    }
    const holdPart =
      holdMetrics?.total_return !== null && holdMetrics?.total_return !== undefined
        ? ` (actual ${formatBacktestPct(result.metrics.total_return, 1, true)} vs ${HOLDING_LABEL} ${formatBacktestPct(holdMetrics.total_return, 1, true)})`
        : ''
    items.push({
      id: 'resampled',
      label: 'Range of outcomes',
      tab: 'luck',
      status,
      detail: `5% outcome ${formatBacktestPct(p5, 1, true)}, ${formatBacktestPct(loss, 0, false)} of histories lost money${holdPart}.`,
      rule: rangeRule,
    })
  }

  // 6. Timing vs random times
  const timingRule =
    'Held up: random shifts beat actual <= 10% of tries. Mixed: 10–50%. Did not: > 50%.'
  const timing = result.timing ?? null
  if (!timing || timing.better_share === null) {
    items.push({
      id: 'timing',
      label: 'Timing vs random times',
      tab: 'luck',
      status: 'not_run',
      detail: 'Needs enough trading days, changing weights, and full asset history.',
      rule: timingRule,
    })
  } else {
    const better = timing.better_share
    const status: CheckStatus = better <= 0.1 ? 'held_up' : better <= 0.5 ? 'mixed' : 'did_not'
    items.push({
      id: 'timing',
      label: 'Timing vs random times',
      tab: 'luck',
      status,
      detail: `Randomly shifted timing beat actual in ${formatBacktestPct(better, 0, false)} of ${timing.tries} tries.`,
      rule: timingRule,
    })
  }

  // 7. Rolling 1-year stretches
  const rollingRule =
    'Held up: ahead of Holding >= 60% of 1-year stretches. Mixed: 40–60%. Did not: under 40%.'
  const rolling = result.rolling_year ?? null
  if (!rolling || rolling.ahead_share === null) {
    items.push({
      id: 'rolling_year',
      label: 'Rolling 1-year stretches',
      tab: 'falls',
      status: 'not_run',
      detail: 'Needs more than about a year of test history.',
      rule: rollingRule,
    })
  } else if (
    // A strategy that is Holding cannot get ahead of it: within 0.1 points in every stretch.
    rolling.strategy.length > 0 &&
    rolling.strategy.every((own, i) => {
      const other = rolling.hold[i]
      return own !== null && other !== null && other !== undefined && Math.abs(own - other) < 0.001
    })
  ) {
    items.push({
      id: 'rolling_year',
      label: 'Rolling 1-year stretches',
      tab: 'falls',
      status: 'mixed',
      detail: `About the same as ${HOLDING_LABEL} in one-year stretches (median ${formatBacktestPct(rolling.summary.strategy.median, 1, true)} for both).`,
      rule: `${rollingRule} Mixed too when both are about the same.`,
    })
  } else {
    const ahead = rolling.ahead_share
    const status: CheckStatus = ahead >= 0.6 ? 'held_up' : ahead >= 0.4 ? 'mixed' : 'did_not'
    items.push({
      id: 'rolling_year',
      label: 'Rolling 1-year stretches',
      tab: 'falls',
      status,
      detail: `Ahead of ${HOLDING_LABEL} in ${formatBacktestPct(ahead, 0, false)} of one-year stretches (median ${formatBacktestPct(rolling.summary.strategy.median, 1, true)} vs ${formatBacktestPct(rolling.summary.hold.median, 1, true)}).`,
      rule: rollingRule,
    })
  }

  return items
}

/** Neutral one-sentence summary for a stress group. */
export function summarizeStressGroup(group: StressGroup, base: CompactMetrics): string {
  const rows = group.rows
    .map((r) => ({ ...r, ann_return: effectiveStressAnnReturn(r) }))
    .filter((r) => r.ann_return !== null)
  if (rows.length === 0) return 'Yearly return could not be computed for these scenarios.'

  const baseAnn = effectiveStressAnnReturn(base)
  const baseText = formatBacktestPct(baseAnn, 1, false)

  if (group.id === 'costs') {
    const highest = rows[rows.length - 1]
    const nextText = formatBacktestPct(highest.ann_return, 1, false)
    if (baseAnn !== null && highest.ann_return !== null) {
      const change =
        baseText === nextText
          ? `stayed at ${nextText}`
          : `${highest.ann_return < baseAnn ? 'fell' : 'rose'} from ${baseText} to ${nextText}`
      return `With ${highest.label.toLowerCase()} the yearly return ${change}.`
    }
    return `With ${highest.label.toLowerCase()} the yearly return was ${nextText}.`
  }

  if (group.id === 'delay') {
    const target = rows[rows.length - 1] ?? rows[0]
    const nextText = formatBacktestPct(target.ann_return, 1, false)
    if (baseAnn !== null && target.ann_return !== null) {
      const change =
        baseText === nextText
          ? `stayed at ${nextText}`
          : `${target.ann_return < baseAnn ? 'fell' : 'rose'} from ${baseText} to ${nextText}`
      return `Entering ${target.label.toLowerCase()}, the yearly return ${change}.`
    }
    return `Entering ${target.label.toLowerCase()}, the yearly return was ${nextText}.`
  }

  if (group.id === 'schedule') {
    const sorted = [...rows].sort((a, b) => (a.ann_return ?? 0) - (b.ann_return ?? 0))
    const worst = sorted[0]
    const best = sorted[sorted.length - 1]
    return `How much depends on the day of the period it rebalances: yearly return ranged from ${formatBacktestPct(worst.ann_return, 1, true)} to ${formatBacktestPct(best.ann_return, 1, true)}.`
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
    if (baseAnn !== null && worst.ann_return !== null && worst.ann_return < baseAnn && formatBacktestPct(worst.ann_return, 1, false) !== baseText) {
      return `${worst.label} it fell most (from ${baseText} to ${formatBacktestPct(worst.ann_return, 1, false)}).`
    }
    return `Removing any single asset left the lowest yearly return at ${formatBacktestPct(worst.ann_return, 1, true)} (${worst.label}).`
  }

  const worst = [...rows].sort((a, b) => (a.ann_return ?? 0) - (b.ann_return ?? 0))[0]
  return `Lowest yearly return in this group was ${formatBacktestPct(worst.ann_return, 1, true)} (${worst.label}).`
}

const ASSET_COUNT_PARAM_RE = /\b(top|bottom|assets|positions|keep|picks|per side)\b/i

/**
 * Generate round, common-use suggested values for a parameter:
 * - Asset-count parameters: 1 .. number of selected assets (clamped to [min, max]).
 * - Other numeric parameters: ~0.4x to 2x of the current value inside [min, max], on clean
 *   multiples of `step` (e.g. 126 step 21 -> 42..252; 200 step 10 -> 80, 120, 160, 200, 240, 280...).
 */
/** The values a sweep starts from: the first two parameters around where they are now. */
export function defaultSweepGrid(
  params: readonly CheckParam[],
  selectedAssetCount?: number
): Record<string, number[]> | null {
  const [a, b] = params
  if (!a) return null
  const grid = { [a.name]: suggestSweepValues(a, b ? 8 : 9, selectedAssetCount) }
  if (b) grid[b.name] = suggestSweepValues(b, 8, selectedAssetCount)
  return Object.values(grid).every((values) => values.length > 0) ? grid : null
}

export function suggestSweepValues(
  param: CheckParam,
  targetCount = 9,
  selectedAssetCount?: number
): number[] {
  const current = param.whole ? Math.round(param.value) : Number(param.value.toFixed(6))

  if (
    param.whole &&
    ASSET_COUNT_PARAM_RE.test(param.name) &&
    selectedAssetCount !== undefined &&
    selectedAssetCount >= 1
  ) {
    const lo = Math.max(1, Math.round(param.min ?? 1))
    const hi = Math.min(Math.round(param.max ?? selectedAssetCount), selectedAssetCount)
    if (hi >= lo) {
      const vals: number[] = []
      for (let v = lo; v <= hi && vals.length < 12; v += 1) {
        vals.push(v)
      }
      return vals.length > 0 ? vals : [current]
    }
  }

  const hardMin = param.min ?? (current > 0 ? Math.max(param.whole ? 1 : 0.01, current * 0.4) : current - 1)
  const hardMax = param.max ?? (current > 0 ? current * 2 : current + 1)
  if (!Number.isFinite(hardMin) || !Number.isFinite(hardMax) || hardMax <= hardMin) {
    return [current]
  }

  // Span ~0.4x to 2x around current value (when positive), clamped to [hardMin, hardMax]
  const rawLo = current > 0 ? Math.max(hardMin, current * 0.35) : hardMin
  const rawHi = current > 0 ? Math.min(hardMax, current * 2.0) : hardMax
  const lo = rawLo < rawHi ? rawLo : hardMin
  const hi = rawLo < rawHi ? rawHi : hardMax

  // Day counts are usually whole trading months (21 days).
  const months = param.whole && current >= 63 && current % 21 === 0
  const baseStep = months
    ? 21
    : param.step && param.step > 0 ? param.step : (hi - lo) / Math.max(1, targetCount - 1)

  // Pick a clean multiplier of baseStep so we get ~7-10 values
  const rawSteps = Math.max(1, Math.round((hi - lo) / baseStep))
  const niceMults = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 50]
  let mult = 1
  for (const m of niceMults) {
    if (rawSteps / m <= targetCount) {
      mult = m
      break
    }
    mult = m
  }
  const step = param.whole ? Math.max(1, Math.round(baseStep * mult)) : baseStep * mult

  // Anchor grid to current value (or clean multiples of step) so current value sits cleanly on the grid
  const anchor = current > 0 && Math.abs(current / step - Math.round(current / step)) < 0.01 ? 0 : current
  const startIdx = Math.ceil((lo - anchor) / step - 1e-9)
  const endIdx = Math.floor((hi - anchor) / step + 1e-9)

  const values: number[] = []
  for (let i = startIdx; i <= endIdx && values.length < 12; i += 1) {
    const v = anchor + i * step
    const rounded = param.whole ? Math.round(v) : Number(v.toFixed(6))
    if (rounded >= hardMin - 1e-9 && rounded <= hardMax + 1e-9) {
      if (values.length === 0 || Math.abs(values[values.length - 1] - rounded) > 1e-9) {
        values.push(rounded)
      }
    }
  }

  if (
    current >= hardMin - 1e-9 &&
    current <= hardMax + 1e-9 &&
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

/** Whether "Use these values" from a sweep may be applied to the current draft script. */
export function canApplySweepParams(
  sweptScript: string | null | undefined,
  draftScript: string
): { allowed: boolean; reason: string | null } {
  if (sweptScript === null || sweptScript === undefined) {
    return { allowed: true, reason: null }
  }
  if (sweptScript !== draftScript) {
    return {
      allowed: false,
      reason: 'Draft script changed since this sweep ran — run the strategy and sweep again first.',
    }
  }
  return { allowed: true, reason: null }
}

/** Fewer than two years of trading days (~252/yr) is flagged as a short sample. */
export const SHORT_CONDITION_SAMPLE_DAYS = 504

export const CONDITIONS_METHOD_LINE =
  'Each day is sorted by what was known at the close before it: Holding above or below its 200-day average; its last 21 days calmer or wilder than usual until then.'

const CONDITION_LABELS: Record<MarketConditionId, string> = {
  rising: 'Rising market',
  falling: 'Falling market',
  calm: 'Calm market',
  turbulent: 'Turbulent market',
}

export interface ConditionDisplayRow extends MarketConditionRow {
  label: string
  isShortSample: boolean
}

export interface ConditionPairSummary {
  id: 'trend' | 'volatility'
  title: string
  rows: [ConditionDisplayRow, ConditionDisplayRow]
  sentence: string
}

function describeConditionPair(
  a: ConditionDisplayRow,
  b: ConditionDisplayRow
): string {
  const aName = a.label.toLowerCase()
  const bName = b.label.toLowerCase()
  const hasA = a.strategy !== null && Number.isFinite(a.strategy)
  const hasB = b.strategy !== null && Number.isFinite(b.strategy)

  if (!hasA && !hasB) {
    return `Neither ${aName} nor ${bName} days reached the 60-day minimum to report a yearly return.`
  }
  if (hasA && !hasB) {
    return `In ${aName} days (${a.days} days) it returned ${formatBacktestPct(a.strategy, 1, true)}/yr (${HOLDING_LABEL} ${formatBacktestPct(a.hold, 1, true)}/yr); ${bName} days had fewer than 60 days.`
  }
  if (!hasA && hasB) {
    return `In ${bName} days (${b.days} days) it returned ${formatBacktestPct(b.strategy, 1, true)}/yr (${HOLDING_LABEL} ${formatBacktestPct(b.hold, 1, true)}/yr); ${aName} days had fewer than 60 days.`
  }
  return `In ${aName} days it returned ${formatBacktestPct(a.strategy, 1, true)}/yr (${HOLDING_LABEL} ${formatBacktestPct(a.hold, 1, true)}/yr), versus ${formatBacktestPct(b.strategy, 1, true)}/yr (${HOLDING_LABEL} ${formatBacktestPct(b.hold, 1, true)}/yr) in ${bName} days.`
}

/** Group the 4 market-condition rows into two pairs with plain descriptive sentences. */
export function buildConditionsSummary(
  conditions: readonly MarketConditionRow[] | null | undefined
): ConditionPairSummary[] | null {
  if (!conditions || conditions.length === 0) return null
  const byId = new Map<MarketConditionId, MarketConditionRow>()
  for (const row of conditions) {
    byId.set(row.id, row)
  }

  const toDisplay = (id: MarketConditionId): ConditionDisplayRow | null => {
    const row = byId.get(id)
    if (!row) return null
    return {
      ...row,
      label: CONDITION_LABELS[id],
      isShortSample: row.days < SHORT_CONDITION_SAMPLE_DAYS,
    }
  }

  const pairs: ConditionPairSummary[] = []
  const rising = toDisplay('rising')
  const falling = toDisplay('falling')
  if (rising && falling) {
    pairs.push({
      id: 'trend',
      title: 'Rising vs falling',
      rows: [rising, falling],
      sentence: describeConditionPair(rising, falling),
    })
  }

  const calm = toDisplay('calm')
  const turbulent = toDisplay('turbulent')
  if (calm && turbulent) {
    pairs.push({
      id: 'volatility',
      title: 'Calm vs turbulent',
      rows: [calm, turbulent],
      sentence: describeConditionPair(calm, turbulent),
    })
  }

  return pairs.length > 0 ? pairs : null
}
