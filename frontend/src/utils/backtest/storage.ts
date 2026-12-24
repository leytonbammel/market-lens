import {
  DEFAULT_BACKTEST_SETTINGS,
  type BacktestSettings,
  type FillTiming,
} from '../../api/backtestApi.ts'
import { canonicalTicker, MAX_TICKERS, TICKER_RE } from '../presets.ts'
import { compileBlocks, sanitizeBlocks, type BlockStrategy } from './blocks.ts'

export const BACKTEST_STORAGE_KEY = 'marketlens-backtest-v1'
export const DEFAULT_BACKTEST_BENCHMARK = 'SPY'
export const MAX_STRATEGY_NAME_LENGTH = 80
export const MAX_SCRIPT_LENGTH = 20_000
export const MAX_PARAMS = 20
export const MAX_STORED_ASSET_COSTS = 50
export const MAX_ASSET_COSTS = MAX_STORED_ASSET_COSTS
export const MAX_ASSET_COST_SHARE = 0.1

/**
 * Single source of truth for backtest request limits, matching `Assumptions` and
 * `BacktestRequest` in `backend/routers/backtest.py`.
 */
export const BACKTEST_LIMITS = {
  capital: { min: 100, max: 1e12 },
  fee: { min: 0, max: 0.05 },
  slippage: { min: 0, max: 0.05 },
  fixed_fee: { min: 0, max: 1e6 },
  max_leverage: { min: 0.1, max: 5 },
  borrow_rate: { min: 0, max: 1 },
  deposit: { min: 0, max: 1e9 },
  holdout: { min: 0, max: 0.8 },
  asset_costs: { min: 0, max: MAX_ASSET_COST_SHARE, maxEntries: MAX_TICKERS },
  params: { maxEntries: MAX_PARAMS },
  tickers: { min: 1, max: MAX_TICKERS },
  script: { maxLength: MAX_SCRIPT_LENGTH },
} as const

export type StrategyKind = 'script' | 'blocks'

/** The script a strategy was before it became blocks, with its parameter values. */
export interface KeptScript {
  script: string
  params: Record<string, number>
  /** Written by the blocks and only tuned by the user: a newer tuned one may take its place. */
  generated?: true
}

export interface Strategy {
  keptScript?: KeptScript | null
  /** The script that "Edit as script" wrote, to tell it from one the user wrote. */
  generatedScript?: string
  id: string
  name: string
  kind: StrategyKind
  script: string
  blocks: BlockStrategy | null
  params: Record<string, number>
}

export interface PersistedBacktestState {
  strategy: Strategy
  settings: BacktestSettings
  benchmark: string | null
  autoUpdate?: boolean | null
  dirty?: boolean
}

function clampFinite(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

export function sanitizeAssetCosts(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const clean: Record<string, number> = {}
  let count = 0
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_ASSET_COSTS) break
    const trimmed = key.trim()
    if (!trimmed) continue
    const canon = canonicalTicker(trimmed)
    if (!TICKER_RE.test(canon)) continue
    if (typeof value !== 'number' || !Number.isFinite(value)) continue
    if (value < 0 || value > MAX_ASSET_COST_SHARE) continue
    clean[canon] = Number(value.toFixed(6))
    count += 1
  }
  return clean
}

export function filterAssetCostsForTickers(
  costs: Readonly<Record<string, number>> | undefined,
  tickers: readonly string[]
): Record<string, number> {
  if (!costs) return {}
  const selected = new Set(tickers.map((t) => canonicalTicker(t)))
  const filtered: Record<string, number> = {}
  let count = 0
  for (const [ticker, share] of Object.entries(costs)) {
    if (count >= BACKTEST_LIMITS.asset_costs.maxEntries) break
    const canon = canonicalTicker(ticker)
    if (
      selected.has(canon) &&
      TICKER_RE.test(canon) &&
      typeof share === 'number' &&
      Number.isFinite(share) &&
      share >= BACKTEST_LIMITS.asset_costs.min &&
      share <= BACKTEST_LIMITS.asset_costs.max
    ) {
      filtered[canon] = share
      count += 1
    }
  }
  return filtered
}

