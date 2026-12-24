import { Fragment } from 'react'
import type {
  HoldoutResult,
  RiskFreeRate,
  WalkForward,
  WeightPresetResponse,
} from '../api/marketApi.ts'
import { formatPercent, formatSignedPercent, formatSignedRatio } from '../utils/assetStats.ts'
import {
  formatHoldoutBasis,
  formatHoldoutReason,
  formatPortfolioDate,
  formatWalkForward,
  WEIGHT_PRESETS,
} from '../utils/portfolio.ts'
import { formatSharpeLabel } from '../utils/riskFree.ts'
import Card from './Card.tsx'

const ROWS: {
  label: string | ((riskFree: RiskFreeRate | null | undefined) => string)
  format: (result: HoldoutResult) => string
}[] = [
  { label: 'Total return', format: (r) => formatSignedPercent(r.total_return) },
  { label: 'Ann. return', format: (r) => formatSignedPercent(r.ann_return) },
  { label: 'Ann. volatility', format: (r) => formatPercent(r.ann_vol) },
  { label: (rf) => formatSharpeLabel(rf), format: (r) => formatSignedRatio(r.sharpe) },
  { label: 'Max drawdown', format: (r) => formatSignedPercent(r.max_drawdown) },
]

/** The same test repeated, each time fitted to all returns before the tested ones. */
function WalkForwardTests({ walk }: { walk: WalkForward }) {
  return (
    <>
      <h3 className="holdout-title" id="walk-forward-title">
        Walk-forward tests
      </h3>
      <p className="descriptive-note">{formatWalkForward(walk)}</p>
      {walk.splits.length > 0 && (
        <table className="stats-table compact-table" aria-labelledby="walk-forward-title">
          <thead>
            <tr>
              <th scope="col" rowSpan={2}>
                Tested on
              </th>
              <th scope="colgroup" colSpan={2} className="is-num">
                Total return
              </th>
              <th scope="colgroup" colSpan={2} className="is-num">
                Ann. volatility
              </th>
            </tr>
            <tr>
              {['return', 'volatility'].map((group) => (
                <Fragment key={group}>
                  <th scope="col" className="is-num">
                    Preset
                  </th>
                  <th scope="col" className="is-num">
                    Equal
                  </th>
                </Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {walk.splits.map(({ fit, test, preset, equal_weight: equal }) => (
              <tr key={test.start} title={`Fitted to the first ${fit.observations} ${walk.frequency} returns`}>
                <th scope="row">
                  {formatPortfolioDate(test.start, walk.frequency)} to{' '}
                  {formatPortfolioDate(test.end, walk.frequency)}
                </th>
                <td className="is-num mono">{formatSignedPercent(preset.total_return)}</td>
                <td className="is-num mono">{formatSignedPercent(equal.total_return)}</td>
                <td className="is-num mono">{formatPercent(preset.ann_vol)}</td>
                <td className="is-num mono">{formatPercent(equal.ann_vol)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}

/** How the preset's method did on returns it was not fitted to. */
export default function HoldoutCheck({ preset }: { preset: WeightPresetResponse }) {
  const { holdout } = preset
  if (!holdout) return null
  const { preset: fitted, equal_weight: equal } = holdout
  const label = WEIGHT_PRESETS.find((item) => item.method === preset.method)?.label

  return (
    <Card
      id="portfolio-holdout"
      title="Holdout check"
      subtitle="Out-of-sample tests vs equal weight"
      className="holdout-card"
    >
      <div className="holdout-check">
        {holdout.reason || !fitted || !equal ? (
          <p className="descriptive-note">{formatHoldoutReason(holdout)}</p>
        ) : (
          <>
            <p className="descriptive-note">{formatHoldoutBasis(holdout)}</p>
            <table className="stats-table compact-table">
              <thead>
                <tr>
                  <th scope="col">Last 30%</th>
                  <th scope="col" className="is-num">
                    {label}
                  </th>
                  <th scope="col" className="is-num">
                    Equal weight
                  </th>
                </tr>
              </thead>
              <tbody>
                {ROWS.map((row, i) => (
                  <tr key={i}>
                    <th scope="row">
                      {typeof row.label === 'string' ? row.label : row.label(holdout.risk_free)}
                    </th>
                    <td className="is-num mono">{row.format(fitted)}</td>
                    <td className="is-num mono">{row.format(equal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {holdout.walk_forward && <WalkForwardTests walk={holdout.walk_forward} />}
            <p className="descriptive-note">
              These are not the weights applied above, which use the whole range. A few historical
              tests can favour either mix by chance.
            </p>
          </>
        )}
      </div>
    </Card>
  )
}
