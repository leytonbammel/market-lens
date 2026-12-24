import { create } from 'zustand'
import {
  postBacktestRun,
  type BacktestMetrics,
  type BacktestRequest,
  type BacktestResponse,
  type BacktestSettings,
  type TradeSummary,
} from '../api/backtestApi.ts'
import { buildRequestFingerprint } from '../utils/backtest/results.ts'
import type { Strategy } from '../utils/backtest/storage.ts'

export const MAX_RUN_HISTORY = 12

export interface BacktestRunSnapshot {
  strategyName: string
  baseCurrency: string | null
  settings: BacktestSettings
  strategy?: Strategy
  benchmark?: string | null
}

export interface BacktestRunHistoryItem {
  id: string
  name: string
  ranAt: string
  params: Record<string, number>
  settings: BacktestSettings
  benchmark: string | null
  baseCurrency: string | null
  tickers: string[]
  start: string
  end: string
  metrics: BacktestMetrics
  tradeSummary: TradeSummary
  dates: string[]
  equity: number[]
  strategy: Strategy | null
  pinned: boolean
}

export interface BacktestRunStoreState {
  data: BacktestResponse | null
  error: Error | null
  isRunning: boolean
  queued: boolean
  lastFingerprint: string | null
  lastDataFingerprint: string | null
  snapshot: BacktestRunSnapshot | null
  history: BacktestRunHistoryItem[]
  totalRunCount: number
  pendingRunTrigger: number
  run: (
    request: BacktestRequest,
    snapshot: BacktestRunSnapshot,
    dataFingerprint: string
  ) => Promise<BacktestResponse | null>
  cancel: () => void
  setQueued: (queued: boolean) => void
  triggerRun: () => void
  clearRunTrigger: () => void
  togglePinRun: (id: string) => void
  renameRun: (id: string, name: string) => void
  removeRun: (id: string) => void
  reset: () => void
}

let activeController: AbortController | null = null
let activeRunId = 0

function appendRunHistory(
  existing: readonly BacktestRunHistoryItem[],
  item: BacktestRunHistoryItem
): BacktestRunHistoryItem[] {
  const next = [item, ...existing]
  if (next.length <= MAX_RUN_HISTORY) return next
  // Drop oldest unpinned run first; if all pinned, drop oldest
  for (let i = next.length - 1; i >= 0; i -= 1) {
    if (!next[i].pinned) {
      next.splice(i, 1)
      return next
    }
  }
  return next.slice(0, MAX_RUN_HISTORY)
}

/**
 * Module-scoped (non-persisted) run state so switching away from Backtest
 * and coming back preserves the last result, snapshot, run history, and in-flight status.
 */
export const useBacktestRunStore = create<BacktestRunStoreState>()((set) => ({
  data: null,
  error: null,
  isRunning: false,
  queued: false,
  lastFingerprint: null,
  lastDataFingerprint: null,
  snapshot: null,
  history: [],
  totalRunCount: 0,
  pendingRunTrigger: 0,

  setQueued: (queued) => set({ queued }),

  triggerRun: () => set((s) => ({ pendingRunTrigger: s.pendingRunTrigger + 1 })),

  clearRunTrigger: () => set({ pendingRunTrigger: 0 }),

  togglePinRun: (id) =>
    set((s) => ({
      history: s.history.map((item) =>
        item.id === id ? { ...item, pinned: !item.pinned } : item
      ),
    })),

  renameRun: (id, name) =>
    set((s) => {
      const clean = name.trim().slice(0, 80)
      if (!clean) return s
      return {
        history: s.history.map((item) =>
          item.id === id ? { ...item, name: clean } : item
        ),
      }
    }),

  removeRun: (id) =>
    set((s) => ({
      history: s.history.filter((item) => item.id !== id),
    })),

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

      set((state) => {
        const nextTotal =
          response.reason === null ? state.totalRunCount + 1 : state.totalRunCount
        let nextHistory = state.history
        if (response.reason === null) {
          const histItem: BacktestRunHistoryItem = {
            id: `run-${Date.now().toString(36)}-${nextTotal}`,
            name: snapshot.strategyName.trim() || `Run #${nextTotal}`,
            ranAt: new Date().toISOString(),
            params: { ...request.params },
            settings: { ...request.settings },
            benchmark: request.benchmark,
            baseCurrency: snapshot.baseCurrency,
            tickers: [...response.tickers],
            start: response.start,
            end: response.end,
            metrics: response.metrics,
            tradeSummary: response.trade_summary,
            dates: response.dates,
            equity: response.equity,
            strategy: snapshot.strategy
              ? (JSON.parse(JSON.stringify(snapshot.strategy)) as Strategy)
              : null,
            pinned: false,
          }
          nextHistory = appendRunHistory(state.history, histItem)
        }
        return {
          data: response,
          isRunning: false,
          lastFingerprint: fingerprint,
          lastDataFingerprint: dataFingerprint,
          snapshot: {
            strategyName: snapshot.strategyName,
            baseCurrency: snapshot.baseCurrency,
            settings: { ...snapshot.settings },
            strategy: snapshot.strategy,
            benchmark: snapshot.benchmark,
          },
          history: nextHistory,
          totalRunCount: nextTotal,
        }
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
