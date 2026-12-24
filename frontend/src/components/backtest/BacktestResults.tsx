import React, { useMemo, useState } from 'react'
import type { BacktestSettings, BacktestSuccessResponse } from '../../api/backtestApi.ts'
import { getSignedTone } from '../../utils/assetStats.ts'
import { EARLIEST_DATE } from '../../utils/dates.ts'
import { useMarketStore, useResolvedDateRange } from '../../store/useMarketStore.ts'
import { findLateAssets } from '../../utils/backtest/summary.ts'
import { describeBlocks } from '../../utils/backtest/blocks.ts'
import {
  buildDailyValuesCsv,
  buildTradesCsv,
  DASH,
  formatAssumptionsSummary,
  formatBacktestMoney,
  formatBacktestNumber,
  formatBacktestPct,
  formatExcludedSummary,
  HOLDING_EXPLANATION,
  HOLDING_LABEL,
} from '../../utils/backtest/results.ts'
import type { Strategy } from '../../utils/backtest/storage.ts'
import { buildBacktestVerdict } from '../../utils/backtest/summary.ts'
import { triggerCsvDownload } from '../../utils/csv.ts'
import Card from '../Card.tsx'
import BacktestChart from './BacktestChart.tsx'
import BacktestDetailTabs from './BacktestDetailTabs.tsx'
import MarketContributionCard from './MarketContributionCard.tsx'

