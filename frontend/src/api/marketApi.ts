import { useQuery } from '@tanstack/react-query'
import { useMarketStore } from '../store/useMarketStore.ts'
import { describeHttpError, UNREACHABLE_MESSAGE } from '../utils/apiErrors.ts'
import type { CCFBest, CCFPoint } from '../utils/ccf.ts'
import { parseUploadError, type UploadedSeries, type UploadProblem } from '../utils/csvImport.ts'
import type { JobState } from '../utils/ingestion.ts'
import type { SeriesKind } from '../utils/pairChart.ts'
import type { RiskFreeChoice } from '../utils/riskFree.ts'
import { keepForSameBasket, keepForSamePair } from '../utils/placeholder.ts'

const BASE = '/api'
const MAX_JOB_IDS = 50 // the most /assets/jobs accepts at once

export class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, init)
  } catch (error) {
    // The browser's own words, such as "Failed to fetch", explain nothing.
    throw error instanceof TypeError ? new TypeError(UNREACHABLE_MESSAGE) : error
  }
  if (!res.ok) {
    let detail = ''
    try {
      detail = await res.text()
    } catch {
      detail = ''
    }
    throw new ApiError(res.status, describeHttpError(res.status, detail))
  }
  return res.json() as Promise<T>
}

export interface AssetResult {
  ticker: string
  name: string
  type: string
}

export interface CorrelationMatrixResponse {
  tickers: string[]
  missing: string[]
  window: number
  matrix: Record<string, Record<string, number | null>>
  observations: Record<string, Record<string, number>>
  changes: Record<string, Record<string, number | null>>
  order: string[]
}

export interface PairChartData {
  dates: string[]
  a: (number | null)[]
  b: (number | null)[]
  a_kind: SeriesKind
  b_kind: SeriesKind
}

export interface CCFResponse {
  lags: CCFPoint[]
  n: number
  bound: number | null
  threshold: number | null
  best: CCFBest | null
}

export interface CointegrationResult {
  is_cointegrated: boolean
  p_value: number | null
  interpretation: string
  hedge_ratio: number | null
  intercept: number | null
  half_life: number | null
  spread: {
    dates: string[]
    z: (number | null)[]
  }
}

export interface RollingPairResponse {
  dates: string[]
  corr: (number | null)[]
  beta: (number | null)[]
}

/** The risk-free rate in a Sharpe ratio, over that ratio's own dates. */
export interface RiskFreeRate {
  ticker: string
  currency: string
  /** Yearly, as a fraction; null when it is not known, and then there is no ratio. */
  rate: number | null
}

export interface AssetStatRow {
  ticker: string
  kind: 'price' | 'rate'
  investable: boolean
  observations: number
  start: string
  end: string
  last: number
  total_return: number | null
  ann_return: number | null
  ann_vol: number | null
  sharpe: number | null
  /** Null for a rate of 0. */
  risk_free?: RiskFreeRate | null
  max_drawdown: number | null
  change: number
  /** The unit of `last` and `change`: "GBp" is pence. Null for rates and index points. */
  currency?: string | null
}

export interface AssetSeriesItem {
  kind: SeriesKind
  investable: boolean
  dates: string[]
  index: (number | null)[]
  drawdown: (number | null)[] | null
}

export type AssetSeriesResponse = Record<string, AssetSeriesItem>

export interface AssetCurrency {
  ticker: string
  /** As Yahoo writes it, "GBp" for pence, and its major currency, "GBP" (null for gauges and exchange rates). */
  unit: string | null
  currency: string | null
  /** Why it is never converted. */
  reason: 'not_a_price' | 'index' | 'gauge' | 'exchange_rate' | 'unknown' | null
  /** The exchange rates needed to convert it. */
  fx: string[]
}

export interface AssetCurrenciesResponse {
  base: string | null
  /** Prices in more than one major currency. */
  mixed: boolean
  fx_tickers: string[]
  assets: AssetCurrency[]
}

export interface AssetCoverage {
  ticker: string
  first: string
  last: string
  rows: number
}

