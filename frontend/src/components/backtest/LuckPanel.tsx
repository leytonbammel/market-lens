import React from 'react'
import type { BacktestSuccessResponse } from '../../api/backtestApi.ts'
import ConcentrationPanel from './ConcentrationPanel.tsx'
import { computeRangeBarGeometry } from '../../utils/backtest/holdUp.ts'
import { formatBacktestPct } from '../../utils/backtest/results.ts'

export interface LuckPanelProps {
  result: BacktestSuccessResponse
}

function RangeBar({
  title,
  p5,
  p25,
  p50,
  p75,
  p95,
  actual,
  signed = true,
  hasInnerBand = true,
}: {
  title: string
  p5: number | null
  p25?: number | null
  p50: number | null
  p75?: number | null
  p95: number | null
  actual: number | null
  signed?: boolean
  hasInnerBand?: boolean
}) {
  const geom = computeRangeBarGeometry({ p5, p25, p50, p75, p95, actual })
  if (!geom) {
    return (
      <div className="bt-range-card">
        <div className="bt-range-title">{title}</div>
        <p className="bt-empty-note">Not enough observations to compute this range.</p>
      </div>
    )
  }

  return (
    <div className="bt-range-card">
      <div className="bt-range-head">
        <span className="bt-range-title">{title}</span>
        <span className="bt-range-actual mono">
          Actual: <strong>{formatBacktestPct(actual, 1, signed)}</strong>
        </span>
      </div>

      <div
        className="bt-range-track"
        role="img"
        aria-label={`${title}: 5th percentile ${formatBacktestPct(p5, 1, signed)}, median ${formatBacktestPct(p50, 1, signed)}, 95th percentile ${formatBacktestPct(p95, 1, signed)}, actual ${formatBacktestPct(actual, 1, signed)}`}
      >
        <div
          className="bt-range-band-outer"
          style={{
            left: `${geom.p5Pct.toFixed(2)}%`,
            width: `${Math.max(1, geom.p95Pct - geom.p5Pct).toFixed(2)}%`,
          }}
        />
        {hasInnerBand ? (
          <div
            className="bt-range-band-inner"
            style={{
              left: `${geom.p25Pct.toFixed(2)}%`,
              width: `${Math.max(1, geom.p75Pct - geom.p25Pct).toFixed(2)}%`,
            }}
          />
        ) : null}
        <div
          className="bt-range-median"
          style={{ left: `${geom.p50Pct.toFixed(2)}%` }}
          title={`Median: ${formatBacktestPct(p50, 1, signed)}`}
        />
        {geom.actualPct !== null ? (
          <div
            className="bt-range-actual-dot"
            style={{ left: `${geom.actualPct.toFixed(2)}%` }}
            title={`Actual: ${formatBacktestPct(actual, 1, signed)}`}
          />
        ) : null}
      </div>

      <div className="bt-range-legend mono">
        <span>5%: {formatBacktestPct(p5, 1, signed)}</span>
        {hasInnerBand && p25 !== undefined ? (
          <span>25%: {formatBacktestPct(p25, 1, signed)}</span>
        ) : null}
        <span>Median: {formatBacktestPct(p50, 1, signed)}</span>
        {hasInnerBand && p75 !== undefined ? (
          <span>75%: {formatBacktestPct(p75, 1, signed)}</span>
        ) : null}
        <span>95%: {formatBacktestPct(p95, 1, signed)}</span>
      </div>
    </div>
  )
}

export default function LuckPanel({ result }: LuckPanelProps) {
  const resampled = result.resampled
  const timing = result.timing ?? null

  return (
    <div className="bt-holdup-panel">
      <div className="bt-holdup-section-block">
        <h4 className="bt-stress-group-title">Range of outcomes</h4>
        <p className="bt-holdup-explain">
          Draws blocks of about a month at random with repeats to build other histories made of the
          same months, showing how wide outcomes could be.
        </p>

        {!resampled ? (
          <p className="bt-empty-note">
            Resampling is not available when equity hits zero or the test is too short.
          </p>
        ) : (
          <div className="bt-range-stack">
            <RangeBar
              title={`Total return (${resampled.paths} shuffled paths)`}
              p5={resampled.total_return['5']}
              p25={resampled.total_return['25']}
              p50={resampled.total_return['50']}
              p75={resampled.total_return['75']}
              p95={resampled.total_return['95']}
              actual={result.metrics.total_return}
              signed
            />

            <RangeBar
              title={`Worst fall (${resampled.paths} shuffled paths)`}
              p5={resampled.max_drawdown['5']}
              p25={resampled.max_drawdown['25']}
              p50={resampled.max_drawdown['50']}
              p75={resampled.max_drawdown['75']}
              p95={resampled.max_drawdown['95']}
              actual={result.metrics.max_drawdown}
              signed={false}
            />

            <p className="bt-luck-note">
              Share of shuffled paths ending in a loss:{' '}
              <strong className="mono">{formatBacktestPct(resampled.loss_share, 1, false)}</strong>.
            </p>
          </div>
        )}
      </div>

      <div className="bt-holdup-section-block">
        <h4 className="bt-stress-group-title">Timing vs random times</h4>
        <p className="bt-holdup-explain">
          Slides the strategy&apos;s exact positions along the calendar by random offsets (wrapping
          around) to check whether entering on those specific days helped.
        </p>

        {!timing ? (
          <p className="bt-empty-note">
            Unavailable for this run: needs at least ~250 trading days, weights that change over
            time (not a fixed mix), and assets with complete price history over the test.
          </p>
        ) : (
          <div className="bt-range-stack">
            <p className="bt-luck-note">
              The same positions at random times did better in{' '}
              <strong className="mono">{formatBacktestPct(timing.better_share, 1, false)}</strong>{' '}
              of {timing.tries} tries.
            </p>
            <RangeBar
              title="Yearly return (actual vs random shifts, gross of costs)"
              p5={timing.low}
              p50={timing.median}
              p95={timing.high}
              actual={timing.actual}
              signed
              hasInnerBand={false}
            />
          </div>
        )}
      </div>

      <ConcentrationPanel concentration={result.concentration} />
    </div>
  )
}
