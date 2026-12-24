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
  CHECK_STATUS_LABELS,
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
  request: BacktestRequest
  fingerprint: string
  strategyName: string
  onUseParams: (values: Record<string, number>) => void
}

const SUB_TABS: ReadonlyArray<{ id: HoldUpTab; label: string }> = [
  { id: 'stress', label: 'Changed assumptions' },
  { id: 'sweep', label: 'Parameters' },
  { id: 'walk_forward', label: 'Walk-forward' },
  { id: 'luck', label: 'Luck & timing' },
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
  request,
  fingerprint,
  strategyName,
  onUseParams,
}: HoldUpSectionProps) {
  const [activeTab, setActiveTab] = useState<HoldUpTab>('stress')
  const [stress, setStress] = useState<StressResponse | null>(null)
  const [stressLoading, setStressLoading] = useState(false)
  const [stressError, setStressError] = useState<Error | null>(null)

  const [sweep, setSweep] = useState<SweepResponse | null>(null)
  const [sweepLoading, setSweepLoading] = useState(false)
  const [sweepError, setSweepError] = useState<Error | null>(null)

  const stressAbortRef = useRef<AbortController | null>(null)
  const sweepAbortRef = useRef<AbortController | null>(null)

  // Clear cached stress/sweep when the underlying run changes
  useEffect(() => {
    stressAbortRef.current?.abort()
    sweepAbortRef.current?.abort()
    setStress(null)
    setStressError(null)
    setStressLoading(false)
    setSweep(null)
    setSweepError(null)
    setSweepLoading(false)
  }, [fingerprint])

  useEffect(() => {
    return () => {
      stressAbortRef.current?.abort()
      sweepAbortRef.current?.abort()
    }
  }, [])

  const handleRunStress = useCallback(async () => {
    stressAbortRef.current?.abort()
    const ctrl = new AbortController()
    stressAbortRef.current = ctrl
    setStressLoading(true)
    setStressError(null)
    try {
      const res = await postBacktestStress(request, ctrl.signal)
      if (!ctrl.signal.aborted) {
        setStress(res)
        setStressLoading(false)
      }
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setStressError(err instanceof Error ? err : new Error(String(err)))
        setStressLoading(false)
      }
    }
  }, [request])

  const handleRunSweep = useCallback(
    async (grid: Record<string, number[]>) => {
      sweepAbortRef.current?.abort()
      const ctrl = new AbortController()
      sweepAbortRef.current = ctrl
      setSweepLoading(true)
      setSweepError(null)
      try {
        const res = await postBacktestSweep({ ...request, grid }, ctrl.signal)
        if (!ctrl.signal.aborted) {
          setSweep(res)
          setSweepLoading(false)
        }
      } catch (err) {
        if (!ctrl.signal.aborted) {
          setSweepError(err instanceof Error ? err : new Error(String(err)))
          setSweepLoading(false)
        }
      }
    },
    [request]
  )

  const checklist = useMemo(
    () => evaluateHoldUpChecklist({ result, stress, sweep }),
    [result, stress, sweep]
  )

  const currentParams = useMemo(() => {
    const map: Record<string, number> = {}
    for (const p of result.params) {
      map[p.name] = p.value
    }
    return { ...map, ...request.params }
  }, [result.params, request.params])

  return (
    <section id="bt-sec-holdup" className="bt-holdup-section" aria-label="Does it hold up?">
      <Card
        title="Does it hold up?"
        subtitle="Check how the strategy behaves under harder conditions, nearby settings, and random chance. No overall score — read each check on its own."
      >
        <div className="bt-checklist" role="list" aria-label="Robustness checklist">
          {checklist.map((item) => (
            <button
              key={item.id}
              type="button"
              role="listitem"
              className={`bt-check-row${activeTab === item.tab ? ' is-linked' : ''}`}
              onClick={() => setActiveTab(item.tab)}
            >
              <span className="bt-check-main">
                <span className="bt-check-name">{item.label}</span>
                <span className="bt-check-detail">{item.detail}</span>
              </span>
              <span className={`bt-check-pill bt-check-pill--${item.status}`}>
                <span className={`status-dot ${statusDotClass(item.status)}`} aria-hidden="true" />
                <span>{CHECK_STATUS_LABELS[item.status]}</span>
              </span>
            </button>
          ))}
        </div>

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
              isLoading={stressLoading}
              error={stressError}
              onRun={() => void handleRunStress()}
            />
          ) : activeTab === 'sweep' ? (
            <SweepPanel
              params={result.params}
              currentParams={currentParams}
              sweep={sweep}
              isLoading={sweepLoading}
              error={sweepError}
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
