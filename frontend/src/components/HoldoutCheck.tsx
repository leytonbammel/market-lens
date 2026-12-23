import type { HoldoutResult, WeightPresetResponse } from '../api/marketApi.ts'
import { formatPercent, formatSignedPercent, formatSignedRatio } from '../utils/assetStats.ts'
import { formatHoldoutBasis, formatHoldoutReason, WEIGHT_PRESETS } from '../utils/portfolio.ts'
import Card from './Card.tsx'

const ROWS: { label: string; format: (result: HoldoutResult) => string }[] = [
  { label: 'Total return', format: (r) => formatSignedPercent(r.total_return) },
  { label: 'Ann. return', format: (r) => formatSignedPercent(r.ann_return) },
  { label: 'Ann. volatility', format: (r) => formatPercent(r.ann_vol) },
  { label: 'Sharpe (rf = 0)', format: (r) => formatSignedRatio(r.sharpe) },
  { label: 'Max drawdown', format: (r) => formatSignedPercent(r.max_drawdown) },
]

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
      subtitle="70/30 out-of-sample split vs equal weight"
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
                {ROWS.map((row) => (
                  <tr key={row.label}>
                    <th scope="row">{row.label}</th>
                    <td className="is-num mono">{row.format(fitted)}</td>
                    <td className="is-num mono">{row.format(equal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="descriptive-note">
              These are not the weights applied above, which use the whole range. One historical split
              can favour either mix by chance.
            </p>
          </>
        )}
      </div>
    </Card>
  )
}
