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
import type { HeatmapViewMode } from '../utils/heatmap.ts'
import { getKnownTickerName, MAX_TICKERS, PresetAsset, sanitizeTickers, TICKER_RE } from '../utils/presets.ts'
import { FocusPair, parseUrlState } from '../utils/urlState.ts'
import { DashboardView, DEFAULT_VIEW, isDashboardView } from '../utils/views.ts'

export type { FocusPair, DateRange, DatePreset, DatePresetMode, DashboardView }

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
}

export interface MarketStore extends PersistedSlice {
  heatmapClustered: boolean
  heatmapViewMode: HeatmapViewMode
  scannerMaxLag: number
  scannerShowNonSignificant: boolean

  addTicker: (ticker: string, name?: string) => void
  removeTicker: (ticker: string) => void
  replaceTickers: (assets: PresetAsset[]) => void
  clearTickers: () => void

  setDatePreset: (preset: DatePreset) => void
  setCustomDateRange: (range: DateRange) => void

  setWindow: (window: number) => void

  setFocusPair: (pair: FocusPair | null) => void
  selectPair: (pair: FocusPair) => void
  swapFocusPair: () => void

  setActiveView: (view: DashboardView) => void
  setThemeMode: (mode: ThemeMode) => void

  setHeatmapClustered: (clustered: boolean) => void
  setHeatmapViewMode: (mode: HeatmapViewMode) => void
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

function applyUrlOverrides(base: PersistedSlice): PersistedSlice {
  if (typeof window === 'undefined') return base
  const parsed = parseUrlState(window.location.search, todayIso())
  if (!parsed.hasParams) return base

  const selectedTickers = parsed.selectedTickers ?? base.selectedTickers
  const tickerNames = enrichNames(selectedTickers, base.tickerNames)

  let focusPair = parsed.focusPair !== undefined ? parsed.focusPair : base.focusPair
  if (focusPair && !isPairSelected(focusPair, selectedTickers)) focusPair = null

  return {
    ...base,
    selectedTickers,
    tickerNames,
    datePreset: parsed.datePreset ?? base.datePreset,
    customDateRange: parsed.customDateRange ?? base.customDateRange,
    window: parsed.window ?? base.window,
    focusPair,
    activeView: parsed.activeView ?? base.activeView,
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
})

export const useMarketStore = create<MarketStore>()(
  persist(
    (set) => ({
      ...initialPersisted,
      heatmapClustered: true,
      heatmapViewMode: 'corr',
      scannerMaxLag: 10,
      scannerShowNonSignificant: false,

      addTicker: (ticker, name) =>
        set((state) => {
          const clean = ticker.trim()
          if (!TICKER_RE.test(clean) || state.selectedTickers.includes(clean)) return state
          if (state.selectedTickers.length >= MAX_TICKERS) return state
          const resolvedName = name ?? getKnownTickerName(clean)
          return {
            selectedTickers: [...state.selectedTickers, clean],
            tickerNames: resolvedName
              ? { ...state.tickerNames, [clean]: resolvedName }
              : state.tickerNames,
          }
        }),

      removeTicker: (ticker) =>
        set((state) => {
          const { [ticker]: _removed, ...remainingNames } = state.tickerNames
          return {
            selectedTickers: state.selectedTickers.filter((t) => t !== ticker),
            tickerNames: remainingNames,
            focusPair:
              state.focusPair?.a === ticker || state.focusPair?.b === ticker
                ? null
                : state.focusPair,
          }
        }),

      replaceTickers: (assets) =>
        set(() => {
          const uniqueTickers: string[] = []
          const names: Record<string, string> = {}
          for (const item of assets) {
            const clean = item.ticker.trim()
            if (!TICKER_RE.test(clean) || uniqueTickers.includes(clean)) continue
            uniqueTickers.push(clean)
            const resolvedName = item.name || getKnownTickerName(clean)
            if (resolvedName) names[clean] = resolvedName
            if (uniqueTickers.length >= MAX_TICKERS) break
          }
          return {
            selectedTickers: uniqueTickers,
            tickerNames: names,
            focusPair: null,
          }
        }),

      clearTickers: () =>
        set({
          selectedTickers: [],
          tickerNames: {},
          focusPair: null,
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

      setHeatmapClustered: (heatmapClustered) => set({ heatmapClustered }),
      setHeatmapViewMode: (heatmapViewMode) => set({ heatmapViewMode }),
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
      }),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<PersistedSlice>
        const combined: PersistedSlice = {
          selectedTickers: Array.isArray(persisted.selectedTickers)
            ? sanitizeTickers(persisted.selectedTickers)
            : currentState.selectedTickers,
          tickerNames:
            persisted.tickerNames && typeof persisted.tickerNames === 'object'
              ? persisted.tickerNames
              : currentState.tickerNames,
          datePreset: persisted.datePreset ?? currentState.datePreset,
          customDateRange: persisted.customDateRange ?? currentState.customDateRange,
          window: typeof persisted.window === 'number' ? persisted.window : currentState.window,
          focusPair: persisted.focusPair ?? currentState.focusPair,
          activeView: isDashboardView(persisted.activeView)
            ? persisted.activeView
            : currentState.activeView,
          themeMode: persisted.themeMode ?? currentState.themeMode,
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
