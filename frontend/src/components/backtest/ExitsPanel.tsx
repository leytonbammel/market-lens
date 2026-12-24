import React from 'react'
import type { ExitSummaryRow, TradeSummary } from '../../api/backtestApi.ts'
import { getSignedTone } from '../../utils/assetStats.ts'
import {
  buildClosedTradeMetrics,
  EXITS_METHOD_LINE,
  formatAfterMoveCell,
  normalizeExits,
} from '../../utils/backtest/exits.ts'
import {
  formatBacktestMoney,
  formatBacktestNumber,
  formatBacktestPct,
  formatExitReason,
} from '../../utils/backtest/results.ts'

export interface ExitsPanelProps {
  tradeSummary: TradeSummary
  exits: ExitSummaryRow[] | null | undefined
  baseCurrency: string | null
}

function returnToneClass(val: number | null | undefined): string {
  const normalized = val != null && Math.abs(val) < 0.0005 ? 0 : val
  return `is-num mono tone-${getSignedTone(normalized)}`
}

function moneyToneClass(val: number | null | undefined): string {
  return `is-num mono tone-${getSignedTone(val)}`
}

export default function ExitsPanel({ tradeSummary, exits, baseCurrency }: ExitsPanelProps) {
  const summaryTiles = buildClosedTradeMetrics(tradeSummary)
  const exitRows = normalizeExits(exits)

  if (summaryTiles.length === 0 && exitRows.length === 0) return null

  return (
    <>
      {summaryTiles.length > 0 ? (
        <div className="bt-metric-grid" role="list" aria-label="Closed trade figures">
          {summaryTiles.map((tile) => (
            <div key={tile.id} className="bt-metric-tile" role="listitem">
              <div className="bt-metric-label">{tile.label}</div>
              <div
                className={`bt-metric-value mono${tile.tone ? ` tone-${tile.tone}` : ''}`}
              >
                {tile.value}
              </div>
              {tile.hint ? <div className="bt-metric-hint is-open">{tile.hint}</div> : null}
            </div>
          ))}
        </div>
      ) : null}

      {exitRows.length > 0 ? (
        <div className="bt-exits-panel">
          <h3 className="bt-section-title">How trades ended</h3>
          <div
            className="table-scroll"
            role="region"
            aria-label="How trades ended"
            tabIndex={0}
          >
            <table className="stats-table bt-exits-table">
              <caption className="sr-only">
                Closed trades grouped by exit reason with average price moves in the next 20 trading
                days
              </caption>
              <thead>
                <tr>
                  <th scope="col">Exit</th>
                  <th scope="col" className="is-num">
                    Trades
                  </th>
                  <th scope="col" className="is-num">
                    Win rate
                  </th>
                  <th scope="col" className="is-num">
                    Average return
                  </th>
                  <th scope="col" className="is-num">
                    Average days
                  </th>
                  <th scope="col" className="is-num">
                    Profit or loss
                  </th>
                  <th scope="col" className="is-num">
                    Next 20 days
                  </th>
                  <th scope="col" className="is-num">
                    Usual 20 days
                  </th>
                </tr>
              </thead>
              <tbody>
                {exitRows.map((row) => {
                  const afterCell = formatAfterMoveCell(row.after, row.after_count)
                  const usualCell = formatAfterMoveCell(row.usual, row.after_count)
                  return (
                    <tr key={row.reason}>
                      <th scope="row">{formatExitReason(row.reason)}</th>
                      <td className="is-num mono">{row.count}</td>
                      <td className="is-num mono">{formatBacktestPct(row.win_rate, 1, false)}</td>
                      <td className={returnToneClass(row.avg_return)}>
                        {formatBacktestPct(row.avg_return, 1, true)}
                      </td>
                      <td className="is-num mono">
                        {formatBacktestNumber(row.avg_days, 1, false)}
                      </td>
                      <td className={moneyToneClass(row.pnl)}>
                        {formatBacktestMoney(row.pnl, baseCurrency)}
                      </td>
                      <td className="is-num mono" title={afterCell.title}>
                        {afterCell.text}
                      </td>
                      <td className="is-num mono" title={usualCell.title}>
                        {usualCell.text}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="bt-footnote">{EXITS_METHOD_LINE}</p>
        </div>
      ) : null}
    </>
  )
}
