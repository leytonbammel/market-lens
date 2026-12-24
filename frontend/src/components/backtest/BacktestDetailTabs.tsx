import React, { useEffect, useMemo, useRef, useState } from 'react'
import type {
  BacktestSuccessResponse,
  BasePerformanceMetrics,
  TradeRow,
} from '../../api/backtestApi.ts'
import { useChartTokens } from '../../hooks/useTheme.ts'
import { getSignedTone } from '../../utils/assetStats.ts'
import { escapePlotlyText } from '../../utils/backtest/plotlyText.ts'
import {
  buildMonthlyMatrix,
  buildTradesCsv,
  computeHoldYearlyReturns,
  DASH,
  formatBacktestMoney,
  formatBacktestNumber,
  formatBacktestPct,
  formatExitReason,
  MONTH_LABELS,
} from '../../utils/backtest/results.ts'
import { triggerCsvDownload } from '../../utils/csv.ts'
import Card from '../Card.tsx'
import Plot from '../Plot.tsx'
import ExitsPanel from './ExitsPanel.tsx'
import PricePositionsChart from './PricePositionsChart.tsx'
import RulesPanel from './RulesPanel.tsx'

type DetailTab = 'months' | 'trades' | 'assets' | 'stats' | 'plots'
type TradeSortKey = 'entry' | 'exit' | 'ticker' | 'side' | 'days' | 'return' | 'pnl' | 'costs'

export interface BacktestDetailTabsProps {
  result: BacktestSuccessResponse
  baseCurrency: string | null
}

const INITIAL_TRADE_ROWS = 25

function toneClass(val: number | null | undefined): string {
  return `is-num mono tone-${getSignedTone(val)}`
}

/** A return that is shown as 0.0% is neither a gain nor a loss. */
function returnToneClass(val: number | null | undefined): string {
  return toneClass(val != null && Math.abs(val) < 0.0005 ? 0 : val)
}

function monthHeatBg(value: number | null | undefined): string | undefined {
  if (value === null || value === undefined || !Number.isFinite(value)) return undefined
  const mag = Math.min(1, Math.abs(value) / 0.12)
  const alpha = 0.08 + mag * 0.28
  return value >= 0
    ? `rgba(10, 172, 35, ${alpha.toFixed(2)})`
    : `rgba(220, 60, 61, ${alpha.toFixed(2)})`
}

