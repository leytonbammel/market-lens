import React, { useMemo } from 'react'
import type { BacktestSuccessResponse } from '../../api/backtestApi.ts'
import { getSignedTone } from '../../utils/assetStats.ts'
import {
  DASH,
  formatBacktestMoney,
  formatBacktestNumber,
  formatBacktestPct,
  formatExcludedSummary,
} from '../../utils/backtest/results.ts'
import { buildBacktestVerdict } from '../../utils/backtest/summary.ts'
import Card from '../Card.tsx'
import BacktestChart from './BacktestChart.tsx'
import BacktestDetailTabs from './BacktestDetailTabs.tsx'

export interface BacktestResultsProps {
  result: BacktestSuccessResponse
  strategyName: string
  baseCurrency: string | null
  isStale: boolean
  isRunning: boolean
}

interface MetricTile {
  id: string
  label: string
  hint: string
  value: string
  tone?: 'positive' | 'negative' | 'neutral'
  holdText: string
}

export default function BacktestResults({
  result,
  strategyName,
  baseCurrency,
  isStale,
  isRunning,
}: BacktestResultsProps) {
  const verdict = useMemo(() => buildBacktestVerdict(result), [result])
  const hold = useMemo(
    () => result.comparisons.find((c) => c.id === 'hold')?.metrics ?? null,
    [result.comparisons]
  )

  const m = result.metrics
  const ts = result.trade_summary

  const tiles: MetricTile[] = [
    {
      id: 'total-return',
      label: 'Total return',
      hint: 'Net gain or loss over the whole test',
      value: formatBacktestPct(m.total_return, 1, true),
      tone: getSignedTone(m.total_return),
      holdText: hold ? `Hold all: ${formatBacktestPct(hold.total_return, 1, true)}` : 'Hold all: –',
    },
    {
      id: 'ann-return',
      label: 'Yearly return',
      hint: 'Average compounded return per year',
      value: formatBacktestPct(m.ann_return, 1, true),
      tone: getSignedTone(m.ann_return),
      holdText: hold ? `Hold all: ${formatBacktestPct(hold.ann_return, 1, true)}` : 'Hold all: –',
    },
    {
      id: 'max-drawdown',
      label: 'Worst fall',
      hint: 'Largest peak-to-trough decline (drawdown)',
      value: formatBacktestPct(m.max_drawdown, 1, false),
      tone: m.max_drawdown !== null && m.max_drawdown < 0 ? 'negative' : 'neutral',
      holdText: hold ? `Hold all: ${formatBacktestPct(hold.max_drawdown, 1, false)}` : 'Hold all: –',
    },
    {
      id: 'sharpe',
      label: 'Sharpe ratio',
      hint: 'Return per unit of volatility (higher is steadier)',
      value: formatBacktestNumber(m.sharpe, 2, false),
      tone: getSignedTone(m.sharpe),
      holdText: hold ? `Hold all: ${formatBacktestNumber(hold.sharpe, 2, false)}` : 'Hold all: –',
    },
    {
      id: 'volatility',
      label: 'Volatility',
      hint: 'Yearly size of daily swings',
      value: formatBacktestPct(m.ann_vol, 1, false),
      holdText: hold ? `Hold all: ${formatBacktestPct(hold.ann_vol, 1, false)}` : 'Hold all: –',
    },
    {
      id: 'time-invested',
      label: 'Time invested',
      hint: 'Share of test days with an open position',
      value: formatBacktestPct(m.time_in_market, 0, false),
      holdText: `Avg exposure: ${formatBacktestPct(m.exposure, 0, false)}`,
    },
    {
      id: 'trades',
      label: 'Trades & win rate',
      hint: 'Closed positions and share that ended positive',
      value: `${ts.closed}${ts.win_rate !== null ? ` · ${formatBacktestPct(ts.win_rate, 0, false)}` : ''}`,
      holdText: ts.open > 0 ? `${ts.open} still open at end` : 'Hold all: 0 trades',
    },
    {
      id: 'costs',
      label: 'Costs paid',
      hint: 'Fees, slippage, and borrow charges',
      value: formatBacktestMoney(m.costs, baseCurrency),
      holdText:
        m.costs_share !== null
          ? `${formatBacktestPct(m.costs_share, 2, false)} of starting money`
          : DASH,
    },
  ]

  return (
    <div className={isRunning ? 'bt-results is-updating' : 'bt-results'} aria-busy={isRunning}>
      {isStale ? (
        <div className="bt-notice bt-notice--warning" role="status">
          <span className="status-dot status-dot--warning" aria-hidden="true" />
          <span>Settings changed - run again to update these results.</span>
        </div>
      ) : null}

      {result.bust ? (
        <div className="bt-notice bt-notice--critical" role="alert">
          <span className="status-dot status-dot--critical" aria-hidden="true" />
          <span>Account equity reached zero; the simulation stopped early.</span>
        </div>
      ) : null}

      {result.late_start ? (
        <div className="bt-notice bt-notice--info" role="status">
          <span className="status-dot status-dot--warning" aria-hidden="true" />
          <span>
            Started later than requested ({result.start} instead of {result.requested_start}) so
            indicators could warm up.
          </span>
        </div>
      ) : null}

      {result.excluded.length > 0 ? (
        <div className="bt-notice bt-notice--info" role="status">
          <span className="status-dot status-dot--warning" aria-hidden="true" />
          <span>Excluded from trading: {formatExcludedSummary(result.excluded)}.</span>
        </div>
      ) : null}

      {result.warnings.length > 0 ? (
        <div className="bt-notice bt-notice--warning" role="status">
          <span className="status-dot status-dot--warning" aria-hidden="true" />
          <div className="bt-notice-list">
            {result.warnings.map((w, idx) => (
              <div key={idx}>{w}</div>
            ))}
          </div>
        </div>
      ) : null}

      <Card
        title="Summary"
        subtitle={`${result.start} to ${result.end} · ${result.tickers.join(', ')}${
          result.risk_free?.rate !== null && result.risk_free
            ? ` · Cash & Sharpe use ${result.risk_free.ticker}`
            : ''
        }`}
      >
        <p className="bt-verdict">{verdict}</p>

        <div className="bt-metric-grid" role="list" aria-label="Backtest key metrics">
          {tiles.map((tile) => (
            <div key={tile.id} className="bt-metric-tile" role="listitem">
              <div className="bt-metric-label">{tile.label}</div>
              <div
                className={`bt-metric-value mono${tile.tone ? ` tone-${tile.tone}` : ''}`}
              >
                {tile.value}
              </div>
              <div className="bt-metric-hold mono">{tile.holdText}</div>
              <div className="bt-metric-hint">{tile.hint}</div>
            </div>
          ))}
        </div>
      </Card>

      <BacktestChart
        result={result}
        strategyName={strategyName}
        baseCurrency={baseCurrency}
      />

      <BacktestDetailTabs result={result} baseCurrency={baseCurrency} />
    </div>
  )
}
