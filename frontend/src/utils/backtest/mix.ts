import type { ComparableRunSeries } from './compare.ts'

export interface MixFigures {
  id: string
  name: string
  annualReturn: number
  volatility: number
  worstFall: number
}

export interface RunMix {
  start: string
  end: string
  /** Each run, then the mix, all over the dates that every run has. */
  runs: MixFigures[]
  mix: MixFigures
  dates: string[]
  /** The mix, 100 at the start. */
  values: number[]
  pairs: { a: string; b: string; correlation: number | null }[]
}

export const MIX_ID = 'mix'
const MIN_DAYS = 60
const DAYS_PER_YEAR = 365.25

function correlation(a: readonly number[], b: readonly number[]): number | null {
  const meanA = a.reduce((s, v) => s + v, 0) / a.length
  const meanB = b.reduce((s, v) => s + v, 0) / b.length
  let ab = 0
  let aa = 0
  let bb = 0
  for (let i = 0; i < a.length; i += 1) {
    ab += (a[i] - meanA) * (b[i] - meanB)
    aa += (a[i] - meanA) ** 2
    bb += (b[i] - meanB) ** 2
  }
  return aa > 1e-18 && bb > 1e-18 ? ab / Math.sqrt(aa * bb) : null
}

function changes(values: readonly number[]): number[] {
  return values.slice(1).map((v, i) => v / values[i] - 1)
}

function figures(id: string, name: string, values: readonly number[], years: number): MixFigures {
  const moves = changes(values)
  const mean = moves.reduce((s, v) => s + v, 0) / moves.length
  const variance = moves.reduce((s, v) => s + (v - mean) ** 2, 0) / (moves.length - 1)
  let peak = values[0]
  let worstFall = 0
  for (const v of values) {
    peak = Math.max(peak, v)
    worstFall = Math.min(worstFall, v / peak - 1)
  }
  return {
    id,
    name,
    annualReturn: (values[values.length - 1] / values[0]) ** (1 / years) - 1,
    volatility: Math.sqrt(variance * (moves.length / years)),
    worstFall,
  }
}

/**
 * Equal parts of every run, set back to equal on the first shared day of each month.
 * Moving money between the runs is free here. Null when the runs share too few days, or when one
 * of them lost everything.
 */
export function mixRuns(runs: readonly ComparableRunSeries[]): RunMix | null {
  if (runs.length < 2) return null
  const maps = runs.map((run) => new Map(run.dates.map((d, i) => [d, run.equity[i]])))
  const dates = runs[0].dates.filter((d) => maps.every((m) => Number.isFinite(m.get(d))))
  if (dates.length < MIN_DAYS) return null
  const lines = maps.map((m) => dates.map((d) => m.get(d) as number))
  if (lines.some((line) => line.some((v) => v <= 0))) return null
  const start = dates[0]
  const end = dates[dates.length - 1]
  const years = (Date.parse(end) - Date.parse(start)) / 86_400_000 / DAYS_PER_YEAR

  const values = [100]
  let base = 100
  let from = 0
  for (let i = 1; i < dates.length; i += 1) {
    const growth = lines.reduce((s, line) => s + line[i] / line[from], 0) / lines.length
    values.push(base * growth)
    if (dates[i].slice(0, 7) !== dates[i - 1].slice(0, 7)) {
      base = values[i]
      from = i
    }
  }

  const moves = lines.map(changes)
  const pairs: RunMix['pairs'] = []
  for (let a = 0; a < runs.length; a += 1) {
    for (let b = a + 1; b < runs.length; b += 1) {
      pairs.push({ a: runs[a].name, b: runs[b].name, correlation: correlation(moves[a], moves[b]) })
    }
  }
  return {
    start,
    end,
    runs: runs.map((run, k) => figures(run.id, run.name, lines[k], years)),
    mix: figures(MIX_ID, 'Equal mix', values, years),
    dates,
    values,
    pairs,
  }
}

/** One sentence on what mixing did to the worst fall. States the past, promises nothing. */
export function describeMix(mix: RunMix): string {
  const falls = mix.runs.map((r) => r.worstFall)
  const mildest = Math.max(...falls)
  const deepest = Math.min(...falls)
  const pct = (v: number) => `${Math.abs(v * 100).toFixed(1)}%`
  const own = pct(mix.mix.worstFall)
  if (mix.mix.worstFall > mildest + 0.0005) {
    return `The mix fell ${own} at worst, less than any of these runs alone (the mildest was ${pct(mildest)}).`
  }
  return `The mix fell ${own} at worst; the runs alone fell between ${pct(mildest)} and ${pct(deepest)}.`
}
