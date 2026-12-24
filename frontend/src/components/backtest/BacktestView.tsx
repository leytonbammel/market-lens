import { formatRequestedRange } from '../../utils/dates.ts'
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import '../../backtest.css'
import { postBacktestBlocks, useScriptCheck, type BacktestRequest } from '../../api/backtestApi.ts'
import { paramsToAsk, scriptToBlocks } from '../../utils/backtest/scriptToBlocks.ts'
import { useUploadedSeries } from '../../api/marketApi.ts'
import { useBacktestRunStore, type BacktestRunHistoryItem } from '../../store/useBacktestRunStore.ts'
import { useBacktestStore } from '../../store/useBacktestStore.ts'
import { useMarketStore, useResolvedDateRange } from '../../store/useMarketStore.ts'
import { MAX_TICKERS } from '../../utils/presets.ts'
import {
  captureMarketUndo,
  restoreMarketFromRun,
  undoRestoredMarket,
} from '../../utils/backtest/restoreMarket.ts'
import {
  compileBlocksWithMap,
  describeBlocks,
  extractBlockParamValues,
  isPercentBlockParam,
  validateBlocks,
} from '../../utils/backtest/blocks.ts'
import {
  buildLoadedDataFingerprint,
  getLoadingTickers,
} from '../../utils/backtest/loading.ts'
import {
  buildRequestFingerprint,
  describeBacktestProblem,
  resolveScriptParams,
} from '../../utils/backtest/results.ts'
import { filterAssetCostsForTickers } from '../../utils/backtest/storage.ts'
import {
  BACKTEST_TEMPLATES,
  getTemplateById,
  type BacktestTemplate,
} from '../../utils/backtest/templates.ts'
import type { TickerIngestionStatus } from '../../utils/ingestion.ts'
import Card from '../Card.tsx'
import AssumptionsPanel from './AssumptionsPanel.tsx'
import BacktestCompare from './BacktestCompare.tsx'
import BacktestResults from './BacktestResults.tsx'
import HoldUpSection from './HoldUpSection.tsx'
import ParameterControls from './ParameterControls.tsx'
import SavedStrategiesBar from './SavedStrategiesBar.tsx'
import StrategyEditor, { TEMPLATE_GROUPS, type ConvertScriptOutcome } from './StrategyEditor.tsx'

export interface BacktestViewProps {
  statuses: Readonly<Record<string, TickerIngestionStatus>>
  neededTickers: readonly string[]
}

const AUTO_UPDATE_MS_BLOCKS = 600
const AUTO_UPDATE_MS_SCRIPT = 1500
const NARROW_LAYOUT_MAX_PX = 900