export interface LeadLagRow {
  leader: string
  follower: string
  lag: number
  corr: number
  n: number
  significant: boolean
}

export interface LeadLagResponse {
  pairs: LeadLagRow[]
  tested: number
  significant_total: number
}

export interface ScatterPoint {
  date: string
  x: number
  y: number
}

export interface PairScatterResponse {
  points: ScatterPoint[]
  beta: number | null
  alpha: number | null
  r2: number | null
  n: number
  x_label: string
  y_label: string
}

export interface DiversificationResponse {
  avg_corr: number | null
  effective_bets: number | null
  n_assets: number
  /** Why effective_bets is null. */
  reason: 'too_few_assets' | 'missing_overlap' | 'too_few_observations' | null
}

export type PortfolioExclusionReason =
  | 'not_investable'
  | 'no_data'
  | 'non_positive_price'
  | 'no_variation'
export type PortfolioFrequency = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly'
export type PortfolioReason = 'no_assets' | 'no_common_dates' | null

export interface PortfolioExcludedAsset {
  ticker: string
  reason: PortfolioExclusionReason
}

export type PortfolioBenchmarkReason =
  | 'not_investable'
  | 'no_data'
  | 'non_positive_price'
  | 'no_common_dates'
  | null

export interface CalendarReturn {
  /** "2025-08" or "2025". */
  period: string
  /** The return runs from the value on the first date to the value on the second. */
  start: string
  end: string
  return: number | null
  /** The dates do not cover the whole month or year. */
  partial: boolean
}

export interface BenchmarkCalendarReturn extends CalendarReturn {
  /** The portfolio's return between the dates of this row. */
  portfolio_return: number | null
}

export interface CalendarReturns {
  /** Empty for data slower than monthly. */
  monthly: CalendarReturn[]
  yearly: CalendarReturn[]
}

/** The portfolio against a benchmark on their common dates. */
export interface PortfolioBenchmark {
  ticker: string
  reason: PortfolioBenchmarkReason
  /** Dates of the portfolio's line; the benchmark starts at its value on the first one. */
  dates: string[]
  index: (number | null)[]
  /** Counted from the first common date. */
  drawdown: (number | null)[]
  /** Only periods whose dates are within a week of the portfolio's. */
  calendar_returns: { monthly: BenchmarkCalendarReturn[]; yearly: BenchmarkCalendarReturn[] }
  beta: number | null
  ann_return: number | null
  portfolio_ann_return: number | null
  tracking_difference: number | null
  tracking_error: number | null
  /** Number of returns compared. */
  observations: number
  frequency: PortfolioFrequency | null
  stale_in_last_period: { ticker: string; last: string }[]
}

export type WeightPresetMethod = 'inverse_volatility' | 'min_variance'

export interface HoldoutResult {
  total_return: number | null
  ann_return: number | null
  ann_vol: number | null
  sharpe: number | null
  max_drawdown: number | null
}

export interface HoldoutPart {
  start: string
  end: string
  observations: number
}

/** The method fitted to the first 70% of the returns and tested on the rest. */
export interface PresetHoldout {
  reason: 'no_assets' | 'no_common_dates' | 'too_few_fit' | 'too_few_test' | null
  /** The least number of returns for the part that `reason` names. */
  needed: number | null
  frequency: PortfolioFrequency | null
  fit: HoldoutPart | null
  test: HoldoutPart | null
  weights: Record<string, number>
  /** Left out of the test only, because they did not move before the split. */
  excluded: PortfolioExcludedAsset[]
  /** In both Sharpe ratios; null for a rate of 0. */
  risk_free?: RiskFreeRate | null
  preset: HoldoutResult | null
  equal_weight: HoldoutResult | null
  /** Null when `reason` is set. */
  walk_forward: WalkForward | null
}

/** One fit to all returns before the test part. */
export interface WalkForwardSplit {
  fit: HoldoutPart
  test: HoldoutPart
  weights: Record<string, number>
  /** Left out of this split only, because they had not moved before it. */
  excluded: PortfolioExcludedAsset[]
  risk_free?: RiskFreeRate | null
  preset: HoldoutResult
  equal_weight: HoldoutResult
}

