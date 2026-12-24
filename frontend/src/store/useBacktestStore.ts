import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import {
  DEFAULT_BACKTEST_SETTINGS,
  type BacktestSettings,
} from '../api/backtestApi.ts'
import {
  BACKTEST_STORAGE_KEY,
  DEFAULT_BACKTEST_BENCHMARK,
  MAX_SCRIPT_LENGTH,
  MAX_STRATEGY_NAME_LENGTH,
  parsePersistedBacktestState,
  sanitizeBacktestSettings,
  sanitizeBenchmark,
  type PersistedBacktestState,
  type Strategy,
} from '../utils/backtest/storage.ts'
import {
  getDefaultTemplate,
  type BacktestTemplate,
} from '../utils/backtest/templates.ts'

export interface BacktestNeeds {
  series: string[]
  lookbackDays: number
}

export interface BacktestState {
  strategy: Strategy
  settings: BacktestSettings
  benchmark: string | null
  needs: BacktestNeeds
  setStrategy: (strategy: Strategy) => void
  setScript: (script: string) => void
  setStrategyName: (name: string) => void
  setParam: (name: string, value: number) => void
  resetParams: () => void
  applyTemplate: (template: BacktestTemplate) => void
  updateSettings: (patch: Partial<BacktestSettings>) => void
  resetSettings: () => void
  setBenchmark: (ticker: string | null) => void
  setNeeds: (needs: BacktestNeeds) => void
}

function createInitialStrategy(): Strategy {
  const tpl = getDefaultTemplate()
  return {
    id: tpl.id,
    name: tpl.name,
    kind: 'script',
    script: tpl.script,
    blocks: null,
    params: {},
  }
}

const EMPTY_NEEDS: BacktestNeeds = { series: [], lookbackDays: 0 }

export const useBacktestStore = create<BacktestState>()(
  persist(
    (set) => ({
      strategy: createInitialStrategy(),
      settings: { ...DEFAULT_BACKTEST_SETTINGS },
      benchmark: DEFAULT_BACKTEST_BENCHMARK,
      needs: EMPTY_NEEDS,

      setStrategy: (strategy) => set({ strategy }),

      setScript: (script) =>
        set((state) => ({
          strategy: {
            ...state.strategy,
            kind: 'script',
            script: script.slice(0, MAX_SCRIPT_LENGTH),
          },
        })),

      setStrategyName: (name) =>
        set((state) => ({
          strategy: {
            ...state.strategy,
            name: name.slice(0, MAX_STRATEGY_NAME_LENGTH),
          },
        })),

      setParam: (name, value) =>
        set((state) => {
          if (!Number.isFinite(value)) return state
          return {
            strategy: {
              ...state.strategy,
              params: {
                ...state.strategy.params,
                [name]: value,
              },
            },
          }
        }),

      resetParams: () =>
        set((state) => ({
          strategy: {
            ...state.strategy,
            params: {},
          },
        })),

      applyTemplate: (template) =>
        set((state) => ({
          strategy: {
            id: template.id,
            name: template.name,
            kind: 'script',
            script: template.script,
            blocks: null,
            params: {},
          },
          settings: template.settings
            ? sanitizeBacktestSettings({ ...state.settings, ...template.settings })
            : state.settings,
        })),

      updateSettings: (patch) =>
        set((state) => ({
          settings: sanitizeBacktestSettings({ ...state.settings, ...patch }),
        })),

      resetSettings: () =>
        set({
          settings: { ...DEFAULT_BACKTEST_SETTINGS },
          benchmark: DEFAULT_BACKTEST_BENCHMARK,
        }),

      setBenchmark: (ticker) =>
        set({
          benchmark: sanitizeBenchmark(ticker),
        }),

      setNeeds: (needs) =>
        set((state) => {
          const sameDays = state.needs.lookbackDays === needs.lookbackDays
          const sameSeries =
            state.needs.series.length === needs.series.length &&
            state.needs.series.every((s, idx) => s === needs.series[idx])
          if (sameDays && sameSeries) return state
          return { needs }
        }),
    }),
    {
      name: BACKTEST_STORAGE_KEY,
      partialize: (state): PersistedBacktestState => ({
        strategy: state.strategy,
        settings: state.settings,
        benchmark: state.benchmark,
      }),
      merge: (persisted, current) => {
        const clean = parsePersistedBacktestState(persisted, createInitialStrategy())
        return {
          ...current,
          strategy: clean.strategy,
          settings: clean.settings,
          benchmark: clean.benchmark,
          needs: EMPTY_NEEDS,
        }
      },
    }
  )
)