export interface BacktestResultsProps {
  result: BacktestSuccessResponse
  strategyName: string
  strategy?: Strategy
  settings?: BacktestSettings
  benchmark?: string | null
  baseCurrency: string | null
  isStale: boolean
  fromEarlierRun?: boolean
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

const IN_PAGE_NAV = [
  { id: 'bt-sec-summary', label: 'Summary' },
  { id: 'bt-sec-chart', label: 'Chart' },
  { id: 'bt-sec-details', label: 'Details' },
  { id: 'bt-sec-holdup', label: 'Does it hold up?' },
  { id: 'bt-sec-compare', label: 'Compare' },
] as const

export default function BacktestResults({
  result,
  strategyName,
  strategy,
  settings,
  benchmark = null,
  baseCurrency,
  isStale,
  fromEarlierRun = false,
  isRunning,
}: BacktestResultsProps) {
  const [expandedHints, setExpandedHints] = useState<Record<string, boolean>>({})
  const toggleHint = (id: string) =>
    setExpandedHints((prev) => ({ ...prev, [id]: !prev[id] }))

  const verdict = useMemo(() => buildBacktestVerdict(result), [result])
  const dateRange = useResolvedDateRange()
  const setCustomDateRange = useMarketStore((s) => s.setCustomDateRange)
  const lateAssets = useMemo(() => findLateAssets(result), [result])
  const allFrom = lateAssets[lateAssets.length - 1]?.first
  const hold = useMemo(
    () => result.comparisons.find((c) => c.id === 'hold')?.metrics ?? null,
    [result.comparisons]
  )

  const m = result.metrics
  const ts = result.trade_summary
  const account = result.account ?? null

  const tiles: MetricTile[] = [
    {
      id: 'total-return',
      label: 'Total return',
      hint: 'Net gain or loss over the whole test',
      value: formatBacktestPct(m.total_return, 1, true),
      tone: getSignedTone(m.total_return),
      holdText: hold
        ? `${HOLDING_LABEL}: ${formatBacktestPct(hold.total_return, 1, true)}`
        : `${HOLDING_LABEL}: ${DASH}`,
    },
    {
      id: 'ann-return',
      label: 'Yearly return',
      hint: 'Average compounded return per year',
      value: formatBacktestPct(m.ann_return, 1, true),
      tone: getSignedTone(m.ann_return),
      holdText: hold
        ? `${HOLDING_LABEL}: ${formatBacktestPct(hold.ann_return, 1, true)}`
        : `${HOLDING_LABEL}: ${DASH}`,
    },
    {
      id: 'max-drawdown',
      label: 'Worst fall',
      hint: 'Largest peak-to-trough decline (drawdown)',
      value: formatBacktestPct(m.max_drawdown, 1, false),
      tone: m.max_drawdown !== null && m.max_drawdown < 0 ? 'negative' : 'neutral',
      holdText: hold
        ? `${HOLDING_LABEL}: ${formatBacktestPct(hold.max_drawdown, 1, false)}`
        : `${HOLDING_LABEL}: ${DASH}`,
    },
    {
      id: 'sharpe',
      label: 'Sharpe ratio',
      hint: 'Return per unit of volatility (higher is steadier)',
      value: formatBacktestNumber(m.sharpe, 2, false),
      tone: getSignedTone(m.sharpe),
      holdText: hold
        ? `${HOLDING_LABEL}: ${formatBacktestNumber(hold.sharpe, 2, false)}`
        : `${HOLDING_LABEL}: ${DASH}`,
    },
    {
      id: 'volatility',
      label: 'Volatility',
      hint: 'Yearly size of daily swings',
      value: formatBacktestPct(m.ann_vol, 1, false),
      holdText: hold
        ? `${HOLDING_LABEL}: ${formatBacktestPct(hold.ann_vol, 1, false)}`
        : `${HOLDING_LABEL}: ${DASH}`,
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
      holdText: ts.open > 0 ? `${ts.open} still open at end` : `${HOLDING_LABEL}: 0 trades`,
    },
    {
      id: 'costs',
      label: 'Costs paid',
      hint: 'Trading fees and slippage',
      value: formatBacktestMoney(m.costs, baseCurrency),
      holdText:
        m.costs_share !== null
          ? `${formatBacktestPct(m.costs_share, 2, false)} of ${account ? 'all money paid in' : 'starting money'}`
          : DASH,
    },
  ]

  const accountGain =
    account && account.final_value !== null && account.total_paid_in !== null
      ? account.final_value - account.total_paid_in
      : null

  const handleExportDaily = () => {
    const csv = buildDailyValuesCsv(result)
    triggerCsvDownload(`backtest-daily-${result.start}-to-${result.end}.csv`, csv)
  }

  const handleExportTrades = () => {
    const csv = buildTradesCsv(result.trades)
    triggerCsvDownload(`backtest-trades-${result.start}-to-${result.end}.csv`, csv)
  }

  const handlePrint = () => {
    window.print()
  }

  return (
    <div className={isRunning ? 'bt-results is-updating' : 'bt-results'} aria-busy={isRunning}>
      <nav className="bt-inpage-nav" aria-label="Results sections">
        {IN_PAGE_NAV.map((item) => (
          <a key={item.id} href={`#${item.id}`} className="bt-inpage-link">
            {item.label}
          </a>
        ))}
      </nav>

      {/* Print-only header with strategy description/script, parameters, base currency, benchmark, and assumptions */}
      <div className="bt-print-header">
        <h1 className="bt-print-title">{strategyName || 'Backtest Report'}</h1>
        <p className="bt-print-meta mono">
          {result.start} to {result.end} · Assets: {result.tickers.join(', ')} · Base currency:{' '}
          {baseCurrency ?? 'Asset native'} · Benchmark: {benchmark ?? 'None'}
          {settings ? ` · ${formatAssumptionsSummary(settings, benchmark)}` : ''}
        </p>
        {result.params.length > 0 ? (
          <p className="bt-print-meta mono">
            Parameters:{' '}
            {result.params.map((p) => `${p.name} = ${p.value}`).join(' · ')}
          </p>
        ) : null}
        {strategy?.kind === 'blocks' && strategy.blocks ? (
          <p className="bt-print-words">{describeBlocks(strategy.blocks)}</p>
        ) : null}
        {strategy?.script ? (
          <pre className="bt-print-script mono">
            <code>{strategy.script}</code>
          </pre>
        ) : null}
      </div>

      {fromEarlierRun ? (
        <div className="bt-notice bt-notice--warning" role="status">
          <span className="status-dot status-dot--warning" aria-hidden="true" />
          <span>Showing results from an earlier run. Fix the problem above to update.</span>
        </div>
      ) : isStale ? (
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
            {result.late_reason === 'prices'
              ? result.requested_start <= EARLIEST_DATE
                ? `Starts on ${result.start}, as early as the prices allow, including any warm-up the indicators need.`
                : `Started later than requested (${result.start} instead of ${result.requested_start}) because the prices of these assets start later.`
              : `Started later than requested (${result.start} instead of ${result.requested_start}) because the indicators needed earlier history to warm up.`}
          </span>
        </div>
      ) : null}

      {allFrom ? (
        <div className="bt-notice bt-notice--info" role="status">
          <span className="status-dot status-dot--warning" aria-hidden="true" />
          <span>
            Some assets join later, when their prices begin:{' '}
            {lateAssets.map((a) => `${a.ticker} ${a.first}`).join(', ')}. Until then Holding is split
            between the others, while a strategy can keep the missing shares in cash, so the two may
            not compare fairly.{' '}
            {dateRange.start < allFrom && allFrom < dateRange.end ? (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setCustomDateRange({ start: allFrom, end: dateRange.end })}
              >
                Start at {allFrom}
              </button>
            ) : null}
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

      <div id="bt-sec-summary">
        <Card
          title="Summary"
          subtitle={`${result.start} to ${result.end} · ${result.tickers.join(', ')}${
            result.risk_free?.rate !== null && result.risk_free
              ? ` · Cash & Sharpe use ${result.risk_free.ticker}`
              : ''
          } · ${HOLDING_LABEL} = ${HOLDING_EXPLANATION.toLowerCase()}`}
          actions={
            <div className="bt-export-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleExportDaily}>
                Daily CSV
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={result.trades.length === 0}
                onClick={handleExportTrades}
              >
                Trades CSV
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={handlePrint}>
                Print report
              </button>
            </div>
          }
        >
          <p className="bt-verdict">{verdict}</p>

          <div className="bt-metric-grid" role="list" aria-label="Backtest key metrics">
            {tiles.map((tile) => {
              const hintOpen = Boolean(expandedHints[tile.id])
              return (
                <div key={tile.id} className="bt-metric-tile" role="listitem" title={tile.hint}>
                  <div className="bt-metric-label-row">
                    <span className="bt-metric-label">{tile.label}</span>
                    <button
                      type="button"
                      className="bt-hint-toggle"
                      aria-label={`Explain ${tile.label}`}
                      aria-expanded={hintOpen}
                      title={tile.hint}
                      onClick={() => toggleHint(tile.id)}
                    >
                      i
                    </button>
                  </div>
                  <div
                    className={`bt-metric-value mono${tile.tone ? ` tone-${tile.tone}` : ''}`}
                  >
                    {tile.value}
                  </div>
                  <div className="bt-metric-hold mono">{tile.holdText}</div>
                  <div className={`bt-metric-hint${hintOpen ? ' is-open' : ''}`}>{tile.hint}</div>
                </div>
              )
            })}
          </div>
        </Card>
      </div>

      {account ? (
        <Card
          title="Your account"
          subtitle={`Includes starting money plus monthly deposits, added on the first trading day of each month and invested at the ${settings?.fill === 'same' ? 'same' : 'next'} close in proportion to what is held; the share in cash stays in cash.`}
        >
          <div className="bt-metric-grid bt-account-grid" role="list" aria-label="Account with deposits">
            <div className="bt-metric-tile" role="listitem">
              <div className="bt-metric-label">Paid in</div>
              <div className="bt-metric-value mono">
                {formatBacktestMoney(account.total_paid_in, baseCurrency)}
              </div>
              <div className="bt-metric-hint">Starting money plus all monthly deposits</div>
            </div>
            <div className="bt-metric-tile" role="listitem">
              <div className="bt-metric-label">Final value</div>
              <div className="bt-metric-value mono">
                {formatBacktestMoney(account.final_value, baseCurrency)}
              </div>
              <div className="bt-metric-hold mono">
                {HOLDING_LABEL}: {formatBacktestMoney(account.hold_final_value, baseCurrency)}
              </div>
              <div className="bt-metric-hint">Ending account balance</div>
            </div>
            <div className="bt-metric-tile" role="listitem">
              <div className="bt-metric-label">Gain in money</div>
              <div className={`bt-metric-value mono tone-${getSignedTone(accountGain)}`}>
                {formatBacktestMoney(accountGain, baseCurrency)}
              </div>
              <div className="bt-metric-hint">Final value minus total paid in</div>
            </div>
            <div className="bt-metric-tile" role="listitem">
              <div className="bt-metric-label">Money-weighted yearly return</div>
              <div
                className={`bt-metric-value mono tone-${getSignedTone(account.money_weighted_return)}`}
              >
                {formatBacktestPct(account.money_weighted_return, 1, true)}
              </div>
              <div className="bt-metric-hint">
                Annualized return weighted by the size and timing of each monthly deposit
              </div>
            </div>
          </div>
          <p className="bt-account-note">
            All other figures on this page leave monthly deposits out (time-weighted).
          </p>
        </Card>
      ) : null}

      <MarketContributionCard result={result} />

      <BacktestChart
        result={result}
        strategyName={strategyName}
        baseCurrency={baseCurrency}
      />

      <BacktestDetailTabs result={result} baseCurrency={baseCurrency} />
    </div>
  )
}