function getStrategyOneSentenceSummary(
  strategy: {
    id: string
    kind: 'script' | 'blocks'
    script: string
    blocks: Parameters<typeof describeBlocks>[0] | null
  }
): string {
  if (strategy.kind === 'blocks' && strategy.blocks) {
    return describeBlocks(strategy.blocks)
  }
  const tpl = getTemplateById(strategy.id)
  if (tpl?.summary && tpl.script.trim() === strategy.script.trim()) return tpl.summary
  const firstComment = strategy.script
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.startsWith('#') && line.replace(/^#+\s*/, '').length > 0)
  if (firstComment) return firstComment.replace(/^#+\s*/, '')
  return 'Custom script strategy.'
}

export default function BacktestView({ statuses, neededTickers }: BacktestViewProps) {
  const autoId = useId()
  const narrowParamsId = useId()
  const editorColRef = useRef<HTMLDivElement>(null)
  const resultsAnchorRef = useRef<HTMLDivElement>(null)
  const pendingManualScrollRef = useRef(false)
  const pendingScrollAfterCollapseRef = useRef(false)
  const pendingFocusEditorRef = useRef(false)
  const prevRunningRef = useRef(false)

  const [editorCollapsed, setEditorCollapsed] = useState(false)
  const [isNarrow, setIsNarrow] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth <= NARROW_LAYOUT_MAX_PX : false
  )
  const [narrowEditorCollapsed, setNarrowEditorCollapsed] = useState(false)
  const [narrowParamsOpen, setNarrowParamsOpen] = useState(false)
  const [showAllTemplates, setShowAllTemplates] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia(`(max-width: ${NARROW_LAYOUT_MAX_PX}px)`)
    const update = () => setIsNarrow(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])

  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const dateRange = useResolvedDateRange()
  const baseCurrency = useMarketStore((s) => s.baseCurrency)
  const riskFree = useMarketStore((s) => s.riskFree)
  const uploadsQuery = useUploadedSeries()

  const strategy = useBacktestStore((s) => s.strategy)
  const settings = useBacktestStore((s) => s.settings)
  const benchmark = useBacktestStore((s) => s.benchmark)
  const autoUpdate = useBacktestStore((s) => s.autoUpdate)
  const needs = useBacktestStore((s) => s.needs)
  const detachedBlocksUndo = useBacktestStore((s) => s.detachedBlocksUndo)
  const convertedScriptUndo = useBacktestStore((s) => s.convertedScriptUndo)
  const blockHistory = useBacktestStore((s) => s.blockHistory)
  const blockParamBaseline = useBacktestStore((s) => s.blockParamBaseline)
  const dirty = useBacktestStore((s) => s.dirty)
  const replacedDraftUndo = useBacktestStore((s) => s.replacedDraftUndo)
  const pendingSharedStrategy = useBacktestStore((s) => s.pendingSharedStrategy)
  const sharedStrategyError = useBacktestStore((s) => s.sharedStrategyError)
  const loadDraft = useBacktestStore((s) => s.loadDraft)
  const markSavedIdentity = useBacktestStore((s) => s.markSavedIdentity)
  const restoreReplacedDraft = useBacktestStore((s) => s.restoreReplacedDraft)
  const clearReplacedDraftUndo = useBacktestStore((s) => s.clearReplacedDraftUndo)
  const clearPendingSharedStrategy = useBacktestStore((s) => s.clearPendingSharedStrategy)
  const setScript = useBacktestStore((s) => s.setScript)
  const setBlocks = useBacktestStore((s) => s.setBlocks)
  const undoBlocks = useBacktestStore((s) => s.undoBlocks)
  const redoBlocks = useBacktestStore((s) => s.redoBlocks)
  const convertBlocksToScript = useBacktestStore((s) => s.convertBlocksToScript)
  const restoreBlocksFromUndo = useBacktestStore((s) => s.restoreBlocksFromUndo)
  const switchToBlocksFromScript = useBacktestStore((s) => s.switchToBlocksFromScript)
  const restoreSavedScript = useBacktestStore((s) => s.restoreSavedScript)
  const setStrategyName = useBacktestStore((s) => s.setStrategyName)
  const setParam = useBacktestStore((s) => s.setParam)
  const resetParams = useBacktestStore((s) => s.resetParams)
  const applyTemplate = useBacktestStore((s) => s.applyTemplate)
  const updateSettings = useBacktestStore((s) => s.updateSettings)
  const resetSettings = useBacktestStore((s) => s.resetSettings)
  const setBenchmark = useBacktestStore((s) => s.setBenchmark)
  const setAutoUpdate = useBacktestStore((s) => s.setAutoUpdate)
  const markFirstSuccessfulRun = useBacktestStore((s) => s.markFirstSuccessfulRun)
  const setNeeds = useBacktestStore((s) => s.setNeeds)

  const runData = useBacktestRunStore((s) => s.data)
  const runProblem = useBacktestRunStore((s) => s.problem)
  const problemFingerprint = useBacktestRunStore((s) => s.problemFingerprint)
  const problemDataFingerprint = useBacktestRunStore((s) => s.problemDataFingerprint)
  const runError = useBacktestRunStore((s) => s.error)
  const errorFingerprint = useBacktestRunStore((s) => s.errorFingerprint)
  const errorDataFingerprint = useBacktestRunStore((s) => s.errorDataFingerprint)
  const isRunning = useBacktestRunStore((s) => s.isRunning)
  const queued = useBacktestRunStore((s) => s.queued)
  const lastRunId = useBacktestRunStore((s) => s.lastRunId)
  const lastHandledRunIdRef = useRef<string | null>(lastRunId)
  const lastExecutedRequest = useBacktestRunStore((s) => s.lastExecutedRequest)
  const lastFingerprint = useBacktestRunStore((s) => s.lastFingerprint)
  const lastDataFingerprint = useBacktestRunStore((s) => s.lastDataFingerprint)
  const lastAttemptFingerprint = useBacktestRunStore((s) => s.lastAttemptFingerprint)
  const lastAttemptDataFingerprint = useBacktestRunStore((s) => s.lastAttemptDataFingerprint)
  const snapshot = useBacktestRunStore((s) => s.snapshot)
  const runHistory = useBacktestRunStore((s) => s.history)
  const runSeq = useBacktestRunStore((s) => s.runSeq)
  const totalRunCount = useBacktestRunStore((s) => s.totalRunCount)
  const pendingRunTrigger = useBacktestRunStore((s) => s.pendingRunTrigger)
  const clearRunTrigger = useBacktestRunStore((s) => s.clearRunTrigger)
  const togglePinRun = useBacktestRunStore((s) => s.togglePinRun)
  const renameRun = useBacktestRunStore((s) => s.renameRun)
  const removeRun = useBacktestRunStore((s) => s.removeRun)
  const runBacktest = useBacktestRunStore((s) => s.run)
  const cancelRun = useBacktestRunStore((s) => s.cancel)
  const setQueued = useBacktestRunStore((s) => s.setQueued)

  const checkQuery = useScriptCheck(strategy.script)
  const checkResult = checkQuery.data
  const isCurrentScriptChecked = checkQuery.isCurrentScriptChecked

  useEffect(() => {
    if (isCurrentScriptChecked && checkResult && checkResult.ok) {
      setNeeds({
        series: checkResult.series,
        lookbackDays: checkResult.lookback_days,
      })
    }
  }, [isCurrentScriptChecked, checkResult, setNeeds])

  const loadingTickers = useMemo(
    () => getLoadingTickers(neededTickers, statuses),
    [neededTickers, statuses]
  )

  const currentDataFingerprint = useMemo(
    () => buildLoadedDataFingerprint(neededTickers, statuses),
    [neededTickers, statuses]
  )

  const blockIssues = useMemo(
    () =>
      strategy.kind === 'blocks' && strategy.blocks
        ? validateBlocks(strategy.blocks, selectedTickers)
        : [],
    [strategy.kind, strategy.blocks, selectedTickers]
  )

  const percentParams = useMemo(() => {
    if (strategy.kind !== 'blocks' || !strategy.blocks) return undefined
    const { paramMap } = compileBlocksWithMap(strategy.blocks)
    const set = new Set<string>()
    for (const [name, target] of Object.entries(paramMap)) {
      if (isPercentBlockParam(strategy.blocks, target)) set.add(name)
    }
    return set
  }, [strategy.kind, strategy.blocks])

  const { resolved: resolvedParams, adjusted: hadAdjustedScriptParams } = useMemo(() => {
    if (!checkResult?.ok) return { resolved: {}, adjusted: false }
    return resolveScriptParams(checkResult.params, strategy.params)
  }, [checkResult, strategy.params])

  const hasAdjustedBlockParams = useMemo(() => {
    if (strategy.kind !== 'blocks' || !strategy.blocks) return false
    const current = extractBlockParamValues(strategy.blocks)
    return Object.entries(current).some(
      ([name, val]) =>
        blockParamBaseline[name] !== undefined && blockParamBaseline[name] !== val
    )
  }, [strategy.kind, strategy.blocks, blockParamBaseline])

  const effectiveSettings = useMemo(
    () => ({
      ...settings,
      asset_costs: filterAssetCostsForTickers(settings.asset_costs, selectedTickers),
    }),
    [settings, selectedTickers]
  )

  const currentRequest: BacktestRequest = useMemo(
    () => ({
      script: strategy.script,
      params: resolvedParams,
      tickers: selectedTickers.slice(0, MAX_TICKERS),
      start: dateRange.start,
      end: dateRange.end,
      settings: effectiveSettings,
      benchmark,
      base: baseCurrency,
      rf: riskFree,
    }),
    [
      strategy.script,
      resolvedParams,
      selectedTickers,
      dateRange.start,
      dateRange.end,
      effectiveSettings,
      benchmark,
      baseCurrency,
      riskFree,
    ]
  )

  const currentFingerprint = useMemo(
    () => buildRequestFingerprint(currentRequest),
    [currentRequest]
  )

  const needsSynced = useMemo(() => {
    if (!isCurrentScriptChecked || !checkResult?.ok) return false
    if (needs.lookbackDays !== checkResult.lookback_days) return false
    if (needs.series.length !== checkResult.series.length) return false
    return checkResult.series.every(
      (ticker, idx) => needs.series[idx] === ticker && neededTickers.includes(ticker)
    )
  }, [isCurrentScriptChecked, checkResult, needs, neededTickers])

  const hasScriptError = Boolean(isCurrentScriptChecked && checkResult && !checkResult.ok)
  const isScriptEmpty = strategy.script.trim().length === 0

  const hardDisabledReason = useMemo(() => {
    if (selectedTickers.length === 0) return 'Select at least one asset above to run a backtest.'
    if (blockIssues.length > 0) return blockIssues[0].message
    if (isScriptEmpty) return 'Write a strategy script or pick a template.'
    if (hasScriptError) return 'Fix the script error before running.'
    return null
  }, [selectedTickers.length, blockIssues, isScriptEmpty, hasScriptError])

  const waitingReason = useMemo(() => {
    if (hardDisabledReason) return hardDisabledReason
    if (loadingTickers.length > 0) {
      return `Waiting for price history: ${loadingTickers.join(', ')}.`
    }
    return null
  }, [hardDisabledReason, loadingTickers])

  const executeNow = useCallback(() => {
    void runBacktest(
      currentRequest,
      {
        strategyName: strategy.name,
        baseCurrency,
        settings: effectiveSettings,
        strategy,
        benchmark,
      },
      currentDataFingerprint
    )
  }, [
    runBacktest,
    currentRequest,
    strategy,
    baseCurrency,
    effectiveSettings,
    benchmark,
    currentDataFingerprint,
  ])

  const handleCancelRun = useCallback(() => {
    pendingManualScrollRef.current = false
    pendingScrollAfterCollapseRef.current = false
    if (queued && !isRunning) {
      cancelRun(currentFingerprint, null)
    } else {
      cancelRun()
    }
  }, [cancelRun, queued, isRunning, currentFingerprint])

  const focusResultsHeading = useCallback(() => {
    const root = resultsAnchorRef.current
    if (!root) return
    const heading = root.querySelector<HTMLElement>('#bt-sec-summary h2, h2, h3') ?? root
    if (heading !== root && !heading.hasAttribute('tabindex')) {
      heading.setAttribute('tabindex', '-1')
    }
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    // The section, not its heading, carries the margin for the sticky tab bar.
    const section = root.querySelector<HTMLElement>('#bt-sec-summary') ?? heading
    section.scrollIntoView({
      behavior: reduced ? 'auto' : 'smooth',
      block: 'start',
    })
    heading.focus({ preventScroll: true })
  }, [])

  // Turn on "Update automatically" after the first successful run (if user hasn't toggled it yet),
  // collapse editor on narrow screens (<=900px) only on a NEW run id from a manual run,
  // and clear pending scroll refs on error, cancel, or problem response.
  useEffect(() => {
    const wasRunning = prevRunningRef.current
    prevRunningRef.current = isRunning
    if (wasRunning && !isRunning) {
      const isNewSuccess = Boolean(
        !runError &&
          runData &&
          runData.reason === null &&
          lastRunId &&
          lastRunId !== lastHandledRunIdRef.current
      )
      if (isNewSuccess) {
        lastHandledRunIdRef.current = lastRunId
        markFirstSuccessfulRun()
        if (pendingManualScrollRef.current) {
          pendingManualScrollRef.current = false
          if (window.innerWidth <= NARROW_LAYOUT_MAX_PX) {
            setNarrowEditorCollapsed(true)
            setNarrowParamsOpen(false)
            pendingScrollAfterCollapseRef.current = true
          } else if (window.innerWidth < 1200) {
            focusResultsHeading()
          }
        }
      } else {
        pendingManualScrollRef.current = false
        pendingScrollAfterCollapseRef.current = false
      }
    }
  }, [isRunning, runData, runError, lastRunId, markFirstSuccessfulRun, focusResultsHeading])

  useEffect(() => {
    // Wait for the collapsed layout: scrolling before it lands far below the results.
    if (!pendingScrollAfterCollapseRef.current || !narrowEditorCollapsed) return
    pendingScrollAfterCollapseRef.current = false
    const raf = window.requestAnimationFrame(() => {
      focusResultsHeading()
    })
    return () => window.cancelAnimationFrame(raf)
  }, [narrowEditorCollapsed, runData, focusResultsHeading])

  useEffect(() => {
    if (!pendingFocusEditorRef.current || narrowEditorCollapsed) return
    pendingFocusEditorRef.current = false
    const target = editorColRef.current?.querySelector<HTMLElement>(
      '.bt-editor input:not([disabled]):not([type="hidden"]), .bt-editor select:not([disabled]), .bt-editor textarea:not([disabled])'
    )
    target?.focus()
  }, [narrowEditorCollapsed])

  // Fulfill a queued manual run once the current script check passes and all required prices load.
  useEffect(() => {
    if (!queued) return
    if (selectedTickers.length === 0 || isScriptEmpty || blockIssues.length > 0 || hasScriptError) {
      pendingManualScrollRef.current = false
      pendingScrollAfterCollapseRef.current = false
      setQueued(false)
      return
    }
    if (needsSynced && loadingTickers.length === 0) {
      executeNow()
    }
  }, [
    queued,
    selectedTickers.length,
    isScriptEmpty,
    blockIssues.length,
    hasScriptError,
    needsSynced,
    loadingTickers.length,
    executeNow,
    setQueued,
  ])

  const inputsChanged = Boolean(lastFingerprint && lastFingerprint !== currentFingerprint)
  const dataChanged = Boolean(
    lastDataFingerprint && lastDataFingerprint !== currentDataFingerprint
  )
  const hasPriorSuccess = Boolean(runData && runData.reason === null)
  const matchesDisplayedResult = Boolean(hasPriorSuccess && !inputsChanged && !dataChanged)
  const hasEverRun = runSeq > 0 || hasPriorSuccess || lastAttemptFingerprint !== null
  const isStale = Boolean(hasPriorSuccess && (inputsChanged || dataChanged))
  const alreadyAttempted = Boolean(
    lastAttemptFingerprint === currentFingerprint &&
      (lastAttemptDataFingerprint === null ||
        lastAttemptDataFingerprint === currentDataFingerprint)
  )

  // Auto-update debounce: 600ms for blocks/settings/assets/range, 1500ms idle for script edits.
  // Never repeats the exact (request, data) fingerprint of the last attempt.
  useEffect(() => {
    if (!autoUpdate || !hasEverRun) return
    if (alreadyAttempted || matchesDisplayedResult || isRunning || queued) return
    if (hardDisabledReason !== null || !needsSynced || loadingTickers.length > 0) return

    const delay = strategy.kind === 'script' ? AUTO_UPDATE_MS_SCRIPT : AUTO_UPDATE_MS_BLOCKS
    const timer = window.setTimeout(() => {
      executeNow()
    }, delay)
    return () => window.clearTimeout(timer)
  }, [
    autoUpdate,
    hasEverRun,
    alreadyAttempted,
    matchesDisplayedResult,
    isRunning,
    queued,
    hardDisabledReason,
    needsSynced,
    loadingTickers.length,
    strategy.kind,
    currentFingerprint,
    currentDataFingerprint,
    executeNow,
  ])

  const handleRequestRun = useCallback(() => {
    if (hardDisabledReason !== null) return
    pendingManualScrollRef.current = true
    if (needsSynced && loadingTickers.length === 0) {
      executeNow()
    } else {
      setQueued(true)
    }
  }, [hardDisabledReason, needsSynced, loadingTickers.length, executeNow, setQueued])

  // Fulfill command-palette "Run backtest" trigger
  useEffect(() => {
    if (pendingRunTrigger === 0) return
    clearRunTrigger()
    if (hardDisabledReason === null) {
      handleRequestRun()
    }
  }, [pendingRunTrigger, clearRunTrigger, hardDisabledReason, handleRequestRun])

  const handleApplyTemplate = useCallback(
    (template: BacktestTemplate) => {
      applyTemplate(template, selectedTickers)
    },
    [applyTemplate, selectedTickers]
  )

  const handleQuickTemplateRun = (template: BacktestTemplate) => {
    if (selectedTickers.length === 0) return
    pendingManualScrollRef.current = true
    applyTemplate(template, selectedTickers)
    setQueued(true)
  }

  const handleUseSweepParams = useCallback(
    (values: Record<string, number>) => {
      for (const [name, val] of Object.entries(values)) {
        setParam(name, val)
      }
    },
    [setParam]
  )

  const handleUndoReplacedDraft = useCallback(() => {
    const prev = useBacktestStore.getState().replacedDraftUndo
    restoreReplacedDraft()
    if (prev?.market) {
      undoRestoredMarket(prev.market, useMarketStore.getState())
    }
  }, [restoreReplacedDraft])

  const handleConvertScript = useCallback(async (): Promise<ConvertScriptOutcome> => {
    const start = useBacktestStore.getState().strategy
    if (start.kind !== 'script') return { status: 'stale' }
    const from = { strategyId: start.id, script: start.script, params: { ...start.params } }
    const asked = paramsToAsk(isCurrentScriptChecked, checkResult?.ok === true, resolvedParams, start.params)
    const result = await scriptToBlocks(from.script, { ...asked }, postBacktestBlocks)
    if (!result.ok) {
      const now = useBacktestStore.getState().strategy
      const same =
        now.kind === 'script' &&
        now.id === from.strategyId &&
        now.script === from.script &&
        JSON.stringify(now.params) === JSON.stringify(from.params)
      return same ? { status: 'refused', reason: result.reason } : { status: 'stale' }
    }
    return useBacktestStore.getState().applyConvertedBlocks(from, result.blocks)
      ? { status: 'converted', plots: result.plots }
      : { status: 'stale' }
  }, [checkResult, resolvedParams, isCurrentScriptChecked])

  const handleUndoConversion = useCallback((): string | null => {
    const restored = useBacktestStore.getState().undoConvertedScript()
    return restored ? useBacktestStore.getState().strategy.script : null
  }, [])

  useEffect(() => {
    if (
      convertedScriptUndo &&
      (strategy.id !== convertedScriptUndo.strategyId ||
        strategy.kind !== 'blocks' ||
        strategy.script !== convertedScriptUndo.blocksScript)
    ) {
      useBacktestStore.getState().clearConvertedScriptUndo()
    }
  }, [convertedScriptUndo, strategy.id, strategy.kind, strategy.script])

  const handleRestoreRun = useCallback(
    (item: BacktestRunHistoryItem) => {
      if (!item.strategy) return
      const market = useMarketStore.getState()
      const marketUndo = captureMarketUndo(market)
      const uploadedTickers = uploadsQuery.data
        ? new Set(uploadsQuery.data.map((u) => u.ticker))
        : null
      const { goneAssets } = restoreMarketFromRun(item, market, uploadedTickers)
      const goneSuffix =
        goneAssets.length > 0
          ? ` — ${goneAssets.join(', ')} ${goneAssets.length === 1 ? 'is' : 'are'} no longer available and could not be restored`
          : ''
      loadDraft(
        item.strategy,
        item.settings,
        item.benchmark,
        `Restored "${item.name}"${goneSuffix}`,
        { marketUndo, forceUndo: true, markDirty: true }
      )
    },
    [loadDraft, uploadsQuery.data]
  )

  const groupedTemplates = useMemo(() => {
    return TEMPLATE_GROUPS.map((group) => ({
      group,
      items: BACKTEST_TEMPLATES.filter((tpl) => tpl.group === group),
    })).filter((entry) => entry.items.length > 0)
  }, [])

  const activeRunError =
    runError &&
    errorFingerprint === currentFingerprint &&
    errorDataFingerprint === currentDataFingerprint
      ? runError
      : null
  const showProblem = Boolean(
    runProblem &&
      problemFingerprint === currentFingerprint &&
      problemDataFingerprint === currentDataFingerprint
  )
  const problemInfo = showProblem && runProblem ? describeBacktestProblem(runProblem) : null

  const busy = isRunning || queued
  const busyLabel = isRunning
    ? 'Running…'
    : !isCurrentScriptChecked || !needsSynced
      ? 'Checking script…'
      : 'Loading prices…'

  const stratHist = blockHistory[strategy.id]
  const canUndoBlocks = Boolean(stratHist && stratHist.past.length > 0)
  const canRedoBlocks = Boolean(stratHist && stratHist.future.length > 0)
  const hasAnyOutput = Boolean(
    activeRunError || problemInfo || (runData && runData.reason === null) || runHistory.length > 0
  )
  const isDesktopCollapsed = !isNarrow && editorCollapsed
  const isNarrowCollapsed = isNarrow && narrowEditorCollapsed
  const strategySummary = useMemo(() => getStrategyOneSentenceSummary(strategy), [strategy])
  const visibleTemplateGroups =
    isNarrow && !showAllTemplates ? groupedTemplates.slice(0, 1) : groupedTemplates
  const hasParams = Boolean(checkResult?.ok && checkResult.params.length > 0)
  const usesShort = Boolean(
    (checkResult?.ok && checkResult.uses_short) ||
      (strategy.kind === 'blocks' && strategy.blocks?.style === 'pair')
  )

  const layoutClass = isDesktopCollapsed
    ? 'bt-view bt-layout is-editor-collapsed'
    : hasAnyOutput
      ? 'bt-view bt-layout has-results'
      : 'bt-view bt-layout no-results'

  return (
    <div className={layoutClass}>
      <div className="bt-status-live sr-only" aria-live="polite">
        {busy
          ? busyLabel
          : activeRunError
            ? `Backtest failed: ${activeRunError.message}`
            : problemInfo
              ? `${problemInfo.title}: ${problemInfo.detail}`
              : runData?.reason === null
                ? 'Backtest complete.'
                : ''}
      </div>

      <div ref={editorColRef} className="bt-editor-col">
        {isNarrowCollapsed ? (
          <div className="bt-narrow-bar" role="region" aria-label="Collapsed strategy summary">
            <div className="bt-narrow-bar-head">
              <div className="bt-narrow-bar-copy">
                <strong className="bt-narrow-bar-name">{strategy.name}</strong>
                <p className="bt-narrow-bar-summary">{strategySummary}</p>
              </div>
              <div className="bt-narrow-bar-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    pendingFocusEditorRef.current = true
                    setNarrowEditorCollapsed(false)
                  }}
                >
                  Edit strategy
                </button>
                {hasParams ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    aria-expanded={narrowParamsOpen}
                    aria-controls={narrowParamsId}
                    onClick={() => setNarrowParamsOpen((open) => !open)}
                  >
                    <span>Parameters</span>
                    <span aria-hidden="true">{narrowParamsOpen ? ' ▴' : ' ▾'}</span>
                  </button>
                ) : null}
                {busy ? (
                  <button type="button" className="btn btn-sm" onClick={handleCancelRun}>
                    Cancel
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy || hardDisabledReason !== null}
                  title={hardDisabledReason ?? 'Run backtest'}
                  onClick={handleRequestRun}
                >
                  {busy ? busyLabel : 'Run backtest'}
                </button>
              </div>
            </div>
            {waitingReason ? (
              <p className="bt-disabled-reason bt-narrow-bar-reason" role="status">
                {waitingReason}
              </p>
            ) : null}
            {hasParams && narrowParamsOpen && checkResult?.ok ? (
              <div id={narrowParamsId} className="bt-narrow-bar-params">
                <ParameterControls
                  params={checkResult.params}
                  values={resolvedParams}
                  hasAdjustedSaved={
                    strategy.kind === 'blocks' ? hasAdjustedBlockParams : hadAdjustedScriptParams
                  }
                  percentParams={percentParams}
                  disabled={!isCurrentScriptChecked}
                  onChange={setParam}
                  onReset={resetParams}
                />
              </div>
            ) : null}
          </div>
        ) : isDesktopCollapsed ? (
          <div className="bt-collapsed-bar">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setEditorCollapsed(false)}
            >
              Show editor →
            </button>
            <span className="bt-collapsed-name">{strategy.name}</span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy || hardDisabledReason !== null}
              onClick={handleRequestRun}
            >
              {busy ? busyLabel : 'Run backtest'}
            </button>
          </div>
        ) : (
          <Card
            title="Backtest Strategy"
            subtitle={
              <span>
                Tests the{' '}
                <strong className="mono">
                  {selectedTickers.length} {selectedTickers.length === 1 ? 'asset' : 'assets'}
                </strong>{' '}
                above, over the range above (
                <span className="mono">
                  {formatRequestedRange(dateRange.start, dateRange.end)}
                </span>
                ){baseCurrency ? ` · base ${baseCurrency}` : ''}
                {riskFree === 'tbill' ? ' · T-bill cash yield' : ''}.
              </span>
            }
            actions={
              <div className="bt-run-actions">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm bt-collapse-btn"
                  title="Collapse editor to widen results"
                  onClick={() => setEditorCollapsed(true)}
                >
                  Hide editor
                </button>
                <label htmlFor={autoId} className="bt-auto-toggle">
                  <input
                    id={autoId}
                    type="checkbox"
                    checked={Boolean(autoUpdate)}
                    onChange={(e) => setAutoUpdate(e.target.checked)}
                  />
                  <span>Update automatically</span>
                </label>
                {busy ? (
                  <button type="button" className="btn btn-sm" onClick={handleCancelRun}>
                    Cancel
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || hardDisabledReason !== null}
                  title={hardDisabledReason ?? 'Run backtest (Ctrl/Cmd+Enter)'}
                  onClick={handleRequestRun}
                >
                  {busy ? (
                    <>
                      <span className="spinner" aria-hidden="true" />
                      <span>{busyLabel}</span>
                    </>
                  ) : (
                    'Run backtest'
                  )}
                </button>
              </div>
            }
          >
            {waitingReason ? (
              <p className="bt-disabled-reason" role="status">
                {waitingReason}
              </p>
            ) : null}

            {pendingSharedStrategy ? (
              <div className="bt-shared-banner" role="region" aria-label="Shared strategy">
                <div className="bt-shared-banner-text">
                  <strong>Shared strategy: {pendingSharedStrategy.strategy.name}</strong>
                  <span>
                    Opened from a shared link. Your current draft has not been overwritten, and
                    nothing has been run automatically.
                  </span>
                </div>
                <div className="bt-shared-banner-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      loadDraft(
                        pendingSharedStrategy.strategy,
                        pendingSharedStrategy.settings,
                        pendingSharedStrategy.benchmark,
                        `Loaded shared strategy "${pendingSharedStrategy.strategy.name}"`,
                        { forceUndo: true, markDirty: true }
                      )
                      clearPendingSharedStrategy()
                    }}
                  >
                    Load into editor
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={clearPendingSharedStrategy}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            ) : sharedStrategyError ? (
              <div className="bt-notice bt-notice--warning" role="status">
                <span>{sharedStrategyError}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={clearPendingSharedStrategy}
                >
                  Dismiss
                </button>
              </div>
            ) : null}

            <SavedStrategiesBar
              strategy={strategy}
              settings={settings}
              benchmark={benchmark}
              isDirty={dirty}
              onLoadDraft={loadDraft}
              onStrategyIdChanged={markSavedIdentity}
            />

            {replacedDraftUndo ? (
              <div className="bt-undo-toast bt-draft-undo-toast" role="status">
                <span>{replacedDraftUndo.label}.</span>
                <button type="button" className="btn btn-sm" onClick={handleUndoReplacedDraft}>
                  Undo
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  aria-label="Dismiss undo notice"
                  onClick={clearReplacedDraftUndo}
                >
                  ×
                </button>
              </div>
            ) : null}

            <StrategyEditor
              strategyId={strategy.id}
              strategyName={strategy.name}
              strategyKind={strategy.kind}
              script={strategy.script}
              blocks={strategy.blocks}
              blockIssues={blockIssues}
              canUndoBlocks={canUndoBlocks}
              canRedoBlocks={canRedoBlocks}
              hasDetachedBlocksUndo={detachedBlocksUndo !== null}
              hasSavedScriptUndo={Boolean(strategy.keptScript)}
              hasConvertedUndo={convertedScriptUndo !== null}
              onConvertScriptToBlocks={handleConvertScript}
              onUndoConversion={handleUndoConversion}
              checkResult={checkResult}
              isChecking={checkQuery.isFetching || checkQuery.isPendingDebounce}
              onChangeName={setStrategyName}
              onChangeScript={setScript}
              onChangeBlocks={setBlocks}
              onUndoBlocks={undoBlocks}
              onRedoBlocks={redoBlocks}
              onConvertToScript={convertBlocksToScript}
              onRestoreBlocks={restoreBlocksFromUndo}
              onSwitchToBlocksFromScript={switchToBlocksFromScript}
              onRestoreSavedScript={restoreSavedScript}
              onApplyTemplate={handleApplyTemplate}
              onRunShortcut={() => {
                if (!busy && hardDisabledReason === null) {
                  handleRequestRun()
                }
              }}
            />

            {checkResult?.ok ? (
              <ParameterControls
                params={checkResult.params}
                values={resolvedParams}
                hasAdjustedSaved={
                  strategy.kind === 'blocks' ? hasAdjustedBlockParams : hadAdjustedScriptParams
                }
                percentParams={percentParams}
                disabled={!isCurrentScriptChecked}
                onChange={setParam}
                onReset={resetParams}
              />
            ) : null}

            <AssumptionsPanel
              settings={settings}
              benchmark={benchmark}
              selectedTickers={selectedTickers}
              usesShort={usesShort}
              onUpdateSettings={updateSettings}
              onChangeBenchmark={setBenchmark}
              onReset={resetSettings}
            />
          </Card>
        )}
      </div>

      <div
        ref={resultsAnchorRef}
        tabIndex={-1}
        className="bt-results-col"
        aria-label="Backtest output"
      >
        {activeRunError ? (
          <Card
            title="Backtest Error"
            status="error"
            errorMessage={activeRunError.message}
            onRetry={handleRequestRun}
          />
        ) : null}

        {problemInfo ? (
          <Card title={problemInfo.title} status="ready">
            <div className="bt-problem-box" role="alert">
              <p className="bt-problem-detail">{problemInfo.detail}</p>
              <p className="bt-problem-next">{problemInfo.nextStep}</p>
            </div>
          </Card>
        ) : null}

        {runData && runData.reason === null ? (
          <>
            <BacktestResults
              result={runData}
              strategyName={snapshot?.strategyName ?? strategy.name}
              strategy={snapshot?.strategy ?? strategy}
              settings={snapshot?.settings ?? settings}
              benchmark={snapshot ? (snapshot.benchmark ?? null) : benchmark}
              baseCurrency={snapshot ? snapshot.baseCurrency : baseCurrency}
              isStale={isStale}
              fromEarlierRun={Boolean(problemInfo || activeRunError)}
              isRunning={isRunning}
            />
            <HoldUpSection
              result={runData}
              executedRequest={lastExecutedRequest ?? currentRequest}
              draftScript={strategy.script}
              runId={lastRunId ?? lastFingerprint ?? currentFingerprint}
              strategyName={snapshot?.strategyName ?? strategy.name}
              onUseParams={handleUseSweepParams}
            />
          </>
        ) : !activeRunError && !problemInfo && runHistory.length === 0 ? (
          <Card
            title="Try a Strategy"
            subtitle="Pick any template to load and run in one click, or build your own in the editor."
          >
            <div className="bt-starter-groups">
              {visibleTemplateGroups.map(({ group, items }) => (
                <div key={group} className="bt-starter-section">
                  <h3 className="bt-starter-section-title">{group}</h3>
                  <div className="bt-starter-grid">
                    {items.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        className="bt-starter-card"
                        disabled={busy || selectedTickers.length === 0}
                        onClick={() => handleQuickTemplateRun(tpl)}
                      >
                        <span className="bt-starter-name">
                          {tpl.name}
                          {tpl.blocks ? <span className="bt-blocks-badge">Blocks</span> : null}
                        </span>
                        <span className="bt-starter-summary">{tpl.summary}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {isNarrow && groupedTemplates.length > 1 ? (
                <div className="bt-starter-more-row">
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-expanded={showAllTemplates}
                    onClick={() => setShowAllTemplates((prev) => !prev)}
                  >
                    {showAllTemplates ? 'Show fewer templates' : 'Show all templates'}
                  </button>
                </div>
              ) : null}
            </div>
          </Card>
        ) : null}

        {(runData && runData.reason === null) || runHistory.length > 0 ? (
          <BacktestCompare
            history={runHistory}
            totalRunCount={totalRunCount}
            onTogglePin={togglePinRun}
            onRename={renameRun}
            onRemove={removeRun}
            onRestore={handleRestoreRun}
          />
        ) : null}
      </div>
    </div>
  )
}