export default function BacktestDetailTabs({
  result,
  baseCurrency,
}: BacktestDetailTabsProps) {
  const hasPlots = result.plots.length > 0
  const [activeTab, setActiveTab] = useState<DetailTab>('months')
  const [sortKey, setSortKey] = useState<TradeSortKey>('entry')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [showAllTrades, setShowAllTrades] = useState(false)
  const [selectedAsset, setSelectedAsset] = useState<string>(
    () => result.tickers[0] ?? result.assets[0]?.ticker ?? ''
  )
  const [zoomedTrade, setZoomedTrade] = useState<TradeRow | null>(null)
  const [returnTradeKey, setReturnTradeKey] = useState<string | null>(null)
  const priceChartRef = useRef<HTMLDivElement>(null)
  const tradesTableRef = useRef<HTMLTableElement>(null)
  const tokens = useChartTokens()

  const getTradeKey = (t: TradeRow) => `${t.ticker}|${t.side}|${t.entry}|${t.exit ?? 'open'}|${t.days}`

  useEffect(() => {
    setZoomedTrade(null)
    setReturnTradeKey(null)
    setSelectedAsset((prev) => {
      if (prev && result.tickers.includes(prev)) return prev
      return result.tickers[0] ?? result.assets[0]?.ticker ?? ''
    })
  }, [result])

  const openTradeOnChart = (trade: TradeRow) => {
    setSelectedAsset(trade.ticker)
    setZoomedTrade(trade)
    setReturnTradeKey(getTradeKey(trade))
    setActiveTab('assets')
    window.requestAnimationFrame(() => {
      const el = priceChartRef.current
      if (!el) return
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      el.focus({ preventScroll: true })
    })
  }

  const handleBackToTrades = () => {
    const key = returnTradeKey
    setActiveTab('trades')
    window.requestAnimationFrame(() => {
      if (!key) return
      const rows = tradesTableRef.current?.querySelectorAll<HTMLTableRowElement>('tr[data-trade-key]')
      if (!rows) return
      for (const row of rows) {
        if (row.dataset.tradeKey === key) {
          row.focus()
          row.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
          break
        }
      }
    })
  }

  const effectiveTab: DetailTab = activeTab === 'plots' && !hasPlots ? 'months' : activeTab

  const sortedTrades = useMemo(() => {
    const copy = [...result.trades]
    copy.sort((a, b) => {
      let cmp = 0
      if (sortKey === 'ticker' || sortKey === 'side' || sortKey === 'entry') {
        cmp = String(a[sortKey]).localeCompare(String(b[sortKey]))
      } else if (sortKey === 'exit') {
        cmp = (a.exit ?? '9999-99-99').localeCompare(b.exit ?? '9999-99-99')
      } else {
        cmp = (a[sortKey] as number) - (b[sortKey] as number)
      }
      return sortDir === 'asc' ? cmp : -cmp
    })
    return copy
  }, [result.trades, sortKey, sortDir])

  const visibleTrades = showAllTrades
    ? sortedTrades
    : sortedTrades.slice(0, INITIAL_TRADE_ROWS)

  const holdSeries = useMemo(
    () => result.comparisons.find((c) => c.id === 'hold') ?? null,
    [result.comparisons]
  )

  const holdYearlyByYear = useMemo(
    () => (holdSeries ? computeHoldYearlyReturns(result.dates, holdSeries.values) : {}),
    [holdSeries, result.dates]
  )

  const monthRows = useMemo(
    () =>
      buildMonthlyMatrix(
        result.calendar?.monthly ?? [],
        result.calendar?.yearly ?? [],
        holdYearlyByYear
      ),
    [result.calendar, holdYearlyByYear]
  )

  const toggleSort = (key: TradeSortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(key)
      setSortDir(key === 'ticker' || key === 'side' ? 'asc' : 'desc')
    }
  }

  const handleExportTrades = () => {
    const csv = buildTradesCsv(sortedTrades)
    triggerCsvDownload(`backtest-trades-${result.start}-to-${result.end}.csv`, csv)
  }

  const tabs: Array<{ id: DetailTab; label: string }> = [
    { id: 'months', label: 'Months' },
    { id: 'trades', label: `Trades (${result.trades.length})` },
    { id: 'assets', label: `Assets (${result.assets.length})` },
    { id: 'stats', label: 'Statistics' },
    ...(hasPlots ? [{ id: 'plots' as const, label: `Plots (${result.plots.length})` }] : []),
  ]

  const statColumns: Array<{ key: string; label: string; metrics: BasePerformanceMetrics | null }> =
    [
      { key: 'strategy', label: 'Strategy', metrics: result.metrics },
      ...result.comparisons.map((c) => ({ key: c.id, label: c.label, metrics: c.metrics })),
      ...(result.split
        ? [
            {
              key: 'before',
              label: `Strategy before ${result.split.date}`,
              metrics: result.split.strategy.before,
            },
            {
              key: 'after',
              label: `Strategy after ${result.split.date}`,
              metrics: result.split.strategy.after,
            },
            {
              key: 'hold-before',
              label: `Holding before ${result.split.date}`,
              metrics: result.split.hold.before,
            },
            {
              key: 'hold-after',
              label: `Holding after ${result.split.date}`,
              metrics: result.split.hold.after,
            },
          ]
        : []),
    ]

  const statRows: Array<{
    label: string
    hint: string
    render: (m: BasePerformanceMetrics | null) => string
  }> = [
    {
      label: 'Total return',
      hint: 'Cumulative percentage change over the period',
      render: (m) => formatBacktestPct(m?.total_return, 1, true),
    },
    {
      label: 'Yearly return (CAGR)',
      hint: 'Compound annualized growth rate',
      render: (m) => formatBacktestPct(m?.ann_return, 1, true),
    },
    {
      label: 'Yearly volatility',
      hint: 'Annualized standard deviation of daily returns',
      render: (m) => formatBacktestPct(m?.ann_vol, 1, false),
    },
    {
      label: 'Sharpe ratio',
      hint: 'Return per unit of total volatility (higher is steadier)',
      render: (m) => formatBacktestNumber(m?.sharpe, 2, false),
    },
    {
      label: 'Sortino ratio',
      hint: 'Return per unit of downside volatility',
      render: (m) => formatBacktestNumber(m?.sortino, 2, false),
    },
    {
      label: 'Calmar ratio',
      hint: 'Yearly return divided by worst fall',
      render: (m) => formatBacktestNumber(m?.calmar, 2, false),
    },
    {
      label: 'Worst fall (max drawdown)',
      hint: 'Largest peak-to-trough drop',
      render: (m) => formatBacktestPct(m?.max_drawdown, 1, false),
    },
    {
      label: 'Longest fall (days)',
      hint: 'Longest calendar stretch below a prior peak',
      render: (m) =>
        m?.longest_fall_days !== null && m?.longest_fall_days !== undefined
          ? `${m.longest_fall_days}d`
          : DASH,
    },
    {
      label: 'Best day',
      hint: 'Largest single-day gain',
      render: (m) => formatBacktestPct(m?.best_day, 2, true),
    },
    {
      label: 'Worst day',
      hint: 'Largest single-day drop',
      render: (m) => formatBacktestPct(m?.worst_day, 2, true),
    },
  ]

  const sortIndicator = (key: TradeSortKey) =>
    sortKey === key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ''

  return (
    <div id="bt-sec-details">
    <Card
      title="Details"
      actions={
        <div className="segmented" role="tablist" aria-label="Backtest detail sections">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={effectiveTab === tab.id}
              className={effectiveTab === tab.id ? 'segmented-btn is-active' : 'segmented-btn'}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      }
    >
      <div
        className={
          effectiveTab === 'months' ? 'bt-tab-pane' : 'bt-tab-pane bt-print-only-pane'
        }
      >
          {monthRows.length === 0 ? (
            <p className="bt-empty-inline">
              {result.bust
                ? 'Monthly breakdown is unavailable because equity reached zero.'
                : 'Range is too short for monthly returns.'}
            </p>
          ) : (
            <>
              <div
                className="table-scroll"
                role="region"
                aria-label="Monthly returns heat table"
                tabIndex={0}
              >
                <table className="stats-table bt-months-table">
                  <thead>
                    <tr>
                      <th scope="col">Year</th>
                      {MONTH_LABELS.map((m) => (
                        <th key={m} scope="col" className="is-num">
                          {m}
                        </th>
                      ))}
                      <th scope="col" className="is-num">
                        Year
                      </th>
                      {holdSeries ? (
                        <th scope="col" className="is-num">
                          Holding
                        </th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {monthRows.map((row) => (
                      <tr key={row.year}>
                        <th scope="row" className="mono">
                          {row.year}
                        </th>
                        {row.months.map((cell, mIdx) => (
                          <td
                            key={mIdx}
                            className="is-num mono bt-heat-cell"
                            style={
                              cell ? { backgroundColor: monthHeatBg(cell.return) } : undefined
                            }
                            title={
                              cell
                                ? `${cell.start} to ${cell.end}${cell.partial ? ' (partial month)' : ''}`
                                : undefined
                            }
                          >
                            {cell ? (
                              <span className={cell.partial ? 'bt-partial' : undefined}>
                                {formatBacktestPct(cell.return, 1, true)}
                              </span>
                            ) : (
                              DASH
                            )}
                          </td>
                        ))}
                        <td
                          className="is-num mono bt-heat-cell bt-year-total"
                          style={
                            row.yearly
                              ? { backgroundColor: monthHeatBg(row.yearly.return) }
                              : undefined
                          }
                          title={
                            row.yearly
                              ? `${row.yearly.start} to ${row.yearly.end}${row.yearly.partial ? ' (partial year)' : ''}`
                              : undefined
                          }
                        >
                          {row.yearly ? (
                            <span className={row.yearly.partial ? 'bt-partial' : undefined}>
                              {formatBacktestPct(row.yearly.return, 1, true)}
                            </span>
                          ) : (
                            DASH
                          )}
                        </td>
                        {holdSeries ? (
                          <td
                            className={returnToneClass(row.holdYearly)}
                            title={
                              row.yearly?.partial
                                ? `Equal-weight hold over ${row.yearly.start} to ${row.yearly.end} (partial year)`
                                : `Equal-weight hold in ${row.year}`
                            }
                          >
                            <span className={row.yearly?.partial ? 'bt-partial' : undefined}>
                              {formatBacktestPct(row.holdYearly, 1, true)}
                            </span>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="bt-footnote">
                Dotted underline marks a partial month or year (test started or ended mid-period).
              </p>
            </>
          )}
        </div>

      {effectiveTab === 'trades' ? (
        <div className="bt-tab-pane">
          <div className="bt-tab-toolbar">
            <span className="bt-tab-meta">
              {result.trade_summary.closed} closed, {result.trade_summary.open} open
              {result.trade_summary.avg_days !== null
                ? ` · avg hold ${formatBacktestNumber(result.trade_summary.avg_days, 1)} days`
                : ''}
            </span>
            {result.trades.length > 0 ? (
              <button type="button" className="btn btn-sm" onClick={handleExportTrades}>
                Export CSV
              </button>
            ) : null}
          </div>

          <ExitsPanel
            tradeSummary={result.trade_summary}
            exits={result.exits}
            baseCurrency={baseCurrency}
          />

          {result.trades.length === 0 ? (
            <p className="bt-empty-inline">No trades were taken in this period.</p>
          ) : (
            <>
              <div className="table-scroll" role="region" aria-label="Trades table" tabIndex={0}>
                <table ref={tradesTableRef} className="stats-table bt-trades-table">
                  <thead>
                    <tr>
                      <th scope="col">
                        <button
                          type="button"
                          className="bt-sort-btn"
                          onClick={() => toggleSort('ticker')}
                        >
                          Asset{sortIndicator('ticker')}
                        </button>
                      </th>
                      <th scope="col">
                        <button
                          type="button"
                          className="bt-sort-btn"
                          onClick={() => toggleSort('side')}
                        >
                          Side{sortIndicator('side')}
                        </button>
                      </th>
                      <th scope="col">
                        <button
                          type="button"
                          className="bt-sort-btn"
                          onClick={() => toggleSort('entry')}
                        >
                          Entered{sortIndicator('entry')}
                        </button>
                      </th>
                      <th scope="col">
                        <button
                          type="button"
                          className="bt-sort-btn"
                          onClick={() => toggleSort('exit')}
                        >
                          Exited{sortIndicator('exit')}
                        </button>
                      </th>
                      <th scope="col" className="is-num">
                        <button
                          type="button"
                          className="bt-sort-btn"
                          onClick={() => toggleSort('days')}
                        >
                          Days{sortIndicator('days')}
                        </button>
                      </th>
                      <th scope="col" className="is-num">
                        <button
                          type="button"
                          className="bt-sort-btn"
                          onClick={() => toggleSort('return')}
                        >
                          Return{sortIndicator('return')}
                        </button>
                      </th>
                      <th scope="col" className="is-num">
                        Worst / best move
                      </th>
                      <th scope="col" className="is-num">
                        <button
                          type="button"
                          className="bt-sort-btn"
                          onClick={() => toggleSort('pnl')}
                        >
                          Gain / Loss{sortIndicator('pnl')}
                        </button>
                      </th>
                      <th scope="col" className="is-num bt-col-costs">
                        <button
                          type="button"
                          className="bt-sort-btn"
                          onClick={() => toggleSort('costs')}
                        >
                          Costs{sortIndicator('costs')}
                        </button>
                      </th>
                      <th scope="col" className="bt-col-reason">
                        Exit reason
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleTrades.map((t: TradeRow, idx: number) => {
                      const tradeKey = getTradeKey(t)
                      return (
                      <tr
                        key={`${t.ticker}-${t.entry}-${idx}`}
                        data-trade-key={tradeKey}
                        className="bt-trade-row is-clickable"
                        tabIndex={0}
                        aria-label={`View ${t.ticker} ${t.side} trade entered ${t.entry} on price chart`}
                        onClick={() => openTradeOnChart(t)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            openTradeOnChart(t)
                          }
                        }}
                      >
                        <td className="mono">{t.ticker}</td>
                        <td>{t.side}</td>
                        <td className="mono">{t.entry}</td>
                        <td className="mono">{t.exit ?? 'Still open'}</td>
                        <td className="is-num mono">{t.days}</td>
                        <td className={returnToneClass(t.return)}>
                          {formatBacktestPct(t.return, 1, true)}
                        </td>
                        <td className="is-num mono bt-excursion">
                          {formatBacktestPct(t.worst, 1, true)} /{' '}
                          {formatBacktestPct(t.best, 1, true)}
                        </td>
                        <td className={toneClass(t.pnl)}>
                          {formatBacktestMoney(t.pnl, baseCurrency)}
                        </td>
                        <td className="is-num mono bt-col-costs">
                          {formatBacktestMoney(t.costs, baseCurrency)}
                        </td>
                        <td className="bt-col-reason">{formatExitReason(t.exit_reason)}</td>
                      </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <p className="bt-footnote">
                Click any trade row (or press Enter) to inspect it on the Price and positions chart.
              </p>

              {!showAllTrades && sortedTrades.length > INITIAL_TRADE_ROWS ? (
                <div className="bt-show-more">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setShowAllTrades(true)}
                  >
                    Show all {sortedTrades.length} trades
                  </button>
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {effectiveTab === 'assets' ? (
        <div className="bt-tab-pane bt-assets-pane">
          <div
            ref={priceChartRef}
            tabIndex={-1}
            role="region"
            aria-label="Price and positions chart"
            className="bt-pp-focus-wrap"
          >
            <PricePositionsChart
              result={result}
              baseCurrency={baseCurrency}
              selectedAsset={selectedAsset}
              onSelectAsset={setSelectedAsset}
              zoomedTrade={zoomedTrade}
              onClearZoom={() => setZoomedTrade(null)}
              onBackToTrades={returnTradeKey ? handleBackToTrades : null}
            />
          </div>

          <div
            className="table-scroll"
            role="region"
            aria-label="Per-asset contribution table"
            tabIndex={0}
          >
            <table className="stats-table">
              <thead>
                <tr>
                  <th scope="col">Asset</th>
                  <th scope="col" className="is-num">
                    Contribution
                  </th>
                  <th scope="col" className="is-num">
                    Gain / Loss
                  </th>
                  <th scope="col" className="is-num">
                    Time held
                  </th>
                  <th scope="col" className="is-num">
                    Avg weight
                  </th>
                  <th scope="col" className="is-num">
                    Trades
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.assets.map((asset) => (
                  <tr
                    key={asset.ticker}
                    className={
                      asset.ticker === selectedAsset
                        ? 'bt-asset-row is-clickable is-selected'
                        : 'bt-asset-row is-clickable'
                    }
                    tabIndex={0}
                    aria-label={`Show ${asset.ticker} on price and positions chart`}
                    onClick={() => {
                      setSelectedAsset(asset.ticker)
                      setZoomedTrade(null)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setSelectedAsset(asset.ticker)
                        setZoomedTrade(null)
                      }
                    }}
                  >
                    <td className="mono">{asset.ticker}</td>
                    <td className={returnToneClass(asset.contribution)}>
                      {formatBacktestPct(asset.contribution, 1, true)}
                    </td>
                    <td className={toneClass(asset.pnl)}>
                      {formatBacktestMoney(asset.pnl, baseCurrency)}
                    </td>
                    <td className="is-num mono">{formatBacktestPct(asset.held, 1, false)}</td>
                    <td className="is-num mono">
                      {formatBacktestPct(asset.average_weight, 1, false)}
                    </td>
                    <td className="is-num mono">{asset.trades}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {effectiveTab === 'stats' ? (
        <div className="bt-tab-pane">
          <div
            className="table-scroll"
            role="region"
            aria-label="Full statistics comparison table"
            tabIndex={0}
          >
            <table className="stats-table">
              <thead>
                <tr>
                  <th scope="col">Metric</th>
                  {statColumns.map((col) => (
                    <th key={col.key} scope="col" className="is-num">
                      {col.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {statRows.map((row) => (
                  <tr key={row.label}>
                    <td>
                      <div className="bt-stat-label">{row.label}</div>
                      <div className="bt-stat-hint">{row.hint}</div>
                    </td>
                    {statColumns.map((col) => (
                      <td key={col.key} className="is-num mono">
                        {row.render(col.metrics)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <RulesPanel rules={result.rules} />
        </div>
      ) : null}

      {effectiveTab === 'plots' && hasPlots ? (
        <div className="bt-tab-pane bt-plots-stack">
          {result.plots.map((group) => (
            <div key={group.name} className="bt-plot-group">
              <h3 className="bt-section-title">{group.name}</h3>
              <Plot
                data={group.lines.map((line, idx) => {
                  const safeLineName = escapePlotlyText(line.ticker ?? group.name)
                  return {
                    type: 'scatter',
                    mode: 'lines',
                    name: safeLineName,
                    x: result.dates,
                    y: line.values,
                    line: { color: tokens.series[idx % tokens.series.length], width: 2 },
                    hovertemplate: `%{x}<br>${safeLineName}: %{y}<extra></extra>`,
                  }
                })}
                layout={{
                  margin: { l: 54, r: 16, t: 12, b: 36 },
                  hovermode: 'x unified',
                  showlegend: group.lines.length >= 2,
                  legend: { orientation: 'h', y: 1.04, x: 0 },
                  xaxis: { showgrid: true, zeroline: false },
                  yaxis: { showgrid: true, zeroline: false },
                }}
                className="bt-extra-plot"
                ariaLabel={`Custom plot ${group.name}`}
              />
            </div>
          ))}
        </div>
      ) : null}
    </Card>
    </div>
  )
}
