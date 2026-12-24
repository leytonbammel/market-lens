import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import '../../backtest.css'
import { useScriptCheck, type BacktestRequest } from '../../api/backtestApi.ts'
import { useBacktestRunStore } from '../../store/useBacktestRunStore.ts'
import { useBacktestStore } from '../../store/useBacktestStore.ts'
import { useMarketStore, useResolvedDateRange } from '../../store/useMarketStore.ts'
import {
  compileBlocksWithMap,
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
import {
  BACKTEST_TEMPLATES,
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
import StrategyEditor, { TEMPLATE_GROUPS } from './StrategyEditor.tsx'

export interface BacktestViewProps {
  statuses: Readonly<Record<string, TickerIngestionStatus>>
  neededTickers: readonly string[]
}

const AUTO_UPDATE_MS_BLOCKS = 600
const AUTO_UPDATE_MS_SCRIPT = 1500

export default function BacktestView({ statuses, neededTickers }: BacktestViewProps) {
  const autoId = useId()
  const resultsAnchorRef = useRef<HTMLDivElement>(null)
  const pendingManualScrollRef = useRef(false)
  const prevRunningRef = useRef(false)

  const [editorCollapsed, setEditorCollapsed] = useState(false)

  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const dateRange = useResolvedDateRange()
  const baseCurrency = useMarketStore((s) => s.baseCurrency)
  const riskFree = useMarketStore((s) => s.riskFree)

  const strategy = useBacktestStore((s) => s.strategy)
  const settings = useBacktestStore((s) => s.settings)
  const benchmark = useBacktestStore((s) => s.benchmark)
  const autoUpdate = useBacktestStore((s) => s.autoUpdate)
  const needs = useBacktestStore((s) => s.needs)
  const detachedBlocksUndo = useBacktestStore((s) => s.detachedBlocksUndo)
  const savedScriptUndo = useBacktestStore((s) => s.savedScriptUndo)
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
  const runError = useBacktestRunStore((s) => s.error)
  const isRunning = useBacktestRunStore((s) => s.isRunning)
  const queued = useBacktestRunStore((s) => s.queued)
  const lastRunId = useBacktestRunStore((s) => s.lastRunId)
  const lastExecutedRequest = useBacktestRunStore((s) => s.lastExecutedRequest)
  const lastFingerprint = useBacktestRunStore((s) => s.lastFingerprint)
  const lastDataFingerprint = useBacktestRunStore((s) => s.lastDataFingerprint)
  const snapshot = useBacktestRunStore((s) => s.snapshot)
  const runHistory = useBacktestRunStore((s) => s.history)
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
    () => (strategy.kind === 'blocks' && strategy.blocks ? validateBlocks(strategy.blocks) : []),
    [strategy.kind, strategy.blocks]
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

  const currentRequest: BacktestRequest = useMemo(
    () => ({
      script: strategy.script,
      params: resolvedParams,
      tickers: selectedTickers,
      start: dateRange.start,
      end: dateRange.end,
      settings,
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
      settings,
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
        settings,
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
    settings,
    benchmark,
    currentDataFingerprint,
  ])

  // Turn on "Update automatically" after the first successful run (if user hasn't toggled it yet),
  // and on narrow screens (<1200px) scroll results into view and focus the heading after manual run.
  useEffect(() => {
    const wasRunning = prevRunningRef.current
    prevRunningRef.current = isRunning
    if (wasRunning && !isRunning && runData && runData.reason === null) {
      markFirstSuccessfulRun()
      if (pendingManualScrollRef.current) {
        pendingManualScrollRef.current = false
        if (window.innerWidth < 1200 && resultsAnchorRef.current) {
          const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
          resultsAnchorRef.current.scrollIntoView({
            behavior: reduced ? 'auto' : 'smooth',
            block: 'start',
          })
          resultsAnchorRef.current.focus({ preventScroll: true })
        }
      }
    }
  }, [isRunning, runData, markFirstSuccessfulRun])

  // Fulfill a queued manual run once the current script check passes and all required prices load.
  useEffect(() => {
    if (!queued) return
    if (selectedTickers.length === 0 || isScriptEmpty || blockIssues.length > 0 || hasScriptError) {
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
  const isStale = Boolean(hasPriorSuccess && (inputsChanged || dataChanged))

  // Auto-update debounce: 600ms for blocks/settings/assets/range, 1500ms idle for script edits.
  useEffect(() => {
    if (!autoUpdate || !hasPriorSuccess) return
    if (!isStale || isRunning || queued) return
    if (hardDisabledReason !== null || !needsSynced || loadingTickers.length > 0) return

    const delay = strategy.kind === 'script' ? AUTO_UPDATE_MS_SCRIPT : AUTO_UPDATE_MS_BLOCKS
    const timer = window.setTimeout(() => {
      executeNow()
    }, delay)
    return () => window.clearTimeout(timer)
  }, [
    autoUpdate,
    hasPriorSuccess,
    isStale,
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

  const groupedTemplates = useMemo(() => {
    return TEMPLATE_GROUPS.map((group) => ({
      group,
      items: BACKTEST_TEMPLATES.filter((tpl) => tpl.group === group),
    })).filter((entry) => entry.items.length > 0)
  }, [])

  const showProblem = Boolean(
    runData && runData.reason !== null && !inputsChanged && !dataChanged
  )
  const problemInfo =
    showProblem && runData && runData.reason !== null ? describeBacktestProblem(runData) : null

  const busy = isRunning || queued
  const busyLabel = isRunning
    ? 'Running…'
    : !isCurrentScriptChecked || !needsSynced
      ? 'Checking script…'
      : 'Loading prices…'

  const stratHist = blockHistory[strategy.id]
  const canUndoBlocks = Boolean(stratHist && stratHist.past.length > 0)
  const canRedoBlocks = Boolean(stratHist && stratHist.future.length > 0)
  const hasAnyOutput = Boolean(runError || problemInfo || (runData && runData.reason === null))

  const layoutClass = editorCollapsed
    ? 'bt-view bt-layout is-editor-collapsed'
    : hasAnyOutput
      ? 'bt-view bt-layout has-results'
      : 'bt-view bt-layout no-results'

  return (
    <div className={layoutClass}>
      <div className="bt-editor-col">
        {editorCollapsed ? (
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
                  {dateRange.start} to {dateRange.end}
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
                  <button type="button" className="btn btn-sm" onClick={cancelRun}>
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
            <div className="bt-status-live sr-only" aria-live="polite">
              {busy
                ? busyLabel
                : runError
                  ? `Backtest failed: ${runError.message}`
                  : runData?.reason === null
                    ? 'Backtest complete.'
                    : ''}
            </div>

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
                        pendingSharedStrategy.benchmark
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
                <button type="button" className="btn btn-sm" onClick={restoreReplacedDraft}>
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
              hasSavedScriptUndo={savedScriptUndo !== null}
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
              usesShort={Boolean(checkResult?.ok && checkResult.uses_short)}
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
        {runError ? (
          <Card
            title="Backtest Error"
            status="error"
            errorMessage={runError.message}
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
              benchmark={snapshot?.benchmark ?? benchmark}
              baseCurrency={snapshot ? snapshot.baseCurrency : baseCurrency}
              isStale={isStale}
              isRunning={isRunning}
            />
            <HoldUpSection
              result={runData}
              executedRequest={lastExecutedRequest ?? currentRequest}
              runId={lastRunId ?? lastFingerprint ?? currentFingerprint}
              strategyName={snapshot?.strategyName ?? strategy.name}
              onUseParams={handleUseSweepParams}
            />
            <BacktestCompare
              history={runHistory}
              totalRunCount={totalRunCount}
              onTogglePin={togglePinRun}
              onRename={renameRun}
              onRemove={removeRun}
              onRestore={(item) => {
                if (item.strategy) {
                  loadDraft(
                    item.strategy,
                    item.settings,
                    item.benchmark,
                    `Restored "${item.name}"`
                  )
                }
              }}
            />
          </>
        ) : !runError && !problemInfo ? (
          <Card
            title="Try a Strategy"
            subtitle="Pick any template to load and run in one click, or build your own in the editor."
          >
            <div className="bt-starter-groups">
              {groupedTemplates.map(({ group, items }) => (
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
            </div>
          </Card>
        ) : null}
      </div>
    </div>
  )
}
