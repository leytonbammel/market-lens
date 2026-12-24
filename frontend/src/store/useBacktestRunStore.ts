import { create } from 'zustand'
import {
  postBacktestRun,
  type BacktestRequest,
  type BacktestResponse,
  type BacktestSettings,
} from '../api/backtestApi.ts'
import { buildRequestFingerprint } from '../utils/backtest/results.ts'

export interface BacktestRunSnapshot {
  strategyName: string
  baseCurrency: string | null
  settings: BacktestSettings
}

export interface BacktestRunStoreState {
  data: BacktestResponse | null
  error: Error | null
  isRunning: boolean
  queued: boolean
  lastFingerprint: string | null
  lastDataFingerprint: string | null
  snapshot: BacktestRunSnapshot | null
  run: (
    request: BacktestRequest,
    snapshot: BacktestRunSnapshot,
    dataFingerprint: string
  ) => Promise<BacktestResponse | null>
  cancel: () => void
  setQueued: (queued: boolean) => void
  reset: () => void
}

let activeController: AbortController | null = null
let activeRunId = 0

/**
 * Module-scoped (non-persisted) run state so switching away from Backtest
 * and coming back preserves the last result, snapshot, and in-flight status.
 */
export const useBacktestRunStore = create<BacktestRunStoreState>()((set) => ({
  data: null,
  error: null,
  isRunning: false,
  queued: false,
  lastFingerprint: null,
  lastDataFingerprint: null,
  snapshot: null,

  setQueued: (queued) => set({ queued }),

  cancel: () => {
    if (activeController) {
      activeController.abort()
      activeController = null
    }
    activeRunId += 1
    set({ isRunning: false, queued: false })
  },

  reset: () => {
    if (activeController) {
      activeController.abort()
      activeController = null
    }
    activeRunId += 1
    set({
      data: null,
      error: null,
      isRunning: false,
      queued: false,
      lastFingerprint: null,
      lastDataFingerprint: null,
      snapshot: null,
    })
  },

  run: async (request, snapshot, dataFingerprint) => {
    if (activeController) {
      activeController.abort()
    }
    const controller = new AbortController()
    activeController = controller
    const myRunId = ++activeRunId
    const fingerprint = buildRequestFingerprint(request)

    set({ isRunning: true, queued: false, error: null })

    try {
      const response = await postBacktestRun(request, controller.signal)
      if (activeRunId !== myRunId) return null
      set({
        data: response,
        isRunning: false,
        lastFingerprint: fingerprint,
        lastDataFingerprint: dataFingerprint,
        snapshot: {
          strategyName: snapshot.strategyName,
          baseCurrency: snapshot.baseCurrency,
          settings: { ...snapshot.settings },
        },
      })
      return response
    } catch (err) {
      if (controller.signal.aborted || activeRunId !== myRunId) {
        return null
      }
      const normalized = err instanceof Error ? err : new Error(String(err))
      set({ error: normalized, isRunning: false })
      return null
    } finally {
      if (activeController === controller) {
        activeController = null
      }
    }
  },
}))
