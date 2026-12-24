import { create } from 'zustand'
import type { BacktestSettings } from '../api/backtestApi.ts'
import {
  deleteSavedStrategy,
  duplicateSavedStrategy,
  importStrategiesJson,
  loadSavedStrategiesStateFromStorage,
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
  unreadableCount: number
  corruptStorageBackedUp: boolean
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

const INITIAL_STATE = loadSavedStrategiesStateFromStorage()

export const useSavedStrategiesStore = create<SavedStrategiesStore>((set) => ({
  strategies: INITIAL_STATE.valid,
  unreadableCount: INITIAL_STATE.unreadable.length,
  corruptStorageBackedUp: INITIAL_STATE.corruptRaw !== null,

  saveStrategy: (strategy, settings, benchmark, mode) => {
    const { valid: latest, unreadable, corruptRaw } = loadSavedStrategiesStateFromStorage()
    const entry = toSavedStrategy(strategy, settings, benchmark)
    const res = upsertSavedStrategy(latest, entry, mode)
    if ('error' in res) {
      return { ok: false, strategies: latest, error: res.error }
    }
    if (!saveStrategiesToStorage(res.list, undefined, unreadable, corruptRaw)) {
      return {
        ok: false,
        strategies: latest,
        error:
          corruptRaw !== null
            ? 'Could not back up unreadable saved strategies before writing, so nothing was overwritten.'
            : 'Failed to save strategy — browser storage is full or unavailable.',
      }
    }
    set((prev) => ({
      strategies: res.list,
      unreadableCount: unreadable.length,
      corruptStorageBackedUp: prev.corruptStorageBackedUp || corruptRaw !== null,
    }))
    return { ok: true, strategies: res.list, saved: res.saved, error: null }
  },

  renameStrategy: (id, name) => {
    const { valid: latest, unreadable, corruptRaw } = loadSavedStrategiesStateFromStorage()
    const next = renameSavedStrategy(latest, id, name)
    if (!saveStrategiesToStorage(next, undefined, unreadable, corruptRaw)) {
      return {
        ok: false,
        strategies: latest,
        error: 'Failed to rename strategy — browser storage is unavailable.',
      }
    }
    set((prev) => ({
      strategies: next,
      unreadableCount: unreadable.length,
      corruptStorageBackedUp: prev.corruptStorageBackedUp || corruptRaw !== null,
    }))
    return { ok: true, strategies: next, error: null }
  },

  duplicateStrategy: (id) => {
    const { valid: latest, unreadable, corruptRaw } = loadSavedStrategiesStateFromStorage()
    const res = duplicateSavedStrategy(latest, id)
    if ('error' in res) {
      return { ok: false, strategies: latest, error: res.error }
    }
    if (!saveStrategiesToStorage(res.list, undefined, unreadable, corruptRaw)) {
      return {
        ok: false,
        strategies: latest,
        error: 'Failed to duplicate strategy — browser storage is full or unavailable.',
      }
    }
    set((prev) => ({
      strategies: res.list,
      unreadableCount: unreadable.length,
      corruptStorageBackedUp: prev.corruptStorageBackedUp || corruptRaw !== null,
    }))
    return { ok: true, strategies: res.list, saved: res.created, error: null }
  },

  deleteStrategy: (id) => {
    const { valid: latest, unreadable, corruptRaw } = loadSavedStrategiesStateFromStorage()
    const deleted = latest.find((s) => s.id === id)
    const next = deleteSavedStrategy(latest, id)
    if (!saveStrategiesToStorage(next, undefined, unreadable, corruptRaw)) {
      return {
        ok: false,
        strategies: latest,
        error: 'Failed to delete strategy — browser storage is unavailable.',
      }
    }
    set((prev) => ({
      strategies: next,
      unreadableCount: unreadable.length,
      corruptStorageBackedUp: prev.corruptStorageBackedUp || corruptRaw !== null,
    }))
    return { ok: true, strategies: next, deleted, error: null }
  },

  restoreDeletedStrategy: (entry) => {
    const { valid: latest, unreadable, corruptRaw } = loadSavedStrategiesStateFromStorage()
    const without = latest.filter((s) => s.id !== entry.id)
    if (without.length >= MAX_SAVED_STRATEGIES) {
      return {
        ok: false,
        strategies: latest,
        error: `Cannot restore strategy — library is already at the ${MAX_SAVED_STRATEGIES}-strategy limit.`,
      }
    }
    const next = [entry, ...without]
    if (!saveStrategiesToStorage(next, undefined, unreadable, corruptRaw)) {
      return {
        ok: false,
        strategies: latest,
        error: 'Failed to restore strategy — browser storage is full or unavailable.',
      }
    }
    set((prev) => ({
      strategies: next,
      unreadableCount: unreadable.length,
      corruptStorageBackedUp: prev.corruptStorageBackedUp || corruptRaw !== null,
    }))
    return { ok: true, strategies: next, saved: entry, error: null }
  },

  importJson: (rawText) => {
    const { valid: latest, unreadable, corruptRaw } = loadSavedStrategiesStateFromStorage()
    const res = importStrategiesJson(rawText, latest)
    if (!res.ok) {
      return res
    }
    if (!saveStrategiesToStorage(res.strategies, undefined, unreadable, corruptRaw)) {
      return {
        ok: false,
        imported: [],
        strategies: latest,
        skipped: 0,
        error:
          corruptRaw !== null
            ? 'Could not back up unreadable saved strategies before writing, so nothing was overwritten.'
            : 'Failed to save imported strategies — browser storage is full or unavailable.',
      }
    }
    set((prev) => ({
      strategies: res.strategies,
      unreadableCount: unreadable.length,
      corruptStorageBackedUp: prev.corruptStorageBackedUp || corruptRaw !== null,
    }))
    return res
  },

  reloadFromStorage: () => {
    const state = loadSavedStrategiesStateFromStorage()
    set({
      strategies: state.valid,
      unreadableCount: state.unreadable.length,
      corruptStorageBackedUp: state.corruptRaw !== null,
    })
  },
}))

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key === null || event.key === SAVED_STRATEGIES_STORAGE_KEY) {
      useSavedStrategiesStore.getState().reloadFromStorage()
    }
  })
}