export function sanitizeBacktestSettings(raw: unknown): BacktestSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_BACKTEST_SETTINGS, asset_costs: {} }
  const rec = raw as Record<string, unknown>
  const fill: FillTiming = rec.fill === 'same' ? 'same' : 'next'
  return {
    capital: clampFinite(
      rec.capital,
      BACKTEST_LIMITS.capital.min,
      BACKTEST_LIMITS.capital.max,
      DEFAULT_BACKTEST_SETTINGS.capital
    ),
    fee: clampFinite(
      rec.fee,
      BACKTEST_LIMITS.fee.min,
      BACKTEST_LIMITS.fee.max,
      DEFAULT_BACKTEST_SETTINGS.fee
    ),
    slippage: clampFinite(
      rec.slippage,
      BACKTEST_LIMITS.slippage.min,
      BACKTEST_LIMITS.slippage.max,
      DEFAULT_BACKTEST_SETTINGS.slippage
    ),
    fixed_fee: clampFinite(
      rec.fixed_fee,
      BACKTEST_LIMITS.fixed_fee.min,
      BACKTEST_LIMITS.fixed_fee.max,
      DEFAULT_BACKTEST_SETTINGS.fixed_fee
    ),
    asset_costs: sanitizeAssetCosts(rec.asset_costs),
    fill,
    max_leverage: clampFinite(
      rec.max_leverage,
      BACKTEST_LIMITS.max_leverage.min,
      BACKTEST_LIMITS.max_leverage.max,
      DEFAULT_BACKTEST_SETTINGS.max_leverage
    ),
    allow_short: typeof rec.allow_short === 'boolean' ? rec.allow_short : DEFAULT_BACKTEST_SETTINGS.allow_short,
    borrow_rate: clampFinite(
      rec.borrow_rate,
      BACKTEST_LIMITS.borrow_rate.min,
      BACKTEST_LIMITS.borrow_rate.max,
      DEFAULT_BACKTEST_SETTINGS.borrow_rate
    ),
    deposit: clampFinite(
      rec.deposit,
      BACKTEST_LIMITS.deposit.min,
      BACKTEST_LIMITS.deposit.max,
      DEFAULT_BACKTEST_SETTINGS.deposit
    ),
    holdout: clampFinite(
      rec.holdout,
      BACKTEST_LIMITS.holdout.min,
      BACKTEST_LIMITS.holdout.max,
      DEFAULT_BACKTEST_SETTINGS.holdout
    ),
  }
}

export function sanitizeParams(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const clean: Record<string, number> = {}
  let count = 0
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= BACKTEST_LIMITS.params.maxEntries) break
    const name = key.trim().slice(0, 80)
    if (!name) continue
    if (typeof value === 'number' && Number.isFinite(value)) {
      clean[name] = value
      count += 1
    }
  }
  return clean
}

export function sanitizeBenchmark(raw: unknown): string | null {
  if (raw === null) return null
  if (typeof raw !== 'string') return DEFAULT_BACKTEST_BENCHMARK
  const trimmed = raw.trim()
  if (!trimmed) return null
  const canon = canonicalTicker(trimmed)
  return TICKER_RE.test(canon) ? canon : DEFAULT_BACKTEST_BENCHMARK
}

export function sanitizeKeptScript(raw: unknown): KeptScript | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const rec = raw as Record<string, unknown>
  if (typeof rec.script !== 'string' || rec.script.length === 0) return null
  return {
    script: rec.script.slice(0, MAX_SCRIPT_LENGTH),
    params: sanitizeParams(rec.params),
    ...(rec.generated === true ? { generated: true as const } : {}),
  }
}

export function sanitizeStrategy(raw: unknown, fallback: Strategy): Strategy {
  if (!raw || typeof raw !== 'object') return { ...fallback, params: { ...fallback.params } }
  const rec = raw as Record<string, unknown>
  const id =
    typeof rec.id === 'string' && rec.id.trim()
      ? rec.id.trim().slice(0, 64)
      : fallback.id
  const name =
    typeof rec.name === 'string' && rec.name.trim()
      ? rec.name.trim().slice(0, MAX_STRATEGY_NAME_LENGTH)
      : fallback.name
  const rawKind: StrategyKind = rec.kind === 'blocks' ? 'blocks' : 'script'
  const blocks = rec.blocks !== undefined ? sanitizeBlocks(rec.blocks) : null
  const kind: StrategyKind = rawKind === 'blocks' && blocks !== null ? 'blocks' : 'script'
  const script =
    kind === 'blocks' && blocks !== null
      ? compileBlocks(blocks)
      : typeof rec.script === 'string'
        ? rec.script.slice(0, MAX_SCRIPT_LENGTH)
        : fallback.script
  const params = sanitizeParams(rec.params)
  const out: Strategy = { id, name, kind, script, blocks: kind === 'blocks' ? blocks : null, params }
  const kept = sanitizeKeptScript(rec.keptScript)
  if (kept) out.keptScript = kept
  if (typeof rec.generatedScript === 'string' && rec.generatedScript) {
    out.generatedScript = rec.generatedScript.slice(0, MAX_SCRIPT_LENGTH)
  }
  return out
}

export function parsePersistedBacktestState(
  raw: unknown,
  fallbackStrategy: Strategy
): PersistedBacktestState {
  if (!raw || typeof raw !== 'object') {
    return {
      strategy: { ...fallbackStrategy, params: { ...fallbackStrategy.params } },
      settings: { ...DEFAULT_BACKTEST_SETTINGS },
      benchmark: DEFAULT_BACKTEST_BENCHMARK,
      autoUpdate: null,
      dirty: false,
    }
  }
  const rec = raw as Record<string, unknown>
  const autoUpdate = typeof rec.autoUpdate === 'boolean' ? rec.autoUpdate : null
  const dirty = typeof rec.dirty === 'boolean' ? rec.dirty : false
  return {
    strategy: sanitizeStrategy(rec.strategy, fallbackStrategy),
    settings: sanitizeBacktestSettings(rec.settings),
    benchmark: sanitizeBenchmark(rec.benchmark),
    autoUpdate,
    dirty,
  }
}
