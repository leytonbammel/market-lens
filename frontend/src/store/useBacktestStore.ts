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
  extractBlockParamValues,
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
  type KeptScript,
} from '../utils/backtest/storage.ts'
import {
  getDefaultTemplate,
  resolveTemplateForTickers,
  type BacktestTemplate,
} from '../utils/backtest/templates.ts'
import type { DatePresetMode, DateRange } from '../utils/dates.ts'
import type { AppliedWeightPreset } from '../utils/portfolio.ts'
import type { FocusPair } from '../utils/urlState.ts'
import type { SharedStrategyPayload } from '../utils/backtest/shareLink.ts'

export interface BacktestNeeds {
  series: string[]
  lookbackDays: number
}

export interface BlockHistoryEntry {
  past: BlockStrategy[]
  future: BlockStrategy[]
}

const MAX_BLOCK_HISTORY = 50
const SLIDER_COALESCE_MS = 800

export interface ReplacedMarketUndo {
  selectedTickers: string[]
  tickerNames: Record<string, string>
  portfolioWeights: Record<string, number>
  focusPair: FocusPair | null
  appliedWeightPreset: AppliedWeightPreset | null
  datePreset: DatePresetMode
  customDateRange: DateRange
  baseCurrency: string | null
}

export interface LoadDraftOptions {
  marketUndo?: ReplacedMarketUndo
  forceUndo?: boolean
  markDirty?: boolean
}

export interface ReplacedDraftUndo {
  label: string
  strategy: Strategy
  settings: BacktestSettings
  benchmark: string | null
  dirty: boolean
  market?: ReplacedMarketUndo
}

/** What a script was before it became blocks, so the conversion can be undone exactly. */
export interface ConvertedScriptUndo {
  strategyId: string
  script: string
  params: Record<string, number>
  /** The script the converted blocks compile to; the undo is only valid while it is current. */
  blocksScript: string
  /** What was kept before the conversion. */
  keptScript: KeptScript | null
}

export interface ConvertedFrom {
  strategyId: string
  script: string
  params: Record<string, number>
}

function sameParams(a: Record<string, number>, b: Record<string, number>): boolean {
  const ak = Object.keys(a)
  return ak.length === Object.keys(b).length && ak.every((k) => k in b && Object.is(a[k], b[k]))
}

/** The script to offer back once blocks take over. A script that the blocks themselves wrote is not
 * worth keeping, and must not push out the one the user wrote. */
function scriptToKeep(cur: Strategy): KeptScript | null {
  const earlier = cur.keptScript ?? null
  if (cur.kind !== 'script' || !cur.script.trim()) return earlier
  if (cur.script !== cur.generatedScript) return { script: cur.script, params: { ...cur.params } }
  // Parameters the user tuned on a generated script are worth keeping, but never in place of their own script.
  if (Object.keys(cur.params).length === 0 || (earlier && !earlier.generated)) return earlier
  return { script: cur.script, params: { ...cur.params }, generated: true }
}

/** Loading a second template straight after the first must not drop the way back to unsaved work. */
function stillUndoable(earlier: ReplacedDraftUndo | null, label: string): ReplacedDraftUndo | null {
  if (!earlier) return null
  return { ...earlier, label: `${label}. Undo brings back "${earlier.strategy.name}"` }
}

