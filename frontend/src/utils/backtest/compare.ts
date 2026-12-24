export interface ComparableRunSeries {
  id: string
  name: string
  dates: readonly string[]
  equity: readonly number[]
}

export interface RebasedRunSeries {
  id: string
  name: string
  values: (number | null)[]
}

export interface RebasedComparison {
  commonStart: string | null
  dates: string[]
  series: RebasedRunSeries[]
}

/**
 * Rebase selected runs to 100 at their first common date.
 * If runs have no overlapping dates, returns commonStart = null.
 */
export function rebaseRunsToCommonDate(
  runs: readonly ComparableRunSeries[]
): RebasedComparison {
  if (runs.length === 0) {
    return { commonStart: null, dates: [], series: [] }
  }

  const maps = runs.map((run) => {
    const map = new Map<string, number>()
    for (let i = 0; i < run.dates.length; i += 1) {
      const val = run.equity[i]
      if (Number.isFinite(val)) {
        map.set(run.dates[i], val)
      }
    }
    return map
  })

  // Find the earliest date present in every run with a positive value
  let commonStart: string | null = null
  for (const date of runs[0].dates) {
    const okInAll = maps.every((m) => {
      const v = m.get(date)
      return v !== undefined && v > 0
    })
    if (okInAll) {
      commonStart = date
      break
    }
  }

  if (!commonStart) {
    return { commonStart: null, dates: [], series: [] }
  }

  // Union of all dates >= commonStart across selected runs, sorted ascending
  const dateSet = new Set<string>()
  for (const run of runs) {
    for (const d of run.dates) {
      if (d >= commonStart) dateSet.add(d)
    }
  }
  const dates = Array.from(dateSet).sort()

  const series: RebasedRunSeries[] = runs.map((run, idx) => {
    const map = maps[idx]
    const base = map.get(commonStart!) ?? 1
    const values = dates.map((d) => {
      const v = map.get(d)
      if (v === undefined || !Number.isFinite(v) || base <= 0) return null
      return Number(((v / base) * 100).toFixed(4))
    })
    return { id: run.id, name: run.name, values }
  })

  return { commonStart, dates, series }
}
