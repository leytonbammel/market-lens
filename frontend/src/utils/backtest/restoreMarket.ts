import type { ReplacedMarketUndo } from '../../store/useBacktestStore.ts'
import type { BacktestRunHistoryItem } from '../../store/useBacktestRunStore.ts'
import type { MarketStore } from '../../store/useMarketStore.ts'
import { getKnownTickerName, isCsvTicker } from '../presets.ts'

export function sameTickerList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((t, i) => t === b[i])
}

/** Snapshot the current market state so a single Undo can restore it exactly. */
export function captureMarketUndo(market: MarketStore): ReplacedMarketUndo {
  return {
    selectedTickers: [...market.selectedTickers],
    tickerNames: { ...market.tickerNames },
    portfolioWeights: { ...market.portfolioWeights },
    focusPair: market.focusPair ? { ...market.focusPair } : null,
    appliedWeightPreset: market.appliedWeightPreset ? { ...market.appliedWeightPreset } : null,
    datePreset: market.datePreset,
    customDateRange: { ...market.customDateRange },
    baseCurrency: market.baseCurrency,
  }
}

/**
 * Restore assets, dates and base currency from a run history item.
 * - Uses the request's original tickers and dates (falling back to response fields for older items).
 * - Leaves assets, weights, focus pair and weight preset untouched when the asset list matches.
 * - When assets differ, preserves weights of assets that stay and never saves a ticker as its own name.
 */
export function restoreMarketFromRun(
  item: Pick<
    BacktestRunHistoryItem,
    'tickers' | 'requestedTickers' | 'start' | 'end' | 'requestedStart' | 'requestedEnd' | 'baseCurrency'
  >,
  market: MarketStore,
  uploadedTickers: ReadonlySet<string> | null = null
): { goneAssets: string[] } {
  const targetTickers = item.requestedTickers ?? item.tickers
  const goneAssets = targetTickers.filter(
    (t) => isCsvTicker(t) && uploadedTickers !== null && !uploadedTickers.has(t)
  )
  const restorableTickers = targetTickers.filter((t) => !goneAssets.includes(t))

  if (restorableTickers.length > 0 && !sameTickerList(market.selectedTickers, restorableTickers)) {
    market.replaceTickers(
      restorableTickers.map((t) => ({
        ticker: t,
        name: market.tickerNames[t] ?? getKnownTickerName(t) ?? '',
      })),
      market.portfolioWeights
    )
  }

  const targetStart = item.requestedStart ?? item.start
  const targetEnd = item.requestedEnd ?? item.end
  if (targetStart && targetEnd) {
    market.setCustomDateRange({ start: targetStart, end: targetEnd })
  }
  market.setBaseCurrency(item.baseCurrency)

  return { goneAssets }
}

/** Undo a prior Restore by restoring assets, weights, focus pair, weight preset, dates and base currency. */
export function undoRestoredMarket(prev: ReplacedMarketUndo, market: MarketStore): void {
  if (!sameTickerList(market.selectedTickers, prev.selectedTickers)) {
    market.replaceTickers(
      prev.selectedTickers.map((t) => ({
        ticker: t,
        name: prev.tickerNames[t] ?? getKnownTickerName(t) ?? '',
      })),
      prev.portfolioWeights
    )
  } else {
    market.setPortfolioWeights(prev.portfolioWeights)
  }
  market.setFocusPair(prev.focusPair)
  market.setAppliedWeightPreset(prev.appliedWeightPreset)
  if (prev.datePreset === 'custom') {
    market.setCustomDateRange(prev.customDateRange)
  } else {
    market.setDatePreset(prev.datePreset)
  }
  market.setBaseCurrency(prev.baseCurrency)
}