export interface BacktestState {
  strategy: Strategy
  settings: BacktestSettings
  benchmark: string | null
  autoUpdate: boolean | null
  needs: BacktestNeeds
  dirty: boolean
  replacedDraftUndo: ReplacedDraftUndo | null
  detachedBlocksUndo: BlockStrategy | null
  convertedScriptUndo: ConvertedScriptUndo | null
  blockHistory: Record<string, BlockHistoryEntry>
  blockParamBaseline: Record<string, number>
  lastSliderEdit: { strategyId: string; paramName: string; at: number } | null
  pendingSharedStrategy: SharedStrategyPayload | null
  sharedStrategyError: string | null
  setStrategy: (strategy: Strategy) => void
  markSavedIdentity: (id: string, name: string) => void
  loadDraft: (
    strategy: Strategy,
    settings: BacktestSettings,
    benchmark: string | null,
    undoLabel?: string,
    options?: LoadDraftOptions
  ) => void
  restoreReplacedDraft: () => void
  clearReplacedDraftUndo: () => void
  setPendingSharedStrategy: (payload: SharedStrategyPayload | null, error?: string | null) => void
  clearPendingSharedStrategy: () => void
  setScript: (script: string) => void
  setBlocks: (blocks: BlockStrategy) => void
  undoBlocks: () => void
  redoBlocks: () => void
  convertBlocksToScript: () => void
  restoreBlocksFromUndo: () => void
  switchToBlocksFromScript: () => void
  restoreSavedScript: () => void
  applyConvertedBlocks: (from: ConvertedFrom, blocks: BlockStrategy) => boolean
  undoConvertedScript: () => boolean
  clearConvertedScriptUndo: () => void
  setStrategyName: (name: string) => void
  setParam: (name: string, value: number) => void
  resetParams: () => void
  applyTemplate: (
    template: BacktestTemplate,
    selectedTickers?: readonly string[],
    undoLabel?: string
  ) => void
  updateSettings: (patch: Partial<BacktestSettings>) => void
  resetSettings: () => void
  setBenchmark: (ticker: string | null) => void
  setAutoUpdate: (enabled: boolean) => void
  markFirstSuccessfulRun: () => void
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
const INITIAL_STRATEGY = createInitialStrategy()

export const useBacktestStore = create<BacktestState>()(
  persist(
    (set, get) => ({
      strategy: INITIAL_STRATEGY,
      settings: { ...DEFAULT_BACKTEST_SETTINGS },
      benchmark: DEFAULT_BACKTEST_BENCHMARK,
      autoUpdate: null,
      needs: EMPTY_NEEDS,
      dirty: false,
      replacedDraftUndo: null,
      detachedBlocksUndo: null,
      convertedScriptUndo: null,
      blockHistory: {},
      blockParamBaseline: INITIAL_STRATEGY.blocks
        ? extractBlockParamValues(INITIAL_STRATEGY.blocks)
        : {},
      lastSliderEdit: null,
      pendingSharedStrategy: null,
      sharedStrategyError: null,

      setPendingSharedStrategy: (payload, error = null) =>
        set({ pendingSharedStrategy: payload, sharedStrategyError: error }),

      clearPendingSharedStrategy: () =>
        set({ pendingSharedStrategy: null, sharedStrategyError: null }),

      setStrategy: (strategy) =>
        set({
          strategy,
          dirty: true,
          detachedBlocksUndo: null,
          blockParamBaseline: strategy.blocks ? extractBlockParamValues(strategy.blocks) : {},
          lastSliderEdit: null,
        }),

      markSavedIdentity: (id, name) =>
        set((state) => ({
          dirty: false,
          strategy: {
            ...state.strategy,
            id,
            name: name.slice(0, MAX_STRATEGY_NAME_LENGTH),
          },
        })),

      loadDraft: (strategy, settings, benchmark, undoLabel, options) =>
        set((state) => ({
          replacedDraftUndo:
            undoLabel && (state.dirty || options?.forceUndo)
              ? {
                  label: undoLabel,
                  strategy: {
                    ...state.strategy,
                    blocks: state.strategy.blocks ? cloneBlocks(state.strategy.blocks) : null,
                    params: { ...state.strategy.params },
                  },
                  settings: { ...state.settings },
                  benchmark: state.benchmark,
                  dirty: state.dirty,
                  market: options?.marketUndo,
                }
              : undoLabel
                ? stillUndoable(state.replacedDraftUndo, undoLabel)
                : null,
          dirty: Boolean(options?.markDirty),
          strategy: {
            ...strategy,
            blocks: strategy.blocks ? cloneBlocks(strategy.blocks) : null,
            params: { ...strategy.params },
          },
          settings: sanitizeBacktestSettings(settings),
          benchmark: sanitizeBenchmark(benchmark),
          blockHistory: { ...state.blockHistory, [strategy.id]: { past: [], future: [] } },
          detachedBlocksUndo: null,
          blockParamBaseline: strategy.blocks ? extractBlockParamValues(strategy.blocks) : {},
          lastSliderEdit: null,
        })),

      restoreReplacedDraft: () =>
        set((state) => {
          const prev = state.replacedDraftUndo
          if (!prev) return state
          return {
            replacedDraftUndo: null,
            dirty: prev.dirty,
            strategy: {
              ...prev.strategy,
              blocks: prev.strategy.blocks ? cloneBlocks(prev.strategy.blocks) : null,
              params: { ...prev.strategy.params },
            },
            settings: { ...prev.settings },
            benchmark: prev.benchmark,
            blockHistory: { ...state.blockHistory, [prev.strategy.id]: { past: [], future: [] } },
            detachedBlocksUndo: null,
            blockParamBaseline: prev.strategy.blocks
              ? extractBlockParamValues(prev.strategy.blocks)
              : {},
            lastSliderEdit: null,
          }
        }),

      clearReplacedDraftUndo: () => set({ replacedDraftUndo: null }),

      setScript: (script) =>
        set((state) => ({
          dirty: true,
          strategy: {
            ...state.strategy,
            kind: 'script',
            blocks: null,
            script: script.slice(0, MAX_SCRIPT_LENGTH),
          },
          lastSliderEdit: null,
        })),

      setBlocks: (blocks) =>
        set((state) => {
          const id = state.strategy.id
          const prevBlocks = state.strategy.blocks
          const prevHist = state.blockHistory[id] ?? { past: [], future: [] }
          const nextPast =
            prevBlocks !== null
              ? [...prevHist.past.slice(-(MAX_BLOCK_HISTORY - 1)), cloneBlocks(prevBlocks)]
              : prevHist.past
          return {
            dirty: true,
            strategy: {
              ...state.strategy,
              kind: 'blocks',
              blocks,
              script: compileBlocks(blocks),
              params: {},
            },
            blockHistory: {
              ...state.blockHistory,
              [id]: { past: nextPast, future: [] },
            },
            detachedBlocksUndo: null,
            lastSliderEdit: null,
          }
        }),

      undoBlocks: () =>
        set((state) => {
          if (state.strategy.kind !== 'blocks' || !state.strategy.blocks) return state
          const id = state.strategy.id
          const hist = state.blockHistory[id]
          if (!hist || hist.past.length === 0) return state
          const previous = hist.past[hist.past.length - 1]
          const nextPast = hist.past.slice(0, -1)
          const nextFuture = [
            cloneBlocks(state.strategy.blocks),
            ...hist.future.slice(0, MAX_BLOCK_HISTORY - 1),
          ]
          return {
            strategy: {
              ...state.strategy,
              blocks: previous,
              script: compileBlocks(previous),
              params: {},
            },
            blockHistory: {
              ...state.blockHistory,
              [id]: { past: nextPast, future: nextFuture },
            },
            lastSliderEdit: null,
          }
        }),

      redoBlocks: () =>
        set((state) => {
          if (state.strategy.kind !== 'blocks' || !state.strategy.blocks) return state
          const id = state.strategy.id
          const hist = state.blockHistory[id]
          if (!hist || hist.future.length === 0) return state
          const [next, ...restFuture] = hist.future
          const nextPast = [
            ...hist.past.slice(-(MAX_BLOCK_HISTORY - 1)),
            cloneBlocks(state.strategy.blocks),
          ]
          return {
            strategy: {
              ...state.strategy,
              blocks: next,
              script: compileBlocks(next),
              params: {},
            },
            blockHistory: {
              ...state.blockHistory,
              [id]: { past: nextPast, future: restFuture },
            },
            lastSliderEdit: null,
          }
        }),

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
              generatedScript: compileBlocks(snapshot),
              params: {},
            },
            lastSliderEdit: null,
          }
        }),

