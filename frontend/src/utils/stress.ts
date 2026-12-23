import type {
  StressCorrelationsResponse,
  StressExclusionReason,
  StressReason,
} from '../api/marketApi.ts'
import { isJobUnsatisfied, type TickerIngestionStatus } from './ingestion.ts'
import { formatSmall } from './numbers.ts'
import { isCsvTicker } from './presets.ts'

export const HEATMAP_REGIMES = ['all', 'stress', 'calm', 'stress_diff'] as const
export type HeatmapRegime = (typeof HEATMAP_REGIMES)[number]

export const DEFAULT_REGIME: HeatmapRegime = 'all'
export const DEFAULT_STRESS_BENCHMARK = 'SPY'

export function isHeatmapRegime(value: unknown): value is HeatmapRegime {
  return (HEATMAP_REGIMES as readonly unknown[]).includes(value)
}

export const COMMON_STRESS_BENCHMARKS: readonly string[] = [
  'SPY',
  '^VIX',
  'FRED:BAMLH0A0HYM2',
  'FRED:DGS10',
] as const

export interface BenchmarkOptionGroups {
  selected: string[]
  common: string[]
}

export function getStressBenchmarkOptions(
  selectedTickers: readonly string[],
  currentBenchmark: string,
  commonBenchmarks: readonly string[] = COMMON_STRESS_BENCHMARKS
): BenchmarkOptionGroups {
  const selected = [...selectedTickers]
  const seen = new Set(selected)
  const common: string[] = []
  for (const ticker of commonBenchmarks) {
    if (!seen.has(ticker)) {
      seen.add(ticker)
      common.push(ticker)
    }
  }
  if (currentBenchmark && !seen.has(currentBenchmark)) {
    common.unshift(currentBenchmark)
  }
  return { selected, common }
}

/** The benchmark, when a split needs it and neither the basket nor an import provides it. */
export function getStressBenchmarkToLoad(
  regime: HeatmapRegime,
  selectedTickers: readonly string[],
  benchmark: string
): string | null {
  if (regime === 'all' || selectedTickers.length < 2) return null
  return selectedTickers.includes(benchmark) || isCsvTicker(benchmark) ? null : benchmark
}

/** Tickers an empty split is still waiting for; none when waiting will not help. */
export function getStressPending(
  data: StressCorrelationsResponse,
  awaiting: readonly string[]
): string[] {
  if (data.reason === 'benchmark_no_data' || data.reason === 'too_few_stress_days') {
    return awaiting.filter((ticker) => ticker === data.benchmark)
  }
  if (data.reason || data.tickers.length >= 2) return []
  const noData = data.excluded.filter((item) => item.reason === 'no_data').map((item) => item.ticker)
  return awaiting.filter((ticker) => noData.includes(ticker))
}

export function getStressBenchmarkProblem(
  benchmark: string,
  status: TickerIngestionStatus | undefined
): string | null {
  if (!status || !isJobUnsatisfied(status.state)) return null
  const reason =
    status.detail?.trim() ||
    (status.state === 'no_data' ? 'The provider has no data for this range.' : 'Unknown error.')
  return `${benchmark} failed to load: ${reason}`
}

export function computeStressDiffMatrix(
  tickers: readonly string[],
  stress: Record<string, Record<string, number | null>> | null,
  calm: Record<string, Record<string, number | null>> | null
): Record<string, Record<string, number | null>> {
  const diff: Record<string, Record<string, number | null>> = {}
  if (!stress || !calm) return diff

  for (const row of tickers) {
    diff[row] = {}
    for (const col of tickers) {
      const s = stress[row]?.[col]
      const c = calm[row]?.[col]
      if (
        typeof s === 'number' &&
        Number.isFinite(s) &&
        typeof c === 'number' &&
        Number.isFinite(c)
      ) {
        diff[row][col] = Math.round((s - c) * 10000) / 10000
      } else {
        diff[row][col] = null
      }
    }
  }
  return diff
}

export function getStressActiveValues(
  data: StressCorrelationsResponse | null | undefined,
  regime: Exclude<HeatmapRegime, 'all'>
): Record<string, Record<string, number | null>> {
  if (!data || !data.stress || !data.calm) return {}
  if (regime === 'stress') return data.stress
  if (regime === 'calm') return data.calm
  return computeStressDiffMatrix(data.tickers, data.stress, data.calm)
}

