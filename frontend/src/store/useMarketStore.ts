import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import {
  DatePreset,
  DatePresetMode,
  DateRange,
  resolveDateRange,
  resolvePresetRange,
  todayIso,
} from '../utils/dates.ts'
import { isBaseCurrency } from '../utils/currency.ts'
import type { HeatmapViewMode } from '../utils/heatmap.ts'
import {
  DEFAULT_PORTFOLIO_BENCHMARK,
  roundWeight,
  type AppliedWeightPreset,
} from '../utils/portfolio.ts'
import { canonicalTicker, getKnownTickerName, MAX_TICKERS, PresetAsset, sanitizeTickers, TICKER_RE } from '../utils/presets.ts'
import { isRiskFreeChoice, type RiskFreeChoice } from '../utils/riskFree.ts'
import {
  DEFAULT_REGIME,
  DEFAULT_STRESS_BENCHMARK,
  isHeatmapRegime,
  type HeatmapRegime,
} from '../utils/stress.ts'
import { FocusPair, parseUrlState } from '../utils/urlState.ts'
import { DashboardView, DEFAULT_VIEW, isDashboardView } from '../utils/views.ts'

export type { FocusPair, DateRange, DatePreset, DatePresetMode, DashboardView, HeatmapRegime }

export type ThemeMode = 'system' | 'dark' | 'light'

interface PersistedSlice {
  selectedTickers: string[]
  tickerNames: Record<string, string>
  datePreset: DatePresetMode
  customDateRange: DateRange
  window: number
  focusPair: FocusPair | null
  activeView: DashboardView
  themeMode: ThemeMode
  portfolioWeights: Record<string, number>
  heatmapRegime: HeatmapRegime
  stressBenchmark: string
  portfolioBenchmark: string
  /** Prices are converted to it; null shows them as quoted. */
  baseCurrency: string | null
  /** What Sharpe ratios are measured against; null is a rate of 0. */
  riskFree: RiskFreeChoice | null
}

export interface MarketStore extends PersistedSlice {
  heatmapClustered: boolean
  heatmapViewMode: HeatmapViewMode
  scannerMaxLag: number
  scannerShowNonSignificant: boolean
  appliedWeightPreset: AppliedWeightPreset | null

  addTicker: (ticker: string, name?: string) => void
  removeTicker: (ticker: string) => void
  replaceTickers: (assets: PresetAsset[], weights?: Record<string, number>) => void
  setTickerName: (ticker: string, name: string) => void
  clearTickers: () => void

  setDatePreset: (preset: DatePreset) => void
  setCustomDateRange: (range: DateRange) => void

  setWindow: (window: number) => void

  setFocusPair: (pair: FocusPair | null) => void
  selectPair: (pair: FocusPair) => void
  swapFocusPair: () => void

  setActiveView: (view: DashboardView) => void
  setThemeMode: (mode: ThemeMode) => void

  setPortfolioWeights: (weights: Record<string, number>) => void
  resetPortfolioWeights: () => void
  setPortfolioBenchmark: (benchmark: string) => void
  setBaseCurrency: (base: string | null) => void
  setRiskFree: (choice: RiskFreeChoice | null) => void
  setAppliedWeightPreset: (preset: AppliedWeightPreset | null) => void

  setHeatmapClustered: (clustered: boolean) => void
  setHeatmapViewMode: (mode: HeatmapViewMode) => void
  setHeatmapRegime: (regime: HeatmapRegime) => void
  setStressBenchmark: (benchmark: string) => void
  setScannerMaxLag: (maxLag: number) => void
  setScannerShowNonSignificant: (show: boolean) => void
}

const STORAGE_KEY = 'marketlens-state-v1'

function defaultCustomRange(): DateRange {
  return resolvePresetRange('2Y', todayIso())
}

function enrichNames(
  tickers: string[],
  existing: Record<string, string>
): Record<string, string> {
  const next: Record<string, string> = {}
  for (const ticker of tickers) {
    const known = existing[ticker] ?? getKnownTickerName(ticker)
    if (known) next[ticker] = known
  }
  return next
}

function isPairSelected(pair: FocusPair, tickers: string[]): boolean {
  return tickers.includes(pair.a) && tickers.includes(pair.b)
}

