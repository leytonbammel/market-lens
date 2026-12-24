import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { RiskFreeChoice } from '../utils/riskFree.ts'
import { fetchJson, type RiskFreeRate } from './marketApi.ts'

const BASE = '/api'
const CHECK_DEBOUNCE_MS = 400

export type FillTiming = 'next' | 'same'

export interface BacktestSettings {
  capital: number
  fee: number
  slippage: number
  fixed_fee: number
  asset_costs?: Record<string, number>
  fill: FillTiming
  max_leverage: number
  allow_short: boolean
  borrow_rate: number
  deposit: number
  holdout: number
}

export const DEFAULT_BACKTEST_SETTINGS: BacktestSettings = {
  capital: 10_000,
  fee: 0.0005,
  slippage: 0.0005,
  fixed_fee: 0,
  asset_costs: {},
  fill: 'next',
  max_leverage: 1,
  allow_short: false,
  borrow_rate: 0.03,
  deposit: 0,
  holdout: 0.3,
}

export interface CheckRequest {
  script: string
  params?: Record<string, number>
}

export interface CheckParam {
  name: string
  default: number
  min: number | null
  max: number | null
  step: number | null
  whole: boolean
  value: number
}

export interface ScriptErrorInfo {
  message: string
  line: number | null
  column: number | null
}

export type CheckResponse =
  | {
      ok: false
      error: ScriptErrorInfo
    }
  | {
      ok: true
      error: null
      params: CheckParam[]
      series: string[]
      lookback_days: number
      style: 'rules' | 'target'
      uses_short: boolean
    }

/** The script as blocks (a proposal only), or why blocks cannot say it. */
export type BlocksResponse =
  | { ok: false; error: ScriptErrorInfo }
  | {
      ok: true
      error: null
      blocks: unknown | null
      reason: string | null
      mark: string | null
      plots: boolean
    }

export interface BacktestRequest {
  script: string
  params: Record<string, number>
  tickers: string[]
  start: string
  end: string
  settings: BacktestSettings
  benchmark: string | null
  base: string | null
  rf: RiskFreeChoice | null
}

export interface ExcludedAsset {
  ticker: string
  reason: string
}

export interface BasePerformanceMetrics {
  start: string
  end: string
  total_return: number | null
  ann_return: number | null
  ann_vol: number | null
  sharpe: number | null
  sortino: number | null
  calmar: number | null
  max_drawdown: number | null
  longest_fall_days: number | null
  best_day: number | null
  worst_day: number | null
}

export interface BacktestMetrics extends BasePerformanceMetrics {
  final_value: number | null
  exposure: number | null
  time_in_market: number | null
  turnover: number | null
  costs: number | null
  costs_share: number | null
}

export interface TradeSummary {
  closed: number
  open: number
  win_rate: number | null
  profit_factor: number | null
  avg_return: number | null
  avg_gain: number | null
  avg_loss: number | null
  avg_days: number | null
}

export interface TradeRow {
  ticker: string
  side: 'long' | 'short'
  entry: string
  exit: string | null
  entry_price: number
  exit_price: number | null
  days: number
  pnl: number
  return: number
  costs: number
  worst: number | null
  best: number | null
  exit_reason: string | null
}

export interface AssetContribution {
  ticker: string
  pnl: number
  contribution: number
  trades: number
  held: number
  average_weight: number
  last_weight: number
  first: string | null
}

export interface ComparisonSeries {
  id: 'hold' | 'benchmark' | string
  label: string
  values: (number | null)[]
  metrics: BasePerformanceMetrics
  beta: number | null
  correlation: number | null
  alpha?: number | null
  alpha_low?: number | null
  alpha_high?: number | null
  same_risk_return?: number | null
  same_risk_share?: number | null
  up_capture?: number | null
  down_capture?: number | null
}

export interface SplitPeriod {
  before: BasePerformanceMetrics | null
  after: BasePerformanceMetrics | null
}

export interface SplitResult {
  date: string
  strategy: SplitPeriod
  hold: SplitPeriod
}

export interface CalendarReturnItem {
  period: string
  start: string
  end: string
  return: number | null
  partial: boolean
}

export interface ResampledQuantiles {
  '5': number | null
  '25': number | null
  '50': number | null
  '75': number | null
  '95': number | null
}

export interface ResampledSummary {
  paths: number
  total_return: ResampledQuantiles
  max_drawdown: ResampledQuantiles
  loss_share: number | null
}

