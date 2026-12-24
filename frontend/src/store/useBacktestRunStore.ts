import { create } from 'zustand'
import {
  postBacktestRun,
  type BacktestMetrics,
  type BacktestProblemResponse,
  type BacktestRequest,
  type BacktestResponse,
  type BacktestSettings,
  type BacktestSuccessResponse,
  type TradeSummary,
} from '../api/backtestApi.ts'
import {
  buildRequestFingerprint,
  formatAssetCostsSummary,
  formatBacktestMoney,
} from '../utils/backtest/results.ts'
import type { Strategy } from '../utils/backtest/storage.ts'

export const MAX_RUN_HISTORY = 12

export interface BacktestRunSnapshot {
  runId: string
  strategyName: string
  baseCurrency: string | null
  settings: BacktestSettings
  strategy?: Strategy
  benchmark?: string | null
  params: Record<string, number>
}

export interface RunHoldAgainst {
  beta: number | null
  alpha: number | null
  same_risk_return: number | null
}

export interface BacktestRunHistoryItem {
  id: string
  name: string
  baseName: string
  diffFromPrevious: string | null
  ranAt: string
  params: Record<string, number>
  settings: BacktestSettings
  benchmark: string | null
  baseCurrency: string | null
  tickers: string[]
  requestedTickers?: string[]
  start: string
  end: string
  requestedStart?: string
  requestedEnd?: string
  metrics: BacktestMetrics
  holdAgainst?: RunHoldAgainst | null
  tradeSummary: TradeSummary
  dates: string[]
  equity: number[]
  strategy: Strategy | null
  pinned: boolean
  /** What was run. The same run again refreshes this entry. */
  variationKey?: string
}