export interface WalkForward {
  reason: 'too_few_returns' | 'no_assets' | null
  /** The least number of returns, with `too_few_returns`. */
  needed: number | null
  /** Can be lower than the 70/30 test's, which leaves out assets that these splits include. */
  frequency: PortfolioFrequency
  observations: number
  splits: WalkForwardSplit[]
  /** In how many of `return_tests` the preset had the higher return. */
  higher_return: number
  /** Splits that compare two different mixes and have both returns. */
  return_tests: number
  /** In how many of `volatility_tests` the preset had the lower volatility. */
  lower_volatility: number
  volatility_tests: number
}

export interface WeightPresetResponse {
  method: WeightPresetMethod
  /** Fractions of 1; empty when `reason` is set. */
  weights: Record<string, number>
  excluded: PortfolioExcludedAsset[]
  reason: 'no_assets' | 'no_common_dates' | 'too_few_observations' | null
  start: string | null
  end: string | null
  observations: number
  frequency: PortfolioFrequency | null
  limited_by: string | null
  note: string
  data_version: string
  /** Null without weights. */
  holdout: PresetHoldout | null
}

export interface PortfolioResponse {
  dates: string[]
  index: (number | null)[]
  drawdown: (number | null)[]
  calendar_returns: CalendarReturns
  ann_return: number | null
  ann_vol: number | null
  sharpe: number | null
  /** Null for a rate of 0. */
  risk_free?: RiskFreeRate | null
  max_drawdown: number | null
  risk_contribution: Record<string, number | null>
  excluded: PortfolioExcludedAsset[]
  weights: Record<string, number>
  reason: PortfolioReason
  /** The asset whose start, over a week later than others, cuts the history. */
  limited_by: string | null
  /** The same for the end. */
  end_limited_by: string | null
  /** Assets whose data stops over a week before the last week, month, ... ends. */
  stale_in_last_period: { ticker: string; last: string }[]
  frequency: PortfolioFrequency | null
  /** The slowest held asset, when others have more frequent data. */
  frequency_limited_by: string | null
  /** Null when the portfolio has no result. */
  benchmark: PortfolioBenchmark | null
  data_version: string
}

export type StressExclusionReason = 'no_data' | 'low_frequency'
export type StressReason =
  | 'too_few_stress_days'
  | 'benchmark_no_data'
  | 'benchmark_low_frequency'
  | 'benchmark_constant'
  | null

export interface StressExcludedAsset {
  ticker: string
  reason: StressExclusionReason
}

export interface StressCorrelationsResponse {
  benchmark: string
  benchmark_kind: 'price' | 'rate'
  /** The dates the benchmark's data covers within the requested range. */
  benchmark_first: string | null
  benchmark_last: string | null
  stress_direction: 'rise' | 'fall'
  threshold: number | null
  n_stress: number
  n_calm: number
  tickers: string[]
  excluded: StressExcludedAsset[]
  stress: Record<string, Record<string, number | null>> | null
  calm: Record<string, Record<string, number | null>> | null
  observations: {
    stress: Record<string, Record<string, number>>
    calm: Record<string, Record<string, number>>
  } | null
  reason: StressReason
  note: string
}

export interface LoadJobEntry {
  ticker: string
  job_id: string
}

export interface LoadAssetsResponse {
  jobs: LoadJobEntry[]
  fresh?: string[]
}

export interface JobStatusResponse {
  job_id: string
  state: JobState
  detail: string | null
}

export async function postLoadAssets(
  tickers: string[],
  start: string,
  end: string,
  signal?: AbortSignal,
  force = false
): Promise<LoadAssetsResponse> {
  return fetchJson<LoadAssetsResponse>(`${BASE}/assets/load`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tickers, start, end, force }),
    signal,
  })
}

