import React from 'react'
import type { ConcentrationResult } from '../../api/backtestApi.ts'
import {
  CONCENTRATION_METHOD,
  describeBestDays,
  describeBestTrades,
} from '../../utils/backtest/concentration.ts'
import { formatBacktestPct } from '../../utils/backtest/results.ts'

const pct = (v: number | null | undefined) => formatBacktestPct(v, 1, true)

export default function ConcentrationPanel({
  concentration,
}: {
  concentration: ConcentrationResult | null | undefined
}) {
  const rows = Array.isArray(concentration?.days) ? concentration.days : []
  const daysSentence = describeBestDays(concentration)
  const tradesSentence = describeBestTrades(concentration)
  const find = (n: number) => rows.find((r) => r.count === n)
  const ordered = [0, 5, 10, 20].map(find).filter((r) => r !== undefined)

  return (
    <div className="bt-holdup-section-block">
      <h4 className="bt-stress-group-title">A few days or trades</h4>
      {!concentration || (ordered.length === 0 && !tradesSentence) ? (
        <p className="bt-empty-note">Not available for this run.</p>
      ) : (
        <>
          {daysSentence ? <p className="bt-luck-note">{daysSentence}</p> : null}
          {ordered.length > 0 ? (
            <>
              <div className="bt-table-wrap">
                <table className="bt-table" aria-label="Yearly return without the best or worst days">
                  <caption className="sr-only">
                    Yearly return without the best or worst days, for the strategy and for holding
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Days left out</th>
                      <th scope="col" className="is-num">Strategy, without best</th>
                      <th scope="col" className="is-num">Holding, without best</th>
                      <th scope="col" className="is-num">Strategy, without worst</th>
                      <th scope="col" className="is-num">Holding, without worst</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ordered.map((r) => (
                      <tr key={r.count}>
                        <th scope="row">{r.count === 0 ? 'Actual' : `${r.count} days`}</th>
                        <td className="is-num mono">{pct(r.without_best?.strategy)}</td>
                        <td className="is-num mono">{pct(r.without_best?.hold)}</td>
                        <td className="is-num mono">{pct(r.without_worst?.strategy)}</td>
                        <td className="is-num mono">{pct(r.without_worst?.hold)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="bt-holdup-explain">{CONCENTRATION_METHOD}</p>
            </>
          ) : null}
          {tradesSentence ? <p className="bt-luck-note">{tradesSentence}</p> : null}
        </>
      )}
    </div>
  )
}
