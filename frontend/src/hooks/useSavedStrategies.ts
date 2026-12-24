import { create } from 'zustand'
import type { BacktestSettings } from '../api/backtestApi.ts'
import {
  deleteSavedStrategy,
  duplicateSavedStrategy,
  importStrategiesJson,
  loadSavedStrategiesFromStorage,
  MAX_SAVED_STRATEGIES,
  renameSavedStrategy,
  SAVED_STRATEGIES_STORAGE_KEY,
  saveStrategiesToStorage,
  toSavedStrategy,
  upsertSavedStrategy,
  type SavedStrategy,
  type SavedStrategyMutationResult,
  type StrategyImportResult,
} from '../utils/backtest/savedStrategies.ts'
import type { Strategy } from '../utils/backtest/storage.ts'

export interface SavedStrategiesStore {
  strategies: SavedStrategy[]
  saveStrategy: (
    strategy: Strategy,
    settings: BacktestSettings,
    benchmark: string | null,
    mode: 'overwrite' | 'new'
  ) => SavedStrategyMutationResult
  renameStrategy: (id: string, name: string) => SavedStrategyMutationResult
  duplicateStrategy: (id: string) => SavedStrategyMutationResult
  deleteStrategy: (id: string) => SavedStrategyMutationResult & { deleted?: SavedStrategy }
  restoreDeletedStrategy: (entry: SavedStrategy) => SavedStrategyMutationResult
  importJson: (rawText: string) => StrategyImportResult
  reloadFromStorage: () => void
}

export const useSavedStrategiesStore = create<SavedStrategiesStore>((set) => ({
  strategies: loadSavedStrategiesFromStorage(),

  saveStrategy: (strategy, settings, benchmark, mode) => {
    const latest = loadSavedStrategiesFromStorage()
    const entry = toSavedStrategy(strategy, settings, benchmark)
    const res = upsertSavedStrategy(latest, entry, mode)
    if ('error' in res) {
      return { ok: false, strategies: latest, error: res.error }
    }
    if (!saveStrategiesToStorage(res.list)) {
      return {
        ok: false,
        strategies: latest,
        error: 'Failed to save strategy — browser storage is full or unavailable.',
      }
    }
    set({ strategies: res.list })
    return { ok: true, strategies: res.list, saved: res.saved, error: null }
  },

  renameStrategy: (id, name) => {
    const latest = loadSavedStrategiesFromStorage()
    const next = renameSavedStrategy(latest, id, name)
    if (!saveStrategiesToStorage(next)) {
      return {
        ok: false,
        strategies: latest,
        error: 'Failed to rename strategy — browser storage is unavailable.',
      }
    }
    set({ strategies: next })
    return { ok: true, strategies: next, error: null }
  },

  duplicateStrategy: (id) => {
    const latest = loadSavedStrategiesFromStorage()
    const res = duplicateSavedStrategy(latest, id)
    if ('error' in res) {
      return { ok: false, strategies: latest, error: res.error }
    }
    if (!saveStrategiesToStorage(res.list)) {
      return {
        ok: false,
        strategies: latest,
        error: 'Failed to duplicate strategy — browser storage is full or unavailable.',
      }
    }
    set({ strategies: res.list })
    return { ok: true, strategies: res.list, saved: res.created, error: null }
  },

  deleteStrategy: (id) => {
    const latest = loadSavedStrategiesFromStorage()
    const deleted = latest.find((s) => s.id === id)
    const next = deleteSavedStrategy(latest, id)
    if (!saveStrategiesToStorage(next)) {
      return {
        ok: false,
        strategies: latest,
        error: 'Failed to delete strategy — browser storage is unavailable.',
      }
    }
    set({ strategies: next })
    return { ok: true, strategies: next, deleted, error: null }
  },

  restoreDeletedStrategy: (entry) => {
    const latest = loadSavedStrategiesFromStorage()
    const without = latest.filter((s) => s.id !== entry.id)
    if (without.length >= MAX_SAVED_STRATEGIES) {
      return {
        ok: false,
        strategies: latest,
        error: `Cannot restore strategy — library is already at the ${MAX_SAVED_STRATEGIES}-strategy limit.`,
      }
    }
    const next = [entry, ...without]
    if (!saveStrategiesToStorage(next)) {
      return {
        ok: false,
        strategies: latest,
        error: 'Failed to restore strategy — browser storage is full or unavailable.',
      }
    }
    set({ strategies: next })
    return { ok: true, strategies: next, saved: entry, error: null }
  },

  importJson: (rawText) => {
    const latest = loadSavedStrategiesFromStorage()
    const res = importStrategiesJson(rawText, latest)
    if (!res.ok) {
      return res
    }
    if (!saveStrategiesToStorage(res.strategies)) {
      return {
        ok: false,
        imported: [],
        strategies: latest,
        skipped: 0,
        error: 'Failed to save imported strategies — browser storage is full or unavailable.',
      }
    }
    set({ strategies: res.strategies })
    return res
  },

  reloadFromStorage: () => {
    set({ strategies: loadSavedStrategiesFromStorage() })
  },
}))

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key === null || event.key === SAVED_STRATEGIES_STORAGE_KEY) {
      useSavedStrategiesStore.getState().reloadFromStorage()
    }
  })
}
