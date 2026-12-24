import React, { useCallback, useEffect, useMemo } from 'react'
import '../../backtest.css'
import { useScriptCheck, type BacktestRequest } from '../../api/backtestApi.ts'
import { useBacktestRunStore } from '../../store/useBacktestRunStore.ts'
import { useBacktestStore } from '../../store/useBacktestStore.ts'
import { useMarketStore, useResolvedDateRange } from '../../store/useMarketStore.ts'
import { validateBlocks } from '../../utils/backtest/blocks.ts'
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
  getTemplateById,
  SUGGESTED_TEMPLATE_IDS,
  type BacktestTemplate,
} from '../../utils/backtest/templates.ts'
import type { TickerIngestionStatus } from '../../utils/ingestion.ts'
import Card from '../Card.tsx'
import AssumptionsPanel from './AssumptionsPanel.tsx'
import BacktestResults from './BacktestResults.tsx'
import ParameterControls from './ParameterControls.tsx'
import StrategyEditor from './StrategyEditor.tsx'

export interface BacktestViewProps {
  statuses: Readonly<Record<string, TickerIngestionStatus>>
  neededTickers: readonly string[]
}

export default function BacktestView({ statuses, neededTickers }: BacktestViewProps) {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const dateRange = useResolvedDateRange()
  const baseCurrency = useMarketStore((s) => s.baseCurrency)
  const riskFree = useMarketStore((s) => s.riskFree)

  const strategy = useBacktestStore((s) => s.strategy)
  const settings = useBacktestStore((s) => s.settings)
  const benchmark = useBacktestStore((s) => s.benchmark)
  const needs = useBacktestStore((s) => s.needs)
  const detachedBlocksUndo = useBacktestStore((s) => s.detachedBlocksUndo)
  const setScript = useBacktestStore((s) => s.setScript)
  const setBlocks = useBacktestStore((s) => s.setBlocks)
  const convertBlocksToScript = useBacktestStore((s) => s.convertBlocksToScript)
  const restoreBlocksFromUndo = useBacktestStore((s) => s.restoreBlocksFromUndo)
  const switchToNewBlocks = useBacktestStore((s) => s.switchToNewBlocks)
  const setStrategyName = useBacktestStore((s) => s.setStrategyName)
  const setParam = useBacktestStore((s) => s.setParam)
  const resetParams = useBacktestStore((s) => s.resetParams)
  const applyTemplate = useBacktestStore((s) => s.applyTemplate)
  const updateSettings = useBacktestStore((s) => s.updateSettings)
  const resetSettings = useBacktestStore((s) => s.resetSettings)
  const setBenchmark = useBacktestStore((s) => s.setBenchmark)
  const setNeeds = useBacktestStore((s) => s.setNeeds)

  const runData = useBacktestRunStore((s) => s.data)
  const runError = useBacktestRunStore((s) => s.error)
  const isRunning = useBacktestRunStore((s) => s.isRunning)
  const queued = useBacktestRunStore((s) => s.queued)
  const lastFingerprint = useBacktestRunStore((s) => s.lastFingerprint)
  const lastDataFingerprint = useBacktestRunStore((s) => s.lastDataFingerprint)
  const snapshot = useBacktestRunStore((s) => s.snapshot)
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

  const { resolved: resolvedParams, adjusted: hadAdjustedParams } = useMemo(() => {
    if (!checkResult?.ok) return { resolved: {}, adjusted: false }
    return resolveScriptParams(checkResult.params, strategy.params)
  }, [checkResult, strategy.params])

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
  const blockIssues = useMemo(
    () => (strategy.kind === 'blocks' && strategy.blocks ? validateBlocks(strategy.blocks) : []),
    [strategy.kind, strategy.blocks]
  )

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
      },
      currentDataFingerprint
    )
  }, [runBacktest, currentRequest, strategy.name, baseCurrency, settings, currentDataFingerprint])

  // Fulfill a queued run once the current script check passes and all required prices have loaded.
  useEffect(() => {
    if (!queued) return
    if (selectedTickers.length === 0 || isScriptEmpty) {
      setQueued(false)
      return
    }
    if (hasScriptError) {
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
    hasScriptError,
    needsSynced,
    loadingTickers.length,
    executeNow,
    setQueued,
  ])

  const handleRequestRun = useCallback(() => {
    if (hardDisabledReason !== null) return
    if (needsSynced && loadingTickers.length === 0) {
      executeNow()
    } else {
      setQueued(true)
    }
  }, [hardDisabledReason, needsSynced, loadingTickers.length, executeNow, setQueued])

  const handleQuickTemplateRun = (template: BacktestTemplate) => {
    if (selectedTickers.length === 0) return
    applyTemplate(template)
    setQueued(true)
  }

  const suggestedTemplates = useMemo(
    () =>
      SUGGESTED_TEMPLATE_IDS.map((id) => getTemplateById(id)).filter(
        (t): t is BacktestTemplate => Boolean(t)
      ),
    []
  )

  const inputsChanged = Boolean(lastFingerprint && lastFingerprint !== currentFingerprint)
  const dataChanged = Boolean(
    lastDataFingerprint && lastDataFingerprint !== currentDataFingerprint
  )
  const isStale = Boolean(runData && runData.reason === null && (inputsChanged || dataChanged))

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

  return (
    <div className="workspace-stack bt-view">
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

        <StrategyEditor
          strategyId={strategy.id}
          strategyName={strategy.name}
          strategyKind={strategy.kind}
          script={strategy.script}
          blocks={strategy.blocks}
          hasDetachedBlocksUndo={detachedBlocksUndo !== null}
          checkResult={checkResult}
          isChecking={checkQuery.isFetching || checkQuery.isPendingDebounce}
          onChangeName={setStrategyName}
          onChangeScript={setScript}
          onChangeBlocks={setBlocks}
          onConvertToScript={convertBlocksToScript}
          onRestoreBlocks={restoreBlocksFromUndo}
          onSwitchToNewBlocks={switchToNewBlocks}
          onApplyTemplate={applyTemplate}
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
            hasAdjustedSaved={hadAdjustedParams}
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
        <BacktestResults
          result={runData}
          strategyName={snapshot?.strategyName ?? strategy.name}
          baseCurrency={snapshot ? snapshot.baseCurrency : baseCurrency}
          isStale={isStale}
          isRunning={isRunning}
        />
      ) : !runError && !problemInfo ? (
        <Card
          title="Try a Strategy"
          subtitle="Pick a starter template to load and run in one click, or edit the script above."
        >
          <div className="bt-starter-grid">
            {suggestedTemplates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className="bt-starter-card"
                disabled={busy || selectedTickers.length === 0}
                onClick={() => handleQuickTemplateRun(tpl)}
              >
                <span className="bt-starter-group">
                  {tpl.group}
                  {tpl.blocks ? <span className="bt-blocks-badge">Blocks</span> : null}
                </span>
                <span className="bt-starter-name">{tpl.name}</span>
                <span className="bt-starter-summary">{tpl.summary}</span>
                <span className="bt-starter-cta">Load &amp; run →</span>
              </button>
            ))}
          </div>
        </Card>
      ) : null}
    </div>
  )
}
