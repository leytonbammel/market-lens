import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  postBacktestStress,
  postBacktestSweep,
  type BacktestRequest,
  type BacktestSuccessResponse,
  type StressResponse,
  type SweepResponse,
} from '../../api/backtestApi.ts'
import {
  canApplySweepParams,
  CHECK_STATUS_LABELS,
  defaultSweepGrid,
  evaluateHoldUpChecklist,
  type CheckStatus,
} from '../../utils/backtest/holdUp.ts'
import Card from '../Card.tsx'
import FallsAndRollingPanel from './FallsAndRollingPanel.tsx'
import LuckPanel from './LuckPanel.tsx'
import StressPanel from './StressPanel.tsx'
import SweepPanel from './SweepPanel.tsx'
import WalkForwardPanel from './WalkForwardPanel.tsx'

export type HoldUpTab = 'stress' | 'sweep' | 'walk_forward' | 'luck' | 'falls'

export interface HoldUpSectionProps {
  result: BacktestSuccessResponse
  executedRequest: BacktestRequest
  draftScript: string
  runId: string
  strategyName: string
  onUseParams: (values: Record<string, number>) => void
}

const SUB_TABS: ReadonlyArray<{ id: HoldUpTab; label: string }> = [
  { id: 'stress', label: 'Changed assumptions' },
  { id: 'sweep', label: 'Parameters' },
  { id: 'walk_forward', label: 'Walk-forward' },
  { id: 'luck', label: 'Range & timing' },
  { id: 'falls', label: 'Falls & 1-year' },
]

function statusDotClass(status: CheckStatus): string {
  if (status === 'held_up') return 'status-dot--good'
  if (status === 'mixed') return 'status-dot--warning'
  if (status === 'did_not') return 'status-dot--critical'
  return 'status-dot--muted'
}

