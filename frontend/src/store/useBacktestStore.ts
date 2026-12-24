import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import {
  DEFAULT_BACKTEST_SETTINGS,
  type BacktestSettings,
} from '../api/backtestApi.ts'
import {
  applyBlockParamValue,
  compileBlocks,
  compileBlocksWithMap,
  type BlockStrategy,
} from '../utils/backtest/blocks.ts'
import { createDefaultBlockStrategy } from '../utils/backtest/blocksMeta.ts'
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
  getTemplateById,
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
  detachedBlocksUndo: BlockStrategy | null
  setStrategy: (strategy: Strategy) => void
  setScript: (script: string) => void
  setBlocks: (blocks: BlockStrategy) => void
  convertBlocksToScript: () => void
  restoreBlocksFromUndo: () => void
  switchToNewBlocks: () => void
  setStrategyName: (name: string) => void
  setParam: (name: string, value: number) => void
  resetParams: () => void
  applyTemplate: (template: BacktestTemplate) => void
  updateSettings: (patch: Partial<BacktestSettings>) => void
  resetSettings: () => void
  setBenchmark: (ticker: string | null) => void
  setNeeds: (needs: BacktestNeeds) => void
}

function cloneBlocks(blocks: BlockStrategy): BlockStrategy {
  return JSON.parse(JSON.stringify(blocks)) as BlockStrategy
}

function createInitialStrategy(): Strategy {
  const tpl = getDefaultTemplate()
  const blocks = tpl.blocks ? cloneBlocks(tpl.blocks) : createDefaultBlockStrategy()
  return {
    id: tpl.id,
    name: tpl.name,
    kind: 'blocks',
    script: compileBlocks(blocks),
    blocks,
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
      detachedBlocksUndo: null,

      setStrategy: (strategy) => set({ strategy, detachedBlocksUndo: null }),

      setScript: (script) =>
        set((state) => ({
          strategy: {
            ...state.strategy,
            kind: 'script',
            blocks: null,
            script: script.slice(0, MAX_SCRIPT_LENGTH),
          },
        })),

      setBlocks: (blocks) =>
        set((state) => ({
          strategy: {
            ...state.strategy,
            kind: 'blocks',
            blocks,
            script: compileBlocks(blocks),
            params: {},
          },
          detachedBlocksUndo: null,
        })),

      convertBlocksToScript: () =>
        set((state) => {
          if (state.strategy.kind !== 'blocks' || !state.strategy.blocks) return state
          const snapshot = cloneBlocks(state.strategy.blocks)
          return {
            detachedBlocksUndo: snapshot,
            strategy: {
              ...state.strategy,
              kind: 'script',
              blocks: null,
              script: compileBlocks(snapshot),
              params: {},
            },
          }
        }),

      restoreBlocksFromUndo: () =>
        set((state) => {
          if (!state.detachedBlocksUndo) return state
          const restored = cloneBlocks(state.detachedBlocksUndo)
          return {
            detachedBlocksUndo: null,
            strategy: {
              ...state.strategy,
              kind: 'blocks',
              blocks: restored,
              script: compileBlocks(restored),
              params: {},
            },
          }
        }),

      switchToNewBlocks: () =>
        set((state) => {
          const fresh = createDefaultBlockStrategy()
          return {
            detachedBlocksUndo: null,
            strategy: {
              ...state.strategy,
              id: 'custom-blocks',
              kind: 'blocks',
              blocks: fresh,
              script: compileBlocks(fresh),
              params: {},
            },
          }
        }),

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
          if (state.strategy.kind === 'blocks' && state.strategy.blocks) {
            const compiled = compileBlocksWithMap(state.strategy.blocks)
            const target = compiled.paramMap[name]
            if (target) {
              const nextBlocks = applyBlockParamValue(state.strategy.blocks, target, value)
              return {
                strategy: {
                  ...state.strategy,
                  blocks: nextBlocks,
                  script: compileBlocks(nextBlocks),
                  params: {
                    ...state.strategy.params,
                    [name]: value,
                  },
                },
              }
            }
          }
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
        set((state) => {
          if (state.strategy.kind === 'blocks') {
            const tpl = getTemplateById(state.strategy.id)
            if (tpl?.blocks) {
              const restored = cloneBlocks(tpl.blocks)
              return {
                strategy: {
                  ...state.strategy,
                  blocks: restored,
                  script: compileBlocks(restored),
                  params: {},
                },
              }
            }
          }
          return {
            strategy: {
              ...state.strategy,
              params: {},
            },
          }
        }),

      applyTemplate: (template) =>
        set((state) => {
          const useBlocks = Boolean(template.blocks)
          const blocks = template.blocks ? cloneBlocks(template.blocks) : null
          return {
            detachedBlocksUndo: null,
            strategy: {
              id: template.id,
              name: template.name,
              kind: useBlocks ? 'blocks' : 'script',
              script: blocks ? compileBlocks(blocks) : template.script,
              blocks,
              params: {},
            },
            settings: template.settings
              ? sanitizeBacktestSettings({ ...state.settings, ...template.settings })
              : state.settings,
          }
        }),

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
          detachedBlocksUndo: null,
        }
      },
    }
  )
)