/** Entries under one spelling per ticker; one already spelled that way wins. */
function canonicalEntries(raw: unknown): [string, unknown][] {
  if (!raw || typeof raw !== 'object') return []
  const map = raw as Record<string, unknown>
  return Object.entries(map).map(([ticker, value]) => {
    const clean = canonicalTicker(ticker)
    return [clean, Object.prototype.hasOwnProperty.call(map, clean) ? map[clean] : value]
  })
}

function sanitizeNames(raw: unknown): Record<string, string> {
  return Object.fromEntries(
    canonicalEntries(raw).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  )
}

function sanitizePair(raw: unknown): FocusPair | null {
  const { a, b } = (raw ?? {}) as Partial<Record<keyof FocusPair, unknown>>
  if (typeof a !== 'string' || typeof b !== 'string') return null
  const pair = { a: canonicalTicker(a), b: canonicalTicker(b) }
  return pair.a === pair.b ? null : pair
}

function sanitizeWeightsMap(
  raw: unknown,
  tickers: readonly string[]
): Record<string, number> {
  const allowed = new Set(tickers)
  const clean: Record<string, number> = {}
  for (const [ticker, val] of canonicalEntries(raw)) {
    if (!allowed.has(ticker)) continue
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      clean[ticker] = roundWeight(val, 4)
    }
  }
  return clean
}

/** A stored ticker in its usual spelling, or the fallback if it is not one. */
function sanitizeBenchmark(raw: unknown, fallback: string): string {
  const clean = typeof raw === 'string' ? canonicalTicker(raw) : ''
  return TICKER_RE.test(clean) ? clean : fallback
}

function applyUrlOverrides(base: PersistedSlice): PersistedSlice {
  if (typeof window === 'undefined') return base
  const parsed = parseUrlState(window.location.search, todayIso())
  if (!parsed.hasParams) return base

  const selectedTickers = parsed.selectedTickers ?? base.selectedTickers
  const tickerNames = enrichNames(selectedTickers, base.tickerNames)

  let focusPair = parsed.focusPair !== undefined ? parsed.focusPair : base.focusPair
  if (focusPair && !isPairSelected(focusPair, selectedTickers)) focusPair = null

  let portfolioWeights = sanitizeWeightsMap(base.portfolioWeights, selectedTickers)
  if (parsed.portfolioWeights !== undefined) {
    portfolioWeights = sanitizeWeightsMap(parsed.portfolioWeights, selectedTickers)
  } else if (
    parsed.portfolioWeightsList &&
    parsed.portfolioWeightsList.length === selectedTickers.length
  ) {
    const mapped: Record<string, number> = {}
    for (let i = 0; i < selectedTickers.length; i += 1) {
      mapped[selectedTickers[i]] = parsed.portfolioWeightsList[i]
    }
    portfolioWeights = mapped
  }

  return {
    ...base,
    selectedTickers,
    tickerNames,
    datePreset: parsed.datePreset ?? base.datePreset,
    customDateRange: parsed.customDateRange ?? base.customDateRange,
    window: parsed.window ?? base.window,
    focusPair,
    activeView: parsed.activeView ?? base.activeView,
    portfolioWeights,
    heatmapRegime: parsed.heatmapRegime ?? base.heatmapRegime,
    stressBenchmark: parsed.stressBenchmark ?? base.stressBenchmark,
    portfolioBenchmark: parsed.portfolioBenchmark ?? base.portfolioBenchmark,
    baseCurrency: parsed.baseCurrency !== undefined ? parsed.baseCurrency : base.baseCurrency,
    riskFree: parsed.riskFree !== undefined ? parsed.riskFree : base.riskFree,
  }
}

const initialPersisted: PersistedSlice = applyUrlOverrides({
  selectedTickers: [],
  tickerNames: {},
  datePreset: '2Y',
  customDateRange: defaultCustomRange(),
  window: 90,
  focusPair: null,
  activeView: DEFAULT_VIEW,
  themeMode: 'system',
  portfolioWeights: {},
  heatmapRegime: DEFAULT_REGIME,
  stressBenchmark: DEFAULT_STRESS_BENCHMARK,
  portfolioBenchmark: DEFAULT_PORTFOLIO_BENCHMARK,
  baseCurrency: null,
  riskFree: null,
})