export interface BacktestAccount {
  values: number[]
  hold_values: (number | null)[]  // null after a wipe-out
  paid_in: number[]
  final_value: number | null
  hold_final_value: number | null
  total_paid_in: number | null
  money_weighted_return: number | null
}

export interface MarketFall {
  start: string
  low: string
  end: string | null
  hold: number | null
  strategy: number | null
  strategy_worst: number | null
}

export interface RollingYearStats {
  worst: number | null
  median: number | null
  best: number | null
  loss_share: number | null
}

export interface RollingYearResult {
  dates: string[]
  strategy: (number | null)[]
  hold: (number | null)[]
  summary: {
    strategy: RollingYearStats
    hold: RollingYearStats
  }
  ahead_share: number | null
}

export type MarketConditionId = 'rising' | 'falling' | 'calm' | 'turbulent'

export interface MarketConditionRow {
  id: MarketConditionId
  days: number
  share: number | null
  strategy: number | null
  hold: number | null
}

export interface TimingResult {
  tries: number
  better_share: number | null
  actual: number | null
  median: number | null
  low: number | null
  high: number | null
}

export interface ConcentrationDays {
  strategy: number | null
  hold: number | null
}

export interface ConcentrationDayRow {
  count: number
  without_best: ConcentrationDays
  without_worst: ConcentrationDays
}

export interface ConcentrationResult {
  days: ConcentrationDayRow[]
  trades: {
    count: number
    profit: number | null
    best: { count: number; profit: number | null }[]
  } | null
}

export interface PlotLine {
  ticker: string | null
  values: (number | null)[]
}

export interface PlotGroup {
  name: string
  lines: PlotLine[]
}

export type RuleName = 'enter' | 'exit' | 'enter_short' | 'exit_short'
export type RuleJoin = 'and' | 'or'

export interface RulePartActivity {
  text: string
  share: number | null
}

export interface RuleActivity {
  rule: RuleName
  share: number | null
  join: RuleJoin | null
  parts: RulePartActivity[]
}

export interface ExitSummaryRow {
  reason: string
  count: number
  win_rate: number | null
  avg_return: number | null
  avg_days: number | null
  pnl: number | null
  after_count: number
  after: number | null
  usual: number | null
}

export interface BacktestSuccessResponse {
  reason: null
  start: string
  end: string
  requested_start: string
  late_start: boolean
  late_reason?: 'warm_up' | 'prices' | null
  bust: boolean
  tickers: string[]
  excluded: ExcludedAsset[]
  params: CheckParam[]
  warnings: string[]
  dates: string[]
  equity: number[]
  account?: BacktestAccount | null
  gross: number[]
  weights: Record<string, number[]>
  metrics: BacktestMetrics
  trade_summary: TradeSummary
  trades: TradeRow[]
  exits?: ExitSummaryRow[]
  assets: AssetContribution[]
  comparisons: ComparisonSeries[]
  split: SplitResult | null
  calendar: {
    monthly: CalendarReturnItem[]
    yearly: CalendarReturnItem[]
  } | null
  resampled: ResampledSummary | null
  falls?: MarketFall[]
  rolling_year?: RollingYearResult | null
  conditions?: MarketConditionRow[] | null
  timing?: TimingResult | null
  concentration?: ConcentrationResult | null
  rules?: RuleActivity[]
  risk_free: RiskFreeRate | null
  plots: PlotGroup[]
}

export type BacktestProblemResponse =
  | { reason: 'script'; error: ScriptErrorInfo }
  | { reason: 'no_series'; missing: string[] }
  | {
      reason: 'no_assets' | 'no_prices' | 'warm_up'
      excluded: ExcludedAsset[]
      lookback_days?: number
    }

export type BacktestResponse = BacktestSuccessResponse | BacktestProblemResponse

export interface SweepRequest extends BacktestRequest {
  grid: Record<string, number[]>
}

export interface CompactMetrics {
  total_return: number | null
  ann_return: number | null
  ann_vol: number | null
  sharpe: number | null
  max_drawdown: number | null
  trades: number
}

export interface SweepCell extends CompactMetrics {
  params: Record<string, number>
  error: string | null
}

export interface WalkForwardFold {
  start: string
  end: string
  params: Record<string, number>
  total_return: number | null
  sharpe: number | null
  hold_return: number | null
}

