import React, { useEffect, useMemo, useState } from 'react'
import type { BacktestSuccessResponse } from '../../api/backtestApi.ts'
import { getSignedTone } from '../../utils/assetStats.ts'
import { buildMarketContribution } from '../../utils/backtest/marketContribution.ts'
import { getComparisonLabel } from '../../utils/backtest/results.ts'
import Card from '../Card.tsx'

export interface MarketContributionCardProps {
  result: BacktestSuccessResponse
}

export default function MarketContributionCard({ result }: MarketContributionCardProps) {
  const comparisons = result.comparisons
  const [selectedId, setSelectedId] = useState<string>(() => comparisons[0]?.id ?? 'hold')

  useEffect(() => {
    if (comparisons.length > 0 && !comparisons.some((c) => c.id === selectedId)) {
      setSelectedId(comparisons[0].id)
    }
  }, [comparisons, selectedId])

  const activeComp = useMemo(
    () => comparisons.find((c) => c.id === selectedId) ?? comparisons[0] ?? null,
    [comparisons, selectedId]
  )

  const view = useMemo(() => {
    if (!activeComp) return null
    return buildMarketContribution(
      activeComp,
      getComparisonLabel(activeComp),
      result.metrics.ann_return,
      result.risk_free
    )
  }, [activeComp, result.metrics.ann_return, result.risk_free])

  if (!activeComp || !view) return null

  const intervalBarTone =
    view.beyondThat.position === 'above'
      ? 'is-above'
      : view.beyondThat.position === 'below'
        ? 'is-below'
        : 'is-neutral'

  return (
    <section
      id="bt-sec-market"
      className="bt-market-section"
      aria-label="How much came from the market"
    >
      <Card
        title="How much came from the market"
        subtitle={`Compares daily and monthly moves against ${view.target}.`}
        actions={
          comparisons.length >= 2 ? (
            <div className="segmented" role="group" aria-label="Compare market contribution against">
              {comparisons.map((comp) => {
                const label = getComparisonLabel(comp)
                const isActive = comp.id === activeComp.id
                return (
                  <button
                    key={comp.id}
                    type="button"
                    aria-pressed={isActive}
                    className={isActive ? 'segmented-btn is-active' : 'segmented-btn'}
                    onClick={() => setSelectedId(comp.id)}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
          ) : null
        }
      >
        <div className="bt-market-grid" role="list" aria-label="Market contribution breakdown">
          <div className="bt-market-block" role="listitem">
            <div className="bt-market-head">
              <span className="bt-market-title">Moved with {view.target}</span>
              <span className="bt-market-nums mono">
                Beta {view.movedWith.betaText} · Corr {view.movedWith.corrText}
              </span>
            </div>
            <p className="bt-market-copy">{view.movedWith.summary}</p>
          </div>

          <div className="bt-market-block" role="listitem">
            <div className="bt-market-head">
              <span className="bt-market-title">Beyond that</span>
              <span
                className={`bt-market-nums mono tone-${getSignedTone(activeComp.alpha ?? null)}`}
              >
                {view.beyondThat.valueText}
              </span>
            </div>
            {view.alphaLayout ? (
              <div
                className="bt-alpha-interval"
                role="img"
                aria-label={`95% range around 0%: ${view.beyondThat.rangeText}`}
              >
                <div className="bt-alpha-zero-row mono">
                  <span
                    className="bt-alpha-zero-label"
                    style={{ left: `${view.alphaLayout.zeroPct}%` }}
                  >
                    0%
                  </span>
                </div>
                <div className="bt-alpha-track">
                  <span
                    className="bt-alpha-zero"
                    style={{ left: `${view.alphaLayout.zeroPct}%` }}
                    aria-hidden="true"
                  />
                  <span
                    className={`bt-alpha-bar ${intervalBarTone}`}
                    style={{
                      left: `${view.alphaLayout.lowPct}%`,
                      width: `${Math.max(1.5, view.alphaLayout.highPct - view.alphaLayout.lowPct)}%`,
                    }}
                    aria-hidden="true"
                  />
                  <span
                    className={`bt-alpha-dot ${intervalBarTone}`}
                    style={{ left: `${view.alphaLayout.pointPct}%` }}
                    aria-hidden="true"
                  />
                </div>
                <div className="bt-alpha-end-labels mono">
                  <span
                    className="bt-alpha-end-label"
                    style={{ left: `${view.alphaLayout.lowLabelPct}%` }}
                  >
                    {view.beyondThat.rangeText.split(' to ')[0]}
                  </span>
                  <span
                    className="bt-alpha-end-label"
                    style={{ left: `${view.alphaLayout.highLabelPct}%` }}
                  >
                    {view.beyondThat.rangeText.split(' to ')[1]}
                  </span>
                </div>
              </div>
            ) : null}
            <p className="bt-market-copy">{view.beyondThat.summary}</p>
          </div>

          <div className="bt-market-block" role="listitem">
            <div className="bt-market-head">
              <span className="bt-market-title">At the same risk</span>
              <span className="bt-market-nums mono">
                <span className={`tone-${getSignedTone(activeComp.same_risk_return ?? null)}`}>
                  {view.target}: {view.sameRisk.sameRiskText}
                </span>
                {' · '}
                <span className={`tone-${getSignedTone(result.metrics.ann_return)}`}>
                  Strategy: {view.sameRisk.strategyText}
                </span>
              </span>
            </div>
            <p className="bt-market-copy">{view.sameRisk.summary}</p>
          </div>

          <div className="bt-market-block" role="listitem">
            <div className="bt-market-head">
              <span className="bt-market-title">Up and down months</span>
              <span className="bt-market-nums mono">
                Up {view.capture.upText} · Down {view.capture.downText}
              </span>
            </div>
            <p className="bt-market-copy">{view.capture.summary}</p>
          </div>
        </div>
      </Card>
    </section>
  )
}