      restoreBlocksFromUndo: () =>
        set((state) => {
          if (!state.detachedBlocksUndo) return state
          const restored = cloneBlocks(state.detachedBlocksUndo)
          const cur = state.strategy
          return {
            detachedBlocksUndo: null,
            strategy: {
              ...cur,
              kind: 'blocks',
              blocks: restored,
              script: compileBlocks(restored),
              params: {},
              keptScript: scriptToKeep(cur),
            },
            lastSliderEdit: null,
          }
        }),

      switchToBlocksFromScript: () =>
        set((state) => {
          const cur = state.strategy
          const nextBlocks = state.detachedBlocksUndo
            ? cloneBlocks(state.detachedBlocksUndo)
            : createDefaultBlockStrategy()
          return {
            detachedBlocksUndo: null,
            blockParamBaseline: extractBlockParamValues(nextBlocks),
            strategy: {
              ...cur,
              kind: 'blocks',
              blocks: nextBlocks,
              script: compileBlocks(nextBlocks),
              params: {},
              keptScript: scriptToKeep(cur),
            },
            lastSliderEdit: null,
          }
        }),

      restoreSavedScript: () =>
        set((state) => {
          const kept = state.strategy.keptScript
          if (!kept) return state
          const prevBlocks = state.strategy.blocks ? cloneBlocks(state.strategy.blocks) : null
          return {
            detachedBlocksUndo: prevBlocks,
            strategy: {
              ...state.strategy,
              kind: 'script',
              blocks: null,
              script: kept.script,
              params: { ...kept.params },
              keptScript: null,
              ...(kept.generated ? { generatedScript: kept.script } : {}),
            },
            lastSliderEdit: null,
          }
        }),