export async function fetchJobStatuses(
  jobIds: string[],
  signal?: AbortSignal
): Promise<JobStatusResponse[]> {
  if (jobIds.length === 0) return []
  const batches: string[][] = []
  for (let i = 0; i < jobIds.length; i += MAX_JOB_IDS) {
    batches.push(jobIds.slice(i, i + MAX_JOB_IDS))
  }
  const results = await Promise.all(
    batches.map((batch) => {
      const qs = encodeURIComponent(batch.join(','))
      return fetchJson<JobStatusResponse[]>(`${BASE}/assets/jobs?ids=${qs}`, { signal })
    })
  )
  return results.flat()
}

export function assetSearchQuery(query: string) {
  return {
    queryKey: ['assetSearch', query],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      fetchJson<AssetResult[]>(`${BASE}/assets/search?q=${encodeURIComponent(query)}`, { signal }),
    staleTime: 86_400_000,
  }
}

const NO_RESULTS: AssetResult[] = []

export interface AssetSearchState {
  /** The complete results, or until they arrive those found without FRED. */
  results: AssetResult[]
  /** The results without FRED's have arrived. Never true for a `fred:` query. */
  isQuickReady: boolean
  /** No more results are expected from the search without FRED: it answered, failed or was skipped. */
  isQuickDone: boolean
  isComplete: boolean
  isError: boolean
  error: unknown
}

/** Asks twice at once, because FRED can take seconds: without FRED, and for everything. */
export function useAssetSearch(query: string): AssetSearchState {
  const trimmed = query.trim()
  const lower = trimmed.toLowerCase()
  // Names of imported series stay local: search queries are passed on to Yahoo and FRED.
  const enabled = trimmed.length >= 1 && !lower.startsWith('csv:')
  const complete = useQuery<AssetResult[]>({ ...assetSearchQuery(trimmed), enabled, retry: 1 })
  const quick = useQuery<AssetResult[]>({
    queryKey: ['assetSearch', trimmed, 'quick'],
    queryFn: ({ signal }) =>
      fetchJson<AssetResult[]>(
        `${BASE}/assets/search?q=${encodeURIComponent(trimmed)}&fred=false`,
        { signal }
      ),
    staleTime: 86_400_000,
    enabled: enabled && !lower.startsWith('fred:'),
    retry: false,
  })
  return {
    results: complete.data ?? quick.data ?? NO_RESULTS,
    isQuickReady: quick.isSuccess && !quick.isFetching,
    isQuickDone: !quick.isFetching,
    isComplete: !complete.isFetching,
    isError: complete.isError,
    error: complete.error,
  }
}

export const UPLOADS_QUERY_KEY = ['uploadedSeries'] as const

export interface UploadSummary {
  rows: number
  first: string
  last: string
  warnings: string[]
}

export interface UploadPoint {
  date: string
  value: number
}

export interface UploadPreview extends UploadSummary {
  /** "rate" when any value is zero or below. */
  suggested_kind: SeriesKind
  /** Apply only if the series is stored as a price. */
  price_warnings: string[]
  /** Apply only if the series is stored as a rate. */
  rate_warnings: string[]
  head: UploadPoint[]
  tail: UploadPoint[]
}

export interface UploadResult extends UploadSummary {
  ticker: string
  kind: SeriesKind
  replaced: boolean
}

export class UploadError extends ApiError {
  problem: UploadProblem

  constructor(status: number, problem: UploadProblem) {
    super(status, problem.message)
    this.name = 'UploadError'
    this.problem = problem
  }
}