export default function HoldUpSection({
  result,
  executedRequest,
  draftScript,
  runId,
  strategyName,
  onUseParams,
}: HoldUpSectionProps) {
  const [activeTab, setActiveTab] = useState<HoldUpTab>('stress')
  const [stressState, setStressState] = useState<{
    runId: string
    data: StressResponse
  } | null>(null)
  const [stressLoading, setStressLoading] = useState(false)
  const [stressError, setStressError] = useState<Error | null>(null)

  const [sweepState, setSweepState] = useState<{
    runId: string
    script: string
    data: SweepResponse
  } | null>(null)
  const [sweepLoading, setSweepLoading] = useState(false)
  const [sweepError, setSweepError] = useState<Error | null>(null)

  const stressAbortRef = useRef<AbortController | null>(null)
  const sweepAbortRef = useRef<AbortController | null>(null)
  // Which check "Run all checks" is at. The number tells an earlier, cancelled round from this one.
  const [allStep, setAllStep] = useState<'stress' | 'sweep' | null>(null)
  const allRoundRef = useRef(0)

  // Clear in-flight and cached stress/sweep whenever a different run is displayed
  useEffect(() => {
    stressAbortRef.current?.abort()
    sweepAbortRef.current?.abort()
    allRoundRef.current += 1
    setAllStep(null)
    setStressState(null)
    setStressError(null)
    setStressLoading(false)
    setSweepState(null)
    setSweepError(null)
    setSweepLoading(false)
  }, [runId])

  useEffect(() => {
    return () => {
      stressAbortRef.current?.abort()
      sweepAbortRef.current?.abort()
      allRoundRef.current += 1
    }
  }, [])

  const stress = stressState?.runId === runId ? stressState.data : null
  const sweep = sweepState?.runId === runId ? sweepState.data : null
  const sweptScript = sweepState?.runId === runId ? sweepState.script : null
  const useParamsCheck = useMemo(
    () => canApplySweepParams(sweptScript, draftScript),
    [sweptScript, draftScript]
  )

  const handleRunStress = useCallback(async () => {
    stressAbortRef.current?.abort()
    const ctrl = new AbortController()
    stressAbortRef.current = ctrl
    const targetRunId = runId
    setStressLoading(true)
    setStressError(null)
    try {
      const res = await postBacktestStress(executedRequest, ctrl.signal)
      if (!ctrl.signal.aborted) {
        setStressState({ runId: targetRunId, data: res })
        setStressLoading(false)
      }
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setStressError(err instanceof Error ? err : new Error(String(err)))
        setStressLoading(false)
      }
    }
  }, [executedRequest, runId])

  const handleRunSweep = useCallback(
    async (grid: Record<string, number[]>) => {
      sweepAbortRef.current?.abort()
      const ctrl = new AbortController()
      sweepAbortRef.current = ctrl
      const targetRunId = runId
      const targetScript = executedRequest.script
      setSweepLoading(true)
      setSweepError(null)
      try {
        const res = await postBacktestSweep({ ...executedRequest, grid }, ctrl.signal)
        if (!ctrl.signal.aborted) {
          setSweepState({ runId: targetRunId, script: targetScript, data: res })
          setSweepLoading(false)
        }
      } catch (err) {
        if (!ctrl.signal.aborted) {
          setSweepError(err instanceof Error ? err : new Error(String(err)))
          setSweepLoading(false)
        }
      }
    },
    [executedRequest, runId]
  )

  const defaultGrid = useMemo(
    () => defaultSweepGrid(result.params, result.tickers.length),
    [result.params, result.tickers.length]
  )
  const missingStress = stress === null || stress.reason !== null
  const missingSweep = (sweep === null || sweep.reason !== null) && defaultGrid !== null

  const handleRunAll = async () => {
    const round = (allRoundRef.current += 1)
    if (missingStress) {
      setAllStep('stress')
      await handleRunStress()
      if (allRoundRef.current !== round) return
    }
    if (missingSweep && defaultGrid) {
      setAllStep('sweep')
      await handleRunSweep(defaultGrid)
      if (allRoundRef.current !== round) return
    }
    setAllStep(null)
  }

  const handleCancelAll = () => {
    allRoundRef.current += 1
    stressAbortRef.current?.abort()
    sweepAbortRef.current?.abort()
    setStressLoading(false)
    setSweepLoading(false)
    setAllStep(null)
  }

  const checklist = useMemo(
    () => evaluateHoldUpChecklist({ result, stress, sweep }),
    [result, stress, sweep]
  )

  const currentParams = useMemo(() => {
    const map: Record<string, number> = {}
    for (const p of result.params) {
      map[p.name] = p.value
    }
    return { ...map, ...executedRequest.params }
  }, [result.params, executedRequest.params])

  return (
    <section id="bt-sec-holdup" className="bt-holdup-section" aria-label="Does it hold up?">
      <Card
        title="Does it hold up?"
        subtitle="Check how the strategy behaves under harder conditions, nearby settings, and random chance. No overall score — hover a row to see its threshold rule."
      >
        {allStep !== null || missingStress || missingSweep ? (
          <div className="bt-run-all">
            {allStep !== null ? (
              <button type="button" className="btn btn-sm" onClick={handleCancelAll}>
                Cancel checks
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-sm"
                disabled={stressLoading || sweepLoading}
                onClick={() => void handleRunAll()}
              >
                Run all checks
              </button>
            )}
            <span role="status">
              {allStep === 'stress'
                ? 'Testing changed assumptions…'
                : allStep === 'sweep'
                  ? 'Testing other parameter values…'
                  : defaultGrid === null
                    ? 'Runs the changed assumptions. This strategy has no parameters to vary.'
                    : 'Runs the checks below that have not run yet. This can take a minute.'}
            </span>
          </div>
        ) : null}

        <ul className="bt-checklist" aria-label="Robustness checklist">
          {checklist.map((item) => (
            <li key={item.id} className="bt-check-li">
              <button
                type="button"
                className={`bt-check-row${activeTab === item.tab ? ' is-linked' : ''}`}
                title={item.rule}
                onClick={() => setActiveTab(item.tab)}
              >
                <span className="bt-check-name">{item.label}</span>
                <span className={`bt-check-pill bt-check-pill--${item.status}`}>
                  <span
                    className={`status-dot ${statusDotClass(item.status)}`}
                    aria-hidden="true"
                  />
                  <span>{CHECK_STATUS_LABELS[item.status]}</span>
                </span>
                <span className="bt-check-detail">{item.detail}</span>
              </button>
            </li>
          ))}
        </ul>

        <div className="bt-holdup-tabs">
          <div className="segmented" role="tablist" aria-label="Robustness checks">
            {SUB_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                className="segmented-btn"
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="bt-holdup-body" role="tabpanel">
          {activeTab === 'stress' ? (
            <StressPanel
              stress={stress}
              isLoading={stressLoading || allStep !== null}
              error={stressError}
              onRun={() => void handleRunStress()}
            />
          ) : activeTab === 'sweep' ? (
            <SweepPanel
              params={result.params}
              currentParams={currentParams}
              selectedAssetCount={result.tickers.length}
              sweep={sweep}
              isLoading={sweepLoading || allStep !== null}
              error={sweepError}
              canUseParams={useParamsCheck.allowed}
              useParamsDisabledReason={useParamsCheck.reason}
              onRun={(grid) => void handleRunSweep(grid)}
              onUseParams={onUseParams}
            />
          ) : activeTab === 'walk_forward' ? (
            <WalkForwardPanel sweep={sweep} onGoToSweep={() => setActiveTab('sweep')} />
          ) : activeTab === 'luck' ? (
            <LuckPanel result={result} />
          ) : (
            <FallsAndRollingPanel result={result} strategyName={strategyName} />
          )}
        </div>
      </Card>
    </section>
  )
}