export const useMarketStore = create<MarketStore>()(
  persist(
    (set) => ({
      ...initialPersisted,
      heatmapClustered: true,
      heatmapViewMode: 'corr',
      scannerMaxLag: 10,
      scannerShowNonSignificant: false,
      appliedWeightPreset: null,

      addTicker: (ticker, name) =>
        set((state) => {
          const clean = canonicalTicker(ticker)
          if (!TICKER_RE.test(clean) || state.selectedTickers.includes(clean)) return state
          if (state.selectedTickers.length >= MAX_TICKERS) return state
          const resolvedName = name ?? getKnownTickerName(clean)
          return {
            selectedTickers: [...state.selectedTickers, clean],
            tickerNames: resolvedName
              ? { ...state.tickerNames, [clean]: resolvedName }
              : state.tickerNames,
            appliedWeightPreset: null,
          }
        }),

      removeTicker: (ticker) =>
        set((state) => {
          const { [ticker]: _removed, ...remainingNames } = state.tickerNames
          const { [ticker]: _removedWeight, ...remainingWeights } = state.portfolioWeights
          return {
            selectedTickers: state.selectedTickers.filter((t) => t !== ticker),
            tickerNames: remainingNames,
            portfolioWeights: remainingWeights,
            focusPair:
              state.focusPair?.a === ticker || state.focusPair?.b === ticker
                ? null
                : state.focusPair,
            appliedWeightPreset: null,
          }
        }),

      replaceTickers: (assets, weights) =>
        set(() => {
          const uniqueTickers: string[] = []
          const names: Record<string, string> = {}
          for (const item of assets) {
            const clean = canonicalTicker(item.ticker)
            if (!TICKER_RE.test(clean) || uniqueTickers.includes(clean)) continue
            uniqueTickers.push(clean)
            const resolvedName = item.name || getKnownTickerName(clean)
            if (resolvedName) names[clean] = resolvedName
            if (uniqueTickers.length >= MAX_TICKERS) break
          }
          return {
            selectedTickers: uniqueTickers,
            tickerNames: names,
            portfolioWeights: weights ? sanitizeWeightsMap(weights, uniqueTickers) : {},
            focusPair: null,
            appliedWeightPreset: null,
          }
        }),

      setTickerName: (ticker, name) =>
        set((state) =>
          state.selectedTickers.includes(ticker)
            ? { tickerNames: { ...state.tickerNames, [ticker]: name } }
            : state
        ),

      clearTickers: () =>
        set({
          selectedTickers: [],
          tickerNames: {},
          portfolioWeights: {},
          focusPair: null,
          appliedWeightPreset: null,
        }),

      setDatePreset: (preset) =>
        set({
          datePreset: preset,
          customDateRange: resolvePresetRange(preset, todayIso()),
        }),

      setCustomDateRange: (range) =>
        set({
          datePreset: 'custom',
          customDateRange: range,
        }),

      setWindow: (window) => set({ window }),

      // Sets the active pair without changing the current view.
      setFocusPair: (focusPair) =>
        set((state) => {
          if (focusPair === null) return { focusPair: null }
          if (focusPair.a === focusPair.b || !isPairSelected(focusPair, state.selectedTickers)) {
            return state
          }
          return { focusPair }
        }),

      // Selects a pair and switches focus to the Pair view.
      selectPair: (focusPair) =>
        set((state) => {
          if (focusPair.a === focusPair.b || !isPairSelected(focusPair, state.selectedTickers)) {
            return state
          }
          return { focusPair, activeView: 'pair' }
        }),

      swapFocusPair: () =>
        set((state) =>
          state.focusPair
            ? { focusPair: { a: state.focusPair.b, b: state.focusPair.a } }
            : state
        ),

      setActiveView: (activeView) => set({ activeView }),

      setThemeMode: (themeMode) => set({ themeMode }),

      setPortfolioWeights: (weights) =>
        set((state) => ({
          portfolioWeights: sanitizeWeightsMap(weights, state.selectedTickers),
          appliedWeightPreset: null,
        })),

      resetPortfolioWeights: () => set({ portfolioWeights: {}, appliedWeightPreset: null }),

      setPortfolioBenchmark: (benchmark) =>
        set((state) => ({
          portfolioBenchmark: sanitizeBenchmark(benchmark, state.portfolioBenchmark),
        })),

      setBaseCurrency: (base) => set({ baseCurrency: isBaseCurrency(base) ? base : null }),

      setRiskFree: (choice) => set({ riskFree: isRiskFreeChoice(choice) ? choice : null }),

      setAppliedWeightPreset: (appliedWeightPreset) => set({ appliedWeightPreset }),

      setHeatmapClustered: (heatmapClustered) => set({ heatmapClustered }),
      setHeatmapViewMode: (heatmapViewMode) => set({ heatmapViewMode }),
      setHeatmapRegime: (heatmapRegime) => set({ heatmapRegime }),
      setStressBenchmark: (benchmark) => {
        const clean = canonicalTicker(benchmark)
        if (!clean || !TICKER_RE.test(clean)) return
        set({ stressBenchmark: clean })
      },
      setScannerMaxLag: (scannerMaxLag) => set({ scannerMaxLag }),
      setScannerShowNonSignificant: (scannerShowNonSignificant) =>
        set({ scannerShowNonSignificant }),
    }),
    {
      name: STORAGE_KEY,
      partialize: (state): PersistedSlice => ({
        selectedTickers: state.selectedTickers,
        tickerNames: state.tickerNames,
        datePreset: state.datePreset,
        customDateRange: state.customDateRange,
        window: state.window,
        focusPair: state.focusPair,
        activeView: state.activeView,
        themeMode: state.themeMode,
        portfolioWeights: state.portfolioWeights,
        heatmapRegime: state.heatmapRegime,
        stressBenchmark: state.stressBenchmark,
        portfolioBenchmark: state.portfolioBenchmark,
        baseCurrency: state.baseCurrency,
        riskFree: state.riskFree,
      }),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<PersistedSlice>
        const selectedTickers = Array.isArray(persisted.selectedTickers)
          ? sanitizeTickers(persisted.selectedTickers)
          : currentState.selectedTickers
        const combined: PersistedSlice = {
          selectedTickers,
          tickerNames:
            persisted.tickerNames && typeof persisted.tickerNames === 'object'
              ? sanitizeNames(persisted.tickerNames)
              : currentState.tickerNames,
          datePreset: persisted.datePreset ?? currentState.datePreset,
          customDateRange: persisted.customDateRange ?? currentState.customDateRange,
          window: typeof persisted.window === 'number' ? persisted.window : currentState.window,
          focusPair: sanitizePair(persisted.focusPair) ?? currentState.focusPair,
          activeView: isDashboardView(persisted.activeView)
            ? persisted.activeView
            : currentState.activeView,
          themeMode: persisted.themeMode ?? currentState.themeMode,
          portfolioWeights: sanitizeWeightsMap(persisted.portfolioWeights, selectedTickers),
          heatmapRegime: isHeatmapRegime(persisted.heatmapRegime)
            ? persisted.heatmapRegime
            : currentState.heatmapRegime,
          stressBenchmark: sanitizeBenchmark(
            persisted.stressBenchmark,
            currentState.stressBenchmark
          ),
          portfolioBenchmark: sanitizeBenchmark(
            persisted.portfolioBenchmark,
            currentState.portfolioBenchmark
          ),
          baseCurrency: isBaseCurrency(persisted.baseCurrency) ? persisted.baseCurrency : null,
          riskFree: isRiskFreeChoice(persisted.riskFree) ? persisted.riskFree : null,
        }
        if (combined.focusPair && !isPairSelected(combined.focusPair, combined.selectedTickers)) {
          combined.focusPair = null
        }
        const resolved = applyUrlOverrides(combined)
        return {
          ...currentState,
          ...resolved,
        }
      },
    }
  )
)

export function useResolvedDateRange(): DateRange {
  const datePreset = useMarketStore((s) => s.datePreset)
  const customDateRange = useMarketStore((s) => s.customDateRange)
  return resolveDateRange(datePreset, customDateRange, todayIso())
}
