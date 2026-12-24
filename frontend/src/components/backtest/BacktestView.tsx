import React, { useCallback, useEffect, useMemo, useState } from 'react'
import '../../backtest.css'
import {
  useBacktestRun,
  useScriptCheck,
  type BacktestRequest,
} from '../../api/backtestApi.ts'
import { useBacktestStore } from '../../store/useBacktestStore.ts'
import { useMarketStore, useResolvedDateRange } from '../../store/useMarketStore.ts'
import { getLoadingTickers } from '../../utils/backtest/loading.ts'
import {
  buildRequestFingerprint,
  describeBacktestProblem,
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
  const setScript = useBacktestStore((s) => s.setScript)
  const setStrategyName = useBacktestStore((s) => s.setStrategyName)
  const setParam = useBacktestStore((s) => s.setParam)
  const resetParams = useBacktestStore((s) => s.resetParams)
  const applyTemplate = useBacktestStore((s) => s.applyTemplate)
  const updateSettings = useBacktestStore((s) => s.updateSettings)
  const resetSettings = useBacktestStore((s) => s.resetSettings)
  const setBenchmark = useBacktestStore((s) => s.setBenchmark)
  const setNeeds = useBacktestStore((s) => s.setNeeds)

  const checkQuery = useScriptCheck(strategy.script, strategy.params)
  const checkResult = checkQuery.data
  const { run, cancel, data: runData, error: runError, isRunning } = useBacktestRun()
  const [lastFingerprint, setLastFingerprint] = useState<string | null>(null)

  useEffect(() => {
    if (checkResult && checkResult.ok) {
      setNeeds({
        series: checkResult.series,
        lookbackDays: checkResult.lookback_days,
      })
    }
  }, [checkResult, setNeeds])

  const loadingTickers = useMemo(
    () => getLoadingTickers(neededTickers, statuses),
    [neededTickers, statuses]
  )

  const resolvedParams = useMemo(() => {
    if (!checkResult?.ok) return strategy.params
    const validNames = new Set(checkResult.params.map((p) => p.name))
    const next: Record<string, number> = {}
    for (const [key, val] of Object.entries(strategy.params)) {
      if (validNames.has(key) && Number.isFinite(val)) next[key] = val
    }
    return next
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

  const hasScriptError = Boolean(checkResult && !checkResult.ok)
  const isScriptEmpty = strategy.script.trim().length === 0

  const disabledReason = useMemo(() => {
    if (selectedTickers.length === 0) return 'Select at least one asset above to run a backtest.'
    if (loadingTickers.length > 0) {
      return `Waiting for price history: ${loadingTickers.join(', ')}.`
    }
    if (isScriptEmpty) return 'Write a strategy script or pick a template.'
    if (hasScriptError) return 'Fix the script error before running.'
    return null
  }, [selectedTickers.length, loadingTickers, isScriptEmpty, hasScriptError])

  const handleRun = useCallback(
    async (overrideRequest?: BacktestRequest) => {
      const req = overrideRequest ?? currentRequest
      const fp = buildRequestFingerprint(req)
      const res = await run(req)
      if (res) {
        setLastFingerprint(fp)
      }
    },
    [currentRequest, run]
  )

  const handleQuickTemplateRun = (template: BacktestTemplate) => {
    applyTemplate(template)
    const nextSettings = template.settings ? { ...settings, ...template.settings } : settings
    const req: BacktestRequest = {
      script: template.script,
      params: {},
      tickers: selectedTickers,
      start: dateRange.start,
      end: dateRange.end,
      settings: nextSettings,
      benchmark,
      base: baseCurrency,
      rf: riskFree,
    }
    if (loadingTickers.length === 0 && selectedTickers.length > 0) {
      void handleRun(req)
    }
  }

  const suggestedTemplates = useMemo(
    () =>
      SUGGESTED_TEMPLATE_IDS.map((id) => getTemplateById(id)).filter(
        (t): t is BacktestTemplate => Boolean(t)
      ),
    []
  )

  const isStale = Boolean(
    runData && runData.reason === null && lastFingerprint && lastFingerprint !== currentFingerprint
  )

  const problemInfo =
    runData && runData.reason !== null ? describeBacktestProblem(runData) : null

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
            {isRunning ? (
              <button type="button" className="btn btn-sm" onClick={cancel}>
                Cancel
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-primary"
              disabled={isRunning || disabledReason !== null}
              title={disabledReason ?? 'Run backtest (Ctrl/Cmd+Enter)'}
              onClick={() => void handleRun()}
            >
              {isRunning ? (
                <>
                  <span className="spinner" aria-hidden="true" />
                  <span>Running…</span>
                </>
              ) : (
                'Run backtest'
              )}
            </button>
          </div>
        }
      >
        <div className="bt-status-live sr-only" aria-live="polite">
          {isRunning
            ? 'Running backtest…'
            : runError
              ? `Backtest failed: ${runError.message}`
              : runData?.reason === null
                ? 'Backtest complete.'
                : ''}
        </div>

        {disabledReason ? (
          <p className="bt-disabled-reason" role="status">
            {disabledReason}
          </p>
        ) : null}

        <StrategyEditor
          strategyId={strategy.id}
          strategyName={strategy.name}
          script={strategy.script}
          checkResult={checkResult}
          isChecking={checkQuery.isFetching || checkQuery.isPendingDebounce}
          onChangeName={setStrategyName}
          onChangeScript={setScript}
          onApplyTemplate={applyTemplate}
          onRunShortcut={() => {
            if (!isRunning && disabledReason === null) {
              void handleRun()
            }
          }}
        />

        {checkResult?.ok ? (
          <ParameterControls
            params={checkResult.params}
            values={strategy.params}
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
          onRetry={() => void handleRun()}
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
          strategyName={strategy.name}
          baseCurrency={baseCurrency}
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
                disabled={isRunning || loadingTickers.length > 0 || selectedTickers.length === 0}
                onClick={() => handleQuickTemplateRun(tpl)}
              >
                <span className="bt-starter-group">{tpl.group}</span>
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