export interface WalkForwardResult {
  folds: WalkForwardFold[]
  dates: string[]
  values: number[]
  hold_values: number[]
  metrics: BasePerformanceMetrics
  hold_metrics: BasePerformanceMetrics
}

export type SweepResponse =
  | BacktestProblemResponse
  | {
      reason: null
      start: string
      end: string
      grid: Record<string, number[]>
      cells: SweepCell[]
      hold: CompactMetrics
      overfit_share: number | null
      luck_sharpe: number | null
      walk_forward: WalkForwardResult | null
    }

export interface StressRow extends CompactMetrics {
  label: string
}

export interface StressGroup {
  id: string
  rows: StressRow[]
}

export type StressResponse =
  | BacktestProblemResponse
  | {
      reason: null
      base: CompactMetrics
      groups: StressGroup[]
    }

function postJson<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  return fetchJson<T>(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
}

export function postBacktestCheck(
  request: CheckRequest,
  signal?: AbortSignal
): Promise<CheckResponse> {
  return postJson<CheckResponse>('/backtest/check', request, signal)
}

export function postBacktestBlocks(
  request: CheckRequest,
  signal?: AbortSignal
): Promise<BlocksResponse> {
  return postJson<BlocksResponse>('/backtest/blocks', request, signal)
}

export function postBacktestRun(
  request: BacktestRequest,
  signal?: AbortSignal
): Promise<BacktestResponse> {
  return postJson<BacktestResponse>('/backtest', request, signal)
}

export function postBacktestSweep(
  request: SweepRequest,
  signal?: AbortSignal
): Promise<SweepResponse> {
  return postJson<SweepResponse>('/backtest/sweep', request, signal)
}

export function postBacktestStress(
  request: BacktestRequest,
  signal?: AbortSignal
): Promise<StressResponse> {
  return postJson<StressResponse>('/backtest/stress', request, signal)
}

export function useScriptCheck(script: string) {
  const [debouncedScript, setDebouncedScript] = useState(script)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedScript(script)
    }, CHECK_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [script])

  const isPendingDebounce = debouncedScript !== script

  const query = useQuery<CheckResponse>({
    queryKey: ['backtestCheck', debouncedScript],
    queryFn: ({ signal }) => postBacktestCheck({ script: debouncedScript, params: {} }, signal),
    enabled: debouncedScript.trim().length > 0,
    placeholderData: keepPreviousData,
    networkMode: 'always',
    staleTime: 30_000,
  })

  const isCurrentScriptChecked =
    !isPendingDebounce && !query.isPlaceholderData && !query.isFetching && query.data !== undefined

  return {
    ...query,
    isPendingDebounce,
    isCurrentScriptChecked,
  }
}

export interface UseBacktestRunResult {
  run: (request: BacktestRequest) => Promise<BacktestResponse | null>
  cancel: () => void
  reset: () => void
  data: BacktestResponse | null
  error: Error | null
  isRunning: boolean
}

export function useBacktestRun(): UseBacktestRunResult {
  const [data, setData] = useState<BacktestResponse | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [isRunning, setIsRunning] = useState(false)
  const controllerRef = useRef<AbortController | null>(null)
  const runIdRef = useRef(0)

  const cancel = useCallback(() => {
    if (controllerRef.current) {
      controllerRef.current.abort()
      controllerRef.current = null
    }
    runIdRef.current += 1
    setIsRunning(false)
  }, [])

  useEffect(() => () => controllerRef.current?.abort(), [])

  const run = useCallback(async (request: BacktestRequest): Promise<BacktestResponse | null> => {
    if (controllerRef.current) {
      controllerRef.current.abort()
    }
    const controller = new AbortController()
    controllerRef.current = controller
    const myRunId = ++runIdRef.current

    setIsRunning(true)
    setError(null)

    try {
      const response = await postBacktestRun(request, controller.signal)
      if (runIdRef.current !== myRunId) return null
      setData(response)
      setIsRunning(false)
      return response
    } catch (err) {
      if (controller.signal.aborted || runIdRef.current !== myRunId) {
        return null
      }
      const normalized = err instanceof Error ? err : new Error(String(err))
      setError(normalized)
      setIsRunning(false)
      return null
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
      }
    }
  }, [])

  const reset = useCallback(() => {
    cancel()
    setData(null)
    setError(null)
  }, [cancel])

  return { run, cancel, reset, data, error, isRunning }
}