      applyConvertedBlocks: (from, blocks) => {
        const state = get()
        const cur = state.strategy
        // The answer is only for the script it was asked about: drop it if anything moved.
        if (
          cur.kind !== 'script' ||
          cur.id !== from.strategyId ||
          cur.script !== from.script ||
          !sameParams(cur.params, from.params)
        ) {
          return false
        }
        const next = cloneBlocks(blocks)
        const blocksScript = compileBlocks(next)
        set({
          dirty: true,
          convertedScriptUndo: {
            strategyId: cur.id,
            script: cur.script,
            params: { ...cur.params },
            blocksScript,
            keptScript: cur.keptScript ?? null,
          },
          blockHistory: { ...get().blockHistory, [cur.id]: { past: [], future: [] } },
          blockParamBaseline: extractBlockParamValues(next),
          strategy: {
            ...cur,
            kind: 'blocks',
            blocks: next,
            script: blocksScript,
            params: {},
            keptScript: scriptToKeep(cur),
          },
          lastSliderEdit: null,
        })
        return true
      },

      undoConvertedScript: () => {
        const state = get()
        const undo = state.convertedScriptUndo
        const cur = state.strategy
        if (
          !undo ||
          cur.id !== undo.strategyId ||
          cur.kind !== 'blocks' ||
          cur.script !== undo.blocksScript
        ) {
          set({ convertedScriptUndo: null })
          return false
        }
        set({
          dirty: true,
          convertedScriptUndo: null,
          strategy: {
            ...cur,
            kind: 'script',
            blocks: null,
            script: undo.script,
            params: { ...undo.params },
            keptScript: undo.keptScript,
          },
          blockParamBaseline: {},
          lastSliderEdit: null,
        })
        return true
      },

      clearConvertedScriptUndo: () => set({ convertedScriptUndo: null }),

