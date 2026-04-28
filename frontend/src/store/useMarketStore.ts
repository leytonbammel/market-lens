import { create } from 'zustand'

export interface FocusPair {
  a: string
  b: string
}

export interface DateRange {
  start: string
  end: string
}

interface MarketStore {
  selectedTickers: string[]
  tickerNames: Record<string, string>
  addTicker: (ticker: string, name?: string) => void
  removeTicker: (ticker: string) => void

  dateRange: DateRange
  setDateRange: (range: DateRange) => void

  window: number
  setWindow: (window: number) => void

  focusPair: FocusPair | null
  setFocusPair: (pair: FocusPair | null) => void
}

const today = new Date().toISOString().split('T')[0]
const twoYearsAgo = new Date(Date.now() - 2 * 365 * 24 * 60 * 60 * 1000)
  .toISOString()
  .split('T')[0]

export const useMarketStore = create<MarketStore>((set) => ({
  selectedTickers: [],
  tickerNames: {},

  addTicker: (ticker, name) =>
    set((state) => {
      if (state.selectedTickers.includes(ticker)) return state
      return {
        selectedTickers: [...state.selectedTickers, ticker],
        tickerNames: name
          ? { ...state.tickerNames, [ticker]: name }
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

  dateRange: { start: twoYearsAgo, end: today },
  setDateRange: (range) => set({ dateRange: range }),

  window: 90,
  setWindow: (window) => set({ window }),

  focusPair: null,
  setFocusPair: (pair) => set({ focusPair: pair }),
}))