/** The API refuses writes without this header, which other sites cannot send. */
async function sendUpload<T>(path: string, init: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}/assets/upload${path}`, {
    ...init,
    headers: { 'X-Requested-With': 'marketlens' },
  })
  if (!res.ok) {
    throw new UploadError(res.status, parseUploadError(res.status, await res.text().catch(() => '')))
  }
  return res.json() as Promise<T>
}

export function previewUpload(file: File, signal?: AbortSignal): Promise<UploadPreview> {
  const body = new FormData()
  body.append('file', file)
  return sendUpload('/preview', { method: 'POST', body, signal })
}

export function uploadSeries(file: File, name: string, kind: SeriesKind): Promise<UploadResult> {
  const body = new FormData()
  body.append('name', name)
  body.append('kind', kind)
  body.append('file', file)
  return sendUpload('', { method: 'POST', body })
}

export function deleteUpload(name: string): Promise<{ ticker: string }> {
  return sendUpload(`/${encodeURIComponent(name)}`, { method: 'DELETE' })
}

export function useUploadedSeries() {
  return useQuery<UploadedSeries[]>({
    queryKey: UPLOADS_QUERY_KEY,
    queryFn: ({ signal }) => fetchJson(`${BASE}/assets/upload`, { signal }),
  })
}

/** In query keys the base comes last: placeholders compare the entries at the start. */
function baseParam(base: string | null): string {
  return base ? `&base=${encodeURIComponent(base)}` : ''
}

function riskFreeParam(choice: RiskFreeChoice | null): string {
  return choice ? `&rf=${choice}` : ''
}

export function useAssetCurrencies(tickers: string[]) {
  const base = useMarketStore((s) => s.baseCurrency)
  return useQuery<AssetCurrenciesResponse>({
    queryKey: ['assetCurrencies', tickers, base],
    queryFn: ({ signal }) =>
      fetchJson(
        `${BASE}/assets/currencies?tickers=${encodeURIComponent(tickers.join(','))}${baseParam(base)}`,
        { signal }
      ),
    enabled: tickers.length >= 1,
    placeholderData: keepForSameBasket(tickers),
  })
}

export function useCorrelationMatrix(
  tickers: string[],
  start: string,
  end: string,
  window: number
) {
  const base = useMarketStore((s) => s.baseCurrency)
  return useQuery<CorrelationMatrixResponse>({
    queryKey: ['correlationMatrix', tickers, start, end, window, base],
    queryFn: ({ signal }) =>
      fetchJson(
        `${BASE}/correlations/matrix?tickers=${encodeURIComponent(tickers.join(','))}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&window=${window}${baseParam(base)}`,
        { signal }
      ),
    enabled: tickers.length >= 2,
    placeholderData: keepForSameBasket(tickers),
  })
}

export function usePairChart(
  a: string | null,
  b: string | null,
  start: string,
  end: string
) {
  const base = useMarketStore((s) => s.baseCurrency)
  return useQuery<PairChartData>({
    queryKey: ['pairChart', a, b, start, end, base],
    queryFn: ({ signal }) =>
      fetchJson(
        `${BASE}/pairs/chart?a=${encodeURIComponent(a!)}&b=${encodeURIComponent(b!)}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}${baseParam(base)}`,
        { signal }
      ),
    enabled: Boolean(a && b),
    placeholderData: keepForSamePair(a, b),
  })
}

export function useCCF(
  a: string | null,
  b: string | null,
  start: string,
  end: string,
  maxLag = 30
) {
  const base = useMarketStore((s) => s.baseCurrency)
  return useQuery<CCFResponse>({
    queryKey: ['ccf', a, b, start, end, maxLag, base],
    queryFn: ({ signal }) =>
      fetchJson(
        `${BASE}/pairs/ccf?a=${encodeURIComponent(a!)}&b=${encodeURIComponent(b!)}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&max_lag=${maxLag}${baseParam(base)}`,
        { signal }
      ),
    enabled: Boolean(a && b),
    placeholderData: keepForSamePair(a, b),
  })
}

export function useCointegration(
  a: string | null,
  b: string | null,
  start: string,
  end: string
) {
  const base = useMarketStore((s) => s.baseCurrency)
  return useQuery<CointegrationResult>({
    queryKey: ['cointegration', a, b, start, end, base],
    queryFn: ({ signal }) =>
      fetchJson(
        `${BASE}/pairs/cointegration?a=${encodeURIComponent(a!)}&b=${encodeURIComponent(b!)}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}${baseParam(base)}`,
        { signal }
      ),
    enabled: Boolean(a && b),
    placeholderData: keepForSamePair(a, b),
  })
}

export function useRollingPair(
  a: string | null,
  b: string | null,
  start: string,
  end: string,
  window: number
) {
  const base = useMarketStore((s) => s.baseCurrency)
  return useQuery<RollingPairResponse>({
    queryKey: ['rollingPair', a, b, start, end, window, base],
    queryFn: ({ signal }) =>
      fetchJson(
        `${BASE}/pairs/rolling?a=${encodeURIComponent(a!)}&b=${encodeURIComponent(b!)}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&window=${window}${baseParam(base)}`,
        { signal }
      ),
    enabled: Boolean(a && b),
    placeholderData: keepForSamePair(a, b),
  })
}

export function useAssetStats(tickers: string[], start: string, end: string) {
  const base = useMarketStore((s) => s.baseCurrency)
  const riskFree = useMarketStore((s) => s.riskFree)
  return useQuery<AssetStatRow[]>({
    queryKey: ['assetStats', tickers, start, end, base, riskFree],
    queryFn: ({ signal }) =>
      fetchJson(
        `${BASE}/assets/stats?tickers=${encodeURIComponent(tickers.join(','))}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}${baseParam(base)}${riskFreeParam(riskFree)}`,
        { signal }
      ),
    enabled: tickers.length >= 1,
    placeholderData: keepForSameBasket(tickers),
  })
}

export function useAssetSeries(tickers: string[], start: string, end: string) {
  const base = useMarketStore((s) => s.baseCurrency)
  return useQuery<AssetSeriesResponse>({
    queryKey: ['assetSeries', tickers, start, end, base],
    queryFn: ({ signal }) =>
      fetchJson(
        `${BASE}/assets/series?tickers=${encodeURIComponent(tickers.join(','))}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}${baseParam(base)}`,
        { signal }
      ),
    enabled: tickers.length >= 1,
    placeholderData: keepForSameBasket(tickers),
  })
}

export interface RunAssetPriceData {
  series: AssetSeriesItem | null
  statLast: number | null
  currency: string | null
}

/**
 * Fetch an asset's price series and last price for a specific displayed backtest run
 * (using the run's own dates and base currency, never the draft store).
 */
export function useAssetPriceForRun(
  ticker: string | null,
  start: string,
  end: string,
  base: string | null
) {
  return useQuery<RunAssetPriceData>({
    queryKey: ['backtestAssetPrice', ticker, start, end, base],
    queryFn: async ({ signal }) => {
      const qs = `tickers=${encodeURIComponent(ticker!)}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}${baseParam(base)}`
      const [seriesMap, statsRows] = await Promise.all([
        fetchJson<AssetSeriesResponse>(`${BASE}/assets/series?${qs}`, { signal }),
        fetchJson<AssetStatRow[]>(`${BASE}/assets/stats?${qs}`, { signal }),
      ])
      const series = seriesMap[ticker!] ?? null
      const stat = statsRows.find((r) => r.ticker === ticker) ?? statsRows[0] ?? null
      return {
        series,
        statLast: stat?.last ?? null,
        currency: stat?.currency ?? base,
      }
    },
    enabled: Boolean(ticker && start && end),
    networkMode: 'always',
    staleTime: 60_000,
  })
}

export function useAssetCoverage(tickers: string[]) {
  return useQuery<AssetCoverage[]>({
    queryKey: ['assetCoverage', tickers],
    queryFn: ({ signal }) =>
      fetchJson(
        `${BASE}/assets/coverage?tickers=${encodeURIComponent(tickers.join(','))}`,
        { signal }
      ),
    enabled: tickers.length >= 1,
    placeholderData: keepForSameBasket(tickers),
  })
}

export function useLeadLag(
  tickers: string[],
  start: string,
  end: string,
  maxLag = 10
) {
  const base = useMarketStore((s) => s.baseCurrency)
  return useQuery<LeadLagResponse>({
    queryKey: ['leadLag', tickers, start, end, maxLag, base],
    queryFn: ({ signal }) =>
      fetchJson(
        `${BASE}/correlations/leadlag?tickers=${encodeURIComponent(tickers.join(','))}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&max_lag=${maxLag}${baseParam(base)}`,
        { signal }
      ),
    enabled: tickers.length >= 2,
    placeholderData: keepForSameBasket(tickers),
  })
}

export function usePairScatter(
  a: string | null,
  b: string | null,
  start: string,
  end: string
) {
  const base = useMarketStore((s) => s.baseCurrency)
  return useQuery<PairScatterResponse>({
    queryKey: ['pairScatter', a, b, start, end, base],
    queryFn: ({ signal }) =>
      fetchJson(
        `${BASE}/pairs/scatter?a=${encodeURIComponent(a!)}&b=${encodeURIComponent(b!)}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}${baseParam(base)}`,
        { signal }
      ),
    enabled: Boolean(a && b),
    placeholderData: keepForSamePair(a, b),
  })
}

export function useDiversification(
  tickers: string[],
  start: string,
  end: string,
  window: number
) {
  const base = useMarketStore((s) => s.baseCurrency)
  return useQuery<DiversificationResponse>({
    queryKey: ['diversification', tickers, start, end, window, base],
    queryFn: ({ signal }) =>
      fetchJson(
        `${BASE}/correlations/diversification?tickers=${encodeURIComponent(tickers.join(','))}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&window=${window}${baseParam(base)}`,
        { signal }
      ),
    enabled: tickers.length >= 2,
    placeholderData: keepForSameBasket(tickers),
  })
}

export function useStressCorrelations(
  tickers: string[],
  start: string,
  end: string,
  benchmark: string,
  enabled = true
) {
  const base = useMarketStore((s) => s.baseCurrency)
  const cleanBenchmark = benchmark.trim()
  return useQuery<StressCorrelationsResponse>({
    queryKey: ['stressCorrelations', tickers, start, end, cleanBenchmark, base],
    queryFn: ({ signal }) =>
      fetchJson(
        `${BASE}/correlations/stress?tickers=${encodeURIComponent(tickers.join(','))}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&benchmark=${encodeURIComponent(cleanBenchmark)}${baseParam(base)}`,
        { signal }
      ),
    enabled: enabled && tickers.length >= 2 && cleanBenchmark.length > 0,
    placeholderData: keepForSameBasket(tickers),
  })
}

export function usePortfolio(
  tickers: string[],
  weights: number[],
  start: string,
  end: string,
  benchmark: string
) {
  const base = useMarketStore((s) => s.baseCurrency)
  const riskFree = useMarketStore((s) => s.riskFree)
  const validWeights =
    tickers.length >= 1 &&
    weights.length === tickers.length &&
    weights.every((w) => Number.isFinite(w) && w >= 0) &&
    weights.reduce((sum, w) => sum + w, 0) > 0

  return useQuery<PortfolioResponse>({
    queryKey: ['portfolio', tickers, weights, start, end, benchmark, base, riskFree],
    queryFn: ({ signal }) =>
      fetchJson(
        `${BASE}/portfolio?tickers=${encodeURIComponent(tickers.join(','))}&weights=${encodeURIComponent(weights.join(','))}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&benchmark=${encodeURIComponent(benchmark)}${baseParam(base)}${riskFreeParam(riskFree)}`,
        { signal }
      ),
    enabled: validWeights,
    placeholderData: keepForSameBasket(tickers),
  })
}

export function fetchWeightPreset(
  tickers: string[],
  method: WeightPresetMethod,
  start: string,
  end: string,
  base: string | null,
  riskFree: RiskFreeChoice | null,
  signal: AbortSignal
): Promise<WeightPresetResponse> {
  return fetchJson(
    `${BASE}/portfolio/preset?tickers=${encodeURIComponent(tickers.join(','))}&method=${method}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}${baseParam(base)}${riskFreeParam(riskFree)}`,
    { signal }
  )
}

/** The answer for a preset with the current settings; null asks for nothing. */
export function useWeightPreset(
  tickers: string[],
  method: WeightPresetMethod | null,
  start: string,
  end: string
) {
  const base = useMarketStore((s) => s.baseCurrency)
  const riskFree = useMarketStore((s) => s.riskFree)
  return useQuery<WeightPresetResponse>({
    queryKey: ['weightPreset', tickers, method, start, end, base, riskFree],
    queryFn: ({ signal }) => fetchWeightPreset(tickers, method!, start, end, base, riskFree, signal),
    enabled: method !== null,
  })
}