export interface BacktestRunStoreState {
  data: BacktestSuccessResponse | null
  problem: BacktestProblemResponse | null
  problemFingerprint: string | null
  problemDataFingerprint: string | null
  error: Error | null
  errorFingerprint: string | null
  errorDataFingerprint: string | null
  isRunning: boolean
  queued: boolean
  lastRunId: string | null
  lastExecutedRequest: BacktestRequest | null
  lastFingerprint: string | null
  lastDataFingerprint: string | null
  lastAttemptFingerprint: string | null
  lastAttemptDataFingerprint: string | null
  snapshot: BacktestRunSnapshot | null
  history: BacktestRunHistoryItem[]
  seenVariations: string[]
  runSeq: number
  totalRunCount: number
  pendingRunTrigger: number
  run: (
    request: BacktestRequest,
    snapshot: Omit<BacktestRunSnapshot, 'runId' | 'params'>,
    dataFingerprint: string
  ) => Promise<BacktestResponse | null>
  cancel: (attemptFingerprint?: string, attemptDataFingerprint?: string | null) => void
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

/**
 * Append a new run at index 0. Never drops the newest run (index 0):
 * evicts the oldest unpinned run first, or the oldest run if all older runs are pinned.
 */
export function appendRunHistory(
  existing: readonly BacktestRunHistoryItem[],
  item: BacktestRunHistoryItem
): BacktestRunHistoryItem[] {
  const next = [item, ...existing]
  if (next.length <= MAX_RUN_HISTORY) return next
  for (let i = next.length - 1; i >= 1; i -= 1) {
    if (!next[i].pinned) {
      next.splice(i, 1)
      return next
    }
  }
  next.pop()
  return next
}

/** Number runs sharing the same base name ("Dual momentum #2", "#3", ...). */
export function numberRunName(
  rawBaseName: string,
  existing: readonly BacktestRunHistoryItem[]
): { name: string; baseName: string } {
  const baseName = rawBaseName.trim() || 'Strategy'
  const lower = baseName.toLowerCase()
  const count = existing.filter((h) => h.baseName.toLowerCase() === lower).length
  if (count === 0) return { name: baseName, baseName }
  let n = count + 1
  const used = new Set(existing.map((h) => h.name.toLowerCase()))
  while (used.has(`${baseName} #${n}`.toLowerCase())) {
    n += 1
  }
  return { name: `${baseName} #${n}`, baseName }
}

/** Describe what changed from the previous run in a compact one-line diff. */
export function describeRunDiff(
  prev: BacktestRunHistoryItem | undefined,
  nextParams: Readonly<Record<string, number>>,
  nextSettings: BacktestSettings,
  nextTickers: readonly string[],
  nextStart: string,
  nextEnd: string,
  nextBaseName: string
): string | null {
  if (!prev) return null
  const diffs: string[] = []

  if (prev.baseName !== nextBaseName) {
    diffs.push(`Strategy → ${nextBaseName}`)
  }

  const allParamKeys = Array.from(
    new Set([...Object.keys(prev.params), ...Object.keys(nextParams)])
  )
  for (const key of allParamKeys) {
    const a = prev.params[key]
    const b = nextParams[key]
    if (a !== b && b !== undefined) {
      diffs.push(a !== undefined ? `${key} ${a} → ${b}` : `${key} = ${b}`)
    }
  }

  if (prev.settings.deposit !== nextSettings.deposit) {
    diffs.push(
      `Deposit ${formatBacktestMoney(prev.settings.deposit)} → ${formatBacktestMoney(nextSettings.deposit)}`
    )
  }
  if (prev.settings.fee !== nextSettings.fee) {
    diffs.push(`Fee ${(prev.settings.fee * 100).toFixed(2)}% → ${(nextSettings.fee * 100).toFixed(2)}%`)
  }
  const prevAssetCosts = formatAssetCostsSummary(prev.settings.asset_costs)
  const nextAssetCosts = formatAssetCostsSummary(nextSettings.asset_costs)
  if (prevAssetCosts !== nextAssetCosts) {
    diffs.push(nextAssetCosts ? `Costs: ${nextAssetCosts}` : 'Costs: usual')
  }
  if (prev.settings.allow_short !== nextSettings.allow_short) {
    diffs.push(nextSettings.allow_short ? 'Shorts on' : 'Shorts off')
  }
  if (prev.tickers.join(',') !== nextTickers.join(',')) {
    diffs.push(`Assets → ${nextTickers.join(', ')}`)
  }
  if (prev.start !== nextStart || prev.end !== nextEnd) {
    diffs.push(`Range → ${nextStart}–${nextEnd}`)
  }

  if (diffs.length === 0) return null
  return diffs.slice(0, 3).join(' · ')
}

export const useBacktestRunStore = create<BacktestRunStoreState>()((set) => ({
  data: null,
  problem: null,
  problemFingerprint: null,
  problemDataFingerprint: null,
  error: null,
  errorFingerprint: null,
  errorDataFingerprint: null,
  isRunning: false,
  queued: false,
  lastRunId: null,
  lastExecutedRequest: null,
  lastFingerprint: null,
  lastDataFingerprint: null,
  lastAttemptFingerprint: null,
  lastAttemptDataFingerprint: null,
  snapshot: null,
  history: [],
  seenVariations: [],
  runSeq: 0,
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

  cancel: (attemptFingerprint, attemptDataFingerprint) => {
    if (activeController) {
      activeController.abort()
      activeController = null
    }
    activeRunId += 1
    set((state) => ({
      isRunning: false,
      queued: false,
      lastAttemptFingerprint:
        attemptFingerprint !== undefined ? attemptFingerprint : state.lastAttemptFingerprint,
      lastAttemptDataFingerprint:
        attemptDataFingerprint !== undefined
          ? attemptDataFingerprint
          : state.lastAttemptDataFingerprint,
    }))
  },

  reset: () => {
    if (activeController) {
      activeController.abort()
      activeController = null
    }
    activeRunId += 1
    set({
      data: null,
      problem: null,
      problemFingerprint: null,
      problemDataFingerprint: null,
      error: null,
      errorFingerprint: null,
      errorDataFingerprint: null,
      isRunning: false,
      queued: false,
      lastRunId: null,
      lastExecutedRequest: null,
      lastFingerprint: null,
      lastDataFingerprint: null,
      lastAttemptFingerprint: null,
      lastAttemptDataFingerprint: null,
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

    set({
      isRunning: true,
      queued: false,
      error: null,
      errorFingerprint: null,
      errorDataFingerprint: null,
      lastAttemptFingerprint: fingerprint,
      lastAttemptDataFingerprint: dataFingerprint,
    })

    try {
      const response = await postBacktestRun(request, controller.signal)
      if (activeRunId !== myRunId) return null

      set((state) => {
        const nextSeq = state.runSeq + 1
        let nextSeen = state.seenVariations
        let variationKey = ''
        if (response.reason === null) {
          const effectiveParamsForKey: Record<string, number> = {}
          for (const p of response.params) effectiveParamsForKey[p.name] = p.value
          Object.assign(effectiveParamsForKey, request.params)
          variationKey = buildRequestFingerprint({
            ...request,
            params: effectiveParamsForKey,
            tickers: response.tickers,
            start: response.start,
            end: response.end,
          })
          if (!state.seenVariations.includes(variationKey)) {
            nextSeen = [...state.seenVariations, variationKey]
          }
        }
        const nextTotal = nextSeen.length
        const runId = `run-${Date.now().toString(36)}-${nextSeq}`
        let nextHistory = state.history
        const executedRequest: BacktestRequest = {
          ...request,
          params: { ...request.params },
          tickers: [...request.tickers],
          settings: {
            ...request.settings,
            asset_costs: { ...(request.settings.asset_costs ?? {}) },
          },
        }

        if (response.reason === null) {
          const wantedName = (snapshot.strategyName || `Run #${nextSeq}`).trim() || 'Strategy'
          const again = state.history.find(
            (h) => h.variationKey === variationKey && h.baseName === wantedName
          )
          const others = again ? state.history.filter((h) => h !== again) : state.history
          const { name, baseName } = again ?? numberRunName(wantedName, state.history)
          const effectiveParams: Record<string, number> = {}
          for (const p of response.params) effectiveParams[p.name] = p.value
          Object.assign(effectiveParams, request.params)

          const isLatest = again !== undefined && again === state.history[0]
          const diffFromPrevious = isLatest ? again.diffFromPrevious : describeRunDiff(
            state.history[0],
            effectiveParams,
            request.settings,
            response.tickers,
            response.start,
            response.end,
            baseName
          )

          const holdComp = response.comparisons.find((c) => c.id === 'hold')
          const histItem: BacktestRunHistoryItem = {
            id: again?.id ?? runId,
            variationKey,
            name,
            baseName,
            diffFromPrevious,
            ranAt: new Date().toISOString(),
            params: effectiveParams,
            settings: {
              ...request.settings,
              asset_costs: { ...(request.settings.asset_costs ?? {}) },
            },
            benchmark: request.benchmark,
            baseCurrency: snapshot.baseCurrency,
            tickers: [...response.tickers],
            requestedTickers: [...request.tickers],
            start: response.start,
            end: response.end,
            requestedStart: request.start,
            requestedEnd: request.end,
            metrics: response.metrics,
            holdAgainst: holdComp
              ? {
                  beta: holdComp.beta ?? null,
                  alpha: holdComp.alpha ?? null,
                  same_risk_return: holdComp.same_risk_return ?? null,
                }
              : null,
            tradeSummary: response.trade_summary,
            dates: response.dates,
            equity: response.equity,
            strategy: snapshot.strategy
              ? (JSON.parse(JSON.stringify(snapshot.strategy)) as Strategy)
              : null,
            pinned: again?.pinned ?? false,
          }
          nextHistory = appendRunHistory(others, histItem)
        }

        if (response.reason !== null) {
          return {
            problem: response,
            problemFingerprint: fingerprint,
            problemDataFingerprint: dataFingerprint,
            isRunning: false,
            runSeq: nextSeq,
          }
        }

        return {
          data: response,
          problem: null,
          problemFingerprint: null,
          problemDataFingerprint: null,
          isRunning: false,
          lastRunId: runId,
          lastExecutedRequest: executedRequest,
          lastFingerprint: fingerprint,
          lastDataFingerprint: dataFingerprint,
          snapshot: {
            runId,
            strategyName: snapshot.strategyName,
            baseCurrency: snapshot.baseCurrency,
            settings: {
              ...snapshot.settings,
              asset_costs: { ...(snapshot.settings.asset_costs ?? {}) },
            },
            strategy: snapshot.strategy,
            benchmark: snapshot.benchmark,
            params: { ...request.params },
          },
          history: nextHistory,
          seenVariations: nextSeen,
          runSeq: nextSeq,
          totalRunCount: nextTotal,
        }
      })
      return response
    } catch (err) {
      if (controller.signal.aborted || activeRunId !== myRunId) {
        return null
      }
      const normalized = err instanceof Error ? err : new Error(String(err))
      set({
        error: normalized,
        errorFingerprint: fingerprint,
        errorDataFingerprint: dataFingerprint,
        isRunning: false,
      })
      return null
    } finally {
      if (activeController === controller) {
        activeController = null
      }
    }
  },
}))
