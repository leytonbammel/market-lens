import type { WeightPresetResponse } from '../../api/marketApi.ts'
import { formatPortfolioDate, type PresetSampleStatus } from '../portfolio.ts'
import { compileBlocks, type BlockStrategy } from './blocks.ts'
import type { Strategy } from './storage.ts'
import { buildOwnWeightsBlocks } from './templates.ts'

export const PORTFOLIO_WEIGHTS_STRATEGY_NAME = 'Portfolio weights'
export const PORTFOLIO_WEIGHTS_UNDO_LABEL = 'Loaded weights from Portfolio'

const TARGET_TENTHS = 1000
const REMAINDER_TIE_EPS = 1e-10

/**
 * Convert non-negative asset weights to one-decimal percentages summing to
 * exactly 100.0 using the largest-remainder method (ties broken by input order),
 * dropping assets that end at 0.0%. Returns null when no weight is positive or
 * any value is negative or non-finite.
 */
export function weightsToPercentages(
  tickers: readonly string[],
  weights: readonly number[] | Readonly<Record<string, number>>
): Record<string, number> | null {
  if (tickers.length === 0) return null

  const raw: number[] = []
  if (Array.isArray(weights)) {
    if (weights.length !== tickers.length) return null
    for (let i = 0; i < tickers.length; i += 1) {
      const value = weights[i]
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
      raw.push(value)
    }
  } else {
    const map = weights as Readonly<Record<string, number>>
    for (let i = 0; i < tickers.length; i += 1) {
      const ticker = tickers[i]
      const value = Object.prototype.hasOwnProperty.call(map, ticker) ? map[ticker] : 0
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
      raw.push(value)
    }
  }

  let total = 0
  for (const value of raw) total += value
  if (!Number.isFinite(total) || total <= 0) return null

  const items = tickers.map((ticker, index) => {
    const exact = (raw[index] / total) * TARGET_TENTHS
    const floor = Math.floor(exact)
    return { ticker, index, tenths: floor, rem: exact - floor }
  })

  const floorSum = items.reduce((sum, item) => sum + item.tenths, 0)
  const deficit = TARGET_TENTHS - floorSum

  if (deficit > 0) {
    const ranked = [...items].sort((a, b) => {
      if (Math.abs(b.rem - a.rem) > REMAINDER_TIE_EPS) return b.rem - a.rem
      return a.index - b.index
    })
    for (let i = 0; i < deficit && i < ranked.length; i += 1) {
      ranked[i].tenths += 1
    }
  }

  const result: Record<string, number> = {}
  for (const item of items) {
    if (item.tenths > 0) {
      result[item.ticker] = item.tenths / 10
    }
  }

  return Object.keys(result).length > 0 ? result : null
}

/** Build the own-weights block strategy (rebalanced monthly) sharing the template shape. */
export function buildPortfolioWeightBlocks(
  percentages: Readonly<Record<string, number>>
): BlockStrategy {
  return buildOwnWeightsBlocks(percentages)
}

/** Build the unsaved Backtest Strategy draft loaded from Portfolio weights. */
export function buildPortfolioWeightStrategy(
  percentages: Readonly<Record<string, number>>
): Strategy {
  const blocks = buildPortfolioWeightBlocks(percentages)
  return {
    id: 'own-weights',
    name: PORTFOLIO_WEIGHTS_STRATEGY_NAME,
    kind: 'blocks',
    script: compileBlocks(blocks),
    blocks,
    params: {},
  }
}

const BASE_BACKTEST_NOTE = 'Opens these weights as a strategy, reset to them each month.'

/** Small note next to "Test in Backtest", noting in-sample fit when a price-fitted preset is active. */
export function formatPortfolioBacktestNote(
  activePreset: Pick<WeightPresetResponse, 'start' | 'end' | 'frequency'> | null,
  presetSampleStatus: PresetSampleStatus | null
): string {
  if (!activePreset) return BASE_BACKTEST_NOTE

  const start = activePreset.start
    ? formatPortfolioDate(activePreset.start, activePreset.frequency)
    : ''
  const end = activePreset.end
    ? formatPortfolioDate(activePreset.end, activePreset.frequency)
    : ''
  const span = start && end ? `${start} to ${end}` : ''

  if (presetSampleStatus === 'partly_in_sample') {
    return span
      ? `${BASE_BACKTEST_NOTE} They were fitted to prices from part of this range (${span}), so a test overlapping those dates flatters them.`
      : `${BASE_BACKTEST_NOTE} They were fitted to prices from part of this range, so a test overlapping those dates flatters them.`
  }

  if (presetSampleStatus === 'other_range') {
    return span
      ? `${BASE_BACKTEST_NOTE} They were fitted to prices from ${span}, so a test overlapping those dates flatters them.`
      : `${BASE_BACKTEST_NOTE} They were fitted to prices from another range, so a test overlapping those dates flatters them.`
  }

  return `${BASE_BACKTEST_NOTE} They were fitted to prices from this range, so a test over the same range flatters them.`
}