      setStrategyName: (name) =>
        set((state) => ({
          dirty: true,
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
              const id = state.strategy.id
              const now = Date.now()
              const canCoalesce =
                state.lastSliderEdit !== null &&
                state.lastSliderEdit.strategyId === id &&
                state.lastSliderEdit.paramName === name &&
                now - state.lastSliderEdit.at <= SLIDER_COALESCE_MS
              const prevHist = state.blockHistory[id] ?? { past: [], future: [] }
              const nextPast = canCoalesce
                ? prevHist.past
                : [
                    ...prevHist.past.slice(-(MAX_BLOCK_HISTORY - 1)),
                    cloneBlocks(state.strategy.blocks),
                  ]
              const nextBlocks = applyBlockParamValue(state.strategy.blocks, target, value)
              return {
                dirty: true,
                strategy: {
                  ...state.strategy,
                  blocks: nextBlocks,
                  script: compileBlocks(nextBlocks),
                  params: {
                    ...state.strategy.params,
                    [name]: value,
                  },
                },
                blockHistory: {
                  ...state.blockHistory,
                  [id]: { past: nextPast, future: [] },
                },
                lastSliderEdit: { strategyId: id, paramName: name, at: now },
              }
            }
          }
          return {
            dirty: true,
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
          if (state.strategy.kind === 'blocks' && state.strategy.blocks) {
            const compiled = compileBlocksWithMap(state.strategy.blocks)
            let nextBlocks = cloneBlocks(state.strategy.blocks)
            let changed = false
            for (const [paramName, target] of Object.entries(compiled.paramMap)) {
              const baseVal = state.blockParamBaseline[paramName]
              if (baseVal !== undefined && Number.isFinite(baseVal)) {
                nextBlocks = applyBlockParamValue(nextBlocks, target, baseVal)
                changed = true
              }
            }
            if (!changed) {
              return {
                strategy: { ...state.strategy, params: {} },
                lastSliderEdit: null,
              }
            }
            const id = state.strategy.id
            const prevHist = state.blockHistory[id] ?? { past: [], future: [] }
            return {
              strategy: {
                ...state.strategy,
                blocks: nextBlocks,
                script: compileBlocks(nextBlocks),
                params: {},
              },
              blockHistory: {
                ...state.blockHistory,
                [id]: {
                  past: [
                    ...prevHist.past.slice(-(MAX_BLOCK_HISTORY - 1)),
                    cloneBlocks(state.strategy.blocks),
                  ],
                  future: [],
                },
              },
              lastSliderEdit: null,
            }
          }
          return {
            strategy: {
              ...state.strategy,
              params: {},
            },
          }
        }),

      applyTemplate: (rawTemplate, selectedTickers = [], undoLabel) =>
        set((state) => {
          const template = resolveTemplateForTickers(rawTemplate, selectedTickers)
          const useBlocks = Boolean(template.blocks)
          const blocks = template.blocks ? cloneBlocks(template.blocks) : null
          return {
            replacedDraftUndo:
              state.dirty
                ? {
                    label: undoLabel ?? `Loaded template "${template.name}"`,
                    strategy: {
                      ...state.strategy,
                      blocks: state.strategy.blocks ? cloneBlocks(state.strategy.blocks) : null,
                      params: { ...state.strategy.params },
                    },
                    settings: { ...state.settings },
                    benchmark: state.benchmark,
                    dirty: state.dirty,
                  }
                : stillUndoable(state.replacedDraftUndo, undoLabel ?? `Loaded template "${template.name}"`),
            dirty: false,
            blockHistory: { ...state.blockHistory, [template.id]: { past: [], future: [] } },
            detachedBlocksUndo: null,
            blockParamBaseline: blocks ? extractBlockParamValues(blocks) : {},
            lastSliderEdit: null,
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
          dirty: true,
          settings: sanitizeBacktestSettings({ ...state.settings, ...patch }),
        })),

      resetSettings: () =>
        set({
          dirty: true,
          settings: { ...DEFAULT_BACKTEST_SETTINGS },
          benchmark: DEFAULT_BACKTEST_BENCHMARK,
        }),

      setBenchmark: (ticker) =>
        set({
          dirty: true,
          benchmark: sanitizeBenchmark(ticker),
        }),

      setAutoUpdate: (enabled) => set({ autoUpdate: enabled }),

      markFirstSuccessfulRun: () =>
        set((state) => (state.autoUpdate === null ? { autoUpdate: true } : state)),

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
        autoUpdate: state.autoUpdate,
        dirty: state.dirty,
      }),
      merge: (persisted, current) => {
        const clean = parsePersistedBacktestState(persisted, createInitialStrategy())
        return {
          ...current,
          strategy: clean.strategy,
          settings: clean.settings,
          benchmark: clean.benchmark,
          autoUpdate: clean.autoUpdate ?? null,
          dirty: clean.dirty ?? false,
          needs: EMPTY_NEEDS,
          detachedBlocksUndo: null,
          blockHistory: {},
          blockParamBaseline: clean.strategy.blocks
            ? extractBlockParamValues(clean.strategy.blocks)
            : {},
          lastSliderEdit: null,
        }
      },
    }
  )
)
