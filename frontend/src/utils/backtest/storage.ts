import {
  DEFAULT_BACKTEST_SETTINGS,
  type BacktestSettings,
  type FillTiming,
} from '../../api/backtestApi.ts'
import { canonicalTicker, TICKER_RE } from '../presets.ts'
import { compileBlocks, sanitizeBlocks, type BlockStrategy } from './blocks.ts'

export const BACKTEST_STORAGE_KEY = 'marketlens-backtest-v1'
export const DEFAULT_BACKTEST_BENCHMARK = 'SPY'
export const MAX_STRATEGY_NAME_LENGTH = 80
export const MAX_SCRIPT_LENGTH = 20_000

export type StrategyKind = 'script' | 'blocks'

export interface Strategy {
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
}

function clampFinite(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

export const MAX_ASSET_COSTS = 50
export const MAX_ASSET_COST_SHARE = 0.1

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
  for (const [ticker, share] of Object.entries(costs)) {
    const canon = canonicalTicker(ticker)
    if (
      selected.has(canon) &&
      TICKER_RE.test(canon) &&
      typeof share === 'number' &&
      Number.isFinite(share) &&
      share >= 0 &&
      share <= MAX_ASSET_COST_SHARE
    ) {
      filtered[canon] = share
    }
  }
  return filtered
}

export function sanitizeBacktestSettings(raw: unknown): BacktestSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_BACKTEST_SETTINGS, asset_costs: {} }
  const rec = raw as Record<string, unknown>
  const fill: FillTiming = rec.fill === 'same' ? 'same' : 'next'
  return {
    capital: clampFinite(rec.capital, 1, 1e12, DEFAULT_BACKTEST_SETTINGS.capital),
    fee: clampFinite(rec.fee, 0, 0.05, DEFAULT_BACKTEST_SETTINGS.fee),
    slippage: clampFinite(rec.slippage, 0, 0.05, DEFAULT_BACKTEST_SETTINGS.slippage),
    fixed_fee: clampFinite(rec.fixed_fee, 0, 1e6, DEFAULT_BACKTEST_SETTINGS.fixed_fee),
    asset_costs: sanitizeAssetCosts(rec.asset_costs),
    fill,
    max_leverage: clampFinite(rec.max_leverage, 0.1, 5, DEFAULT_BACKTEST_SETTINGS.max_leverage),
    allow_short: typeof rec.allow_short === 'boolean' ? rec.allow_short : DEFAULT_BACKTEST_SETTINGS.allow_short,
    borrow_rate: clampFinite(rec.borrow_rate, 0, 1, DEFAULT_BACKTEST_SETTINGS.borrow_rate),
    deposit: clampFinite(rec.deposit, 0, 1e9, DEFAULT_BACKTEST_SETTINGS.deposit),
    holdout: clampFinite(rec.holdout, 0, 0.8, DEFAULT_BACKTEST_SETTINGS.holdout),
  }
}

export function sanitizeParams(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const clean: Record<string, number> = {}
  let count = 0
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 20) break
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
  return { id, name, kind, script, blocks: kind === 'blocks' ? blocks : null, params }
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
    }
  }
  const rec = raw as Record<string, unknown>
  const autoUpdate = typeof rec.autoUpdate === 'boolean' ? rec.autoUpdate : null
  return {
    strategy: sanitizeStrategy(rec.strategy, fallbackStrategy),
    settings: sanitizeBacktestSettings(rec.settings),
    benchmark: sanitizeBenchmark(rec.benchmark),
    autoUpdate,
  }
}
