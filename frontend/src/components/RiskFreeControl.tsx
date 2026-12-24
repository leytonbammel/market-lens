import React, { useId } from 'react'
import type { AssetCurrenciesResponse } from '../api/marketApi.ts'
import { useMarketStore } from '../store/useMarketStore.ts'
import { isJobTerminal, type TickerIngestionStatus } from '../utils/ingestion.ts'
import { buildRiskFreeNotice, isRiskFreeChoice, RISK_FREE_TICKER } from '../utils/riskFree.ts'
import { getStressBenchmarkProblem } from '../utils/stress.ts'

interface RiskFreeControlProps {
  currencies: AssetCurrenciesResponse | undefined
  statuses: Record<string, TickerIngestionStatus>
  /** A newer answer than `currencies` is on its way. */
  refreshing: boolean
  onRetryTicker: (ticker: string) => void
}

/** Above the views with Sharpe ratios, and in print: what these are measured against. */
export default function RiskFreeControl({
  currencies,
  statuses,
  refreshing,
  onRetryTicker,
}: RiskFreeControlProps) {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const base = useMarketStore((s) => s.baseCurrency)
  const riskFree = useMarketStore((s) => s.riskFree)
  const setRiskFree = useMarketStore((s) => s.setRiskFree)
  const selectId = useId()
  const status = statuses[RISK_FREE_TICKER]
  const problem = riskFree ? getStressBenchmarkProblem(RISK_FREE_TICKER, status) : null

  const control = (
    <span className="currency-notice-control">
      <label htmlFor={selectId} className="control-label">
        Risk-free rate
      </label>
      <select
        id={selectId}
        className="select-input"
        value={riskFree ?? ''}
        onChange={(e) => setRiskFree(isRiskFreeChoice(e.target.value) ? e.target.value : null)}
      >
        <option value="">0 (none)</option>
        <option value="tbill">3-month US T-bill</option>
      </select>
    </span>
  )
  if (!riskFree) return <div className="risk-free-control">{control}</div>

  return (
    <div className="currency-notice risk-free-notice">
      <div className="notice-banner" role="status">
        <span className="notice-banner-tag">Risk-free rate</span>
        <span className="notice-banner-text">
          {buildRiskFreeNotice(currencies, base, selectedTickers, statuses, refreshing)}
          {status && !isJobTerminal(status.state) ? ' Loading the rate…' : ''}
        </span>
        {control}
      </div>
      {problem && (
        <div className="notice-banner notice-banner--error" role="alert">
          <span className="notice-banner-tag notice-banner-tag--critical">Risk-free rate</span>
          <span className="notice-banner-text">{problem.replace(/\.$/, '')}. Older stored rates are used if any.</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onRetryTicker(RISK_FREE_TICKER)}
          >
            Retry
          </button>
        </div>
      )}
    </div>
  )
}