export function getStressOrderedTickers(
  data: StressCorrelationsResponse | null | undefined,
  matrixOrder: readonly string[] | null | undefined,
  clustered: boolean
): string[] {
  if (!data || !data.stress || !data.calm) return []
  const available = data.tickers.filter((t) => Boolean(data.stress?.[t]))
  if (!clustered || !matrixOrder || matrixOrder.length === 0) {
    return available
  }
  const availableSet = new Set(available)
  const ordered = matrixOrder.filter((t) => availableSet.has(t))
  for (const ticker of available) {
    if (!ordered.includes(ticker)) ordered.push(ticker)
  }
  return ordered
}

export function formatStressDirectionLabel(direction: 'rise' | 'fall'): string {
  return direction === 'rise'
    ? 'largest daily rises (top decile)'
    : 'largest daily falls (worst decile)'
}

export function formatStressThreshold(
  threshold: number | null | undefined,
  direction: 'rise' | 'fall',
  benchmarkKind: 'price' | 'rate'
): string | null {
  if (threshold === null || threshold === undefined || !Number.isFinite(threshold)) {
    return null
  }
  const op = direction === 'rise' ? '≥' : '≤'
  const sign = threshold > 0 ? '+' : ''
  if (benchmarkKind === 'rate') {
    const abs = Math.abs(threshold)
    const formatted = abs > 0 && abs < 0.001 ? threshold.toPrecision(3) : formatSmall(threshold, 3)
    return `${op} ${sign}${formatted} level change`
  }
  const pct = threshold * 100
  const pctSign = pct > 0 ? '+' : ''
  return `${op} ${pctSign}${pct.toFixed(2)}% log return`
}

export function formatStressDefinition(data: StressCorrelationsResponse): string {
  const dirLabel = formatStressDirectionLabel(data.stress_direction)
  const thresholdLabel = formatStressThreshold(
    data.threshold,
    data.stress_direction,
    data.benchmark_kind
  )
  const counts = `${data.n_stress} stress / ${data.n_calm} calm benchmark days`
  const threshold = thresholdLabel ? ` (${thresholdLabel})` : ''
  const covered =
    data.benchmark_first && data.benchmark_last
      ? ` · data ${data.benchmark_first} to ${data.benchmark_last}`
      : ''
  return `${data.benchmark} ${dirLabel}${threshold} · ${counts}${covered}`
}

export function formatStressExclusionReason(reason: StressExclusionReason): string {
  switch (reason) {
    case 'low_frequency':
      return 'lower than daily frequency'
    case 'no_data':
      return 'no data in range'
    default:
      return String(reason)
  }
}

export function formatStressReason(
  reason: StressReason,
  benchmark: string,
  nStress: number
): string {
  switch (reason) {
    case 'too_few_stress_days':
      return `Too few stress days for ${benchmark} in this range (${nStress} found, at least 20 required). Try a longer date range or another benchmark.`
    case 'benchmark_no_data':
      return isCsvTicker(benchmark)
        ? `${benchmark} has no values in this range or is not imported here. Import it, try another range, or pick another benchmark.`
        : `No data for benchmark ${benchmark} in this range. Try another range or benchmark.`
    case 'benchmark_low_frequency':
      return `Benchmark ${benchmark} is lower than daily frequency and cannot be split into daily stress and calm days. Choose a daily benchmark.`
    case 'benchmark_constant':
      return `Benchmark ${benchmark} had constant values across this range, so stress days cannot be separated.`
    default:
      return `Stress and calm correlation matrices are unavailable for benchmark ${benchmark} in this date range.`
  }
}

export function getStressRegimeTitle(
  regime: Exclude<HeatmapRegime, 'all'>,
  benchmark: string
): string {
  if (regime === 'stress') return `Stress-Day Correlations (${benchmark})`
  if (regime === 'calm') return `Calm-Day Correlations (${benchmark})`
  return `Stress − Calm Correlation Difference (${benchmark})`
}

export function getStressCsvCorner(
  regime: Exclude<HeatmapRegime, 'all'>,
  benchmark: string
): string {
  if (regime === 'stress') return `Ticker (Stress Correlation vs ${benchmark})`
  if (regime === 'calm') return `Ticker (Calm Correlation vs ${benchmark})`
  return `Ticker (Stress - Calm vs ${benchmark})`
}
