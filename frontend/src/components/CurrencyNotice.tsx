import React, { useId } from 'react'
import type { AssetCurrenciesResponse } from '../api/marketApi.ts'
import { useMarketStore } from '../store/useMarketStore.ts'
import { BASE_CURRENCIES, buildCurrencyNotice } from '../utils/currency.ts'
import type { TickerIngestionStatus } from '../utils/ingestion.ts'

interface CurrencyNoticeProps {
  currencies: AssetCurrenciesResponse | undefined
  statuses: Record<string, TickerIngestionStatus>
  onRetryTicker: (ticker: string) => void
}

/** Above every view, and in print: which currencies the numbers are in. */
export default function CurrencyNotice({
  currencies,
  statuses,
  onRetryTicker,
}: CurrencyNoticeProps) {
  const base = useMarketStore((s) => s.baseCurrency)
  const setBase = useMarketStore((s) => s.setBaseCurrency)
  const selectId = useId()
  const notice = buildCurrencyNotice(currencies, base, statuses)
  if (!notice) return null

  return (
    <div className="currency-notice">
      <div className="notice-banner" role="status">
        <span className="notice-banner-tag">{notice.tag}</span>
        <span className="notice-banner-text">{notice.text}</span>
        <span className="currency-notice-control">
          <label htmlFor={selectId} className="control-label">
            Show in
          </label>
          <select
            id={selectId}
            className="select-input"
            value={base ?? ''}
            onChange={(e) => setBase(e.target.value || null)}
          >
            <option value="">As quoted</option>
            {BASE_CURRENCIES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </span>
      </div>
      {notice.failedRates.length > 0 && (
        <div className="notice-banner notice-banner--error" role="alert">
          <span className="notice-banner-tag notice-banner-tag--critical">Exchange rates</span>
          <span className="notice-banner-text">
            The latest load failed for{' '}
            <span className="mono">{notice.failedRates.join(', ')}</span>. Older stored rates are
            used where there are any; assets without a rate are left out.
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => notice.failedRates.forEach(onRetryTicker)}
          >
            Retry
          </button>
        </div>
      )}
    </div>
  )
}
