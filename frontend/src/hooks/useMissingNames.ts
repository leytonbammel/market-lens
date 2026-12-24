import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { assetSearchQuery } from '../api/marketApi.ts'
import { useMarketStore } from '../store/useMarketStore.ts'
import { isCsvTicker } from '../utils/presets.ts'

/** Look up the names of tickers that came without one, as in a link from someone else. */
export function useMissingNames(selectedTickers: readonly string[]): void {
  const queryClient = useQueryClient()
  const askedRef = useRef(new Set<string>())

  useEffect(() => {
    let cancelled = false
    const lookUp = async () => {
      // One at a time: every lookup is a request to Yahoo.
      for (const ticker of selectedTickers) {
        if (cancelled) return
        const { tickerNames, setTickerName } = useMarketStore.getState()
        if (tickerNames[ticker] || isCsvTicker(ticker) || ticker.startsWith('FRED:')) continue
        if (askedRef.current.has(ticker)) continue
        askedRef.current.add(ticker)
        try {
          const results = await queryClient.fetchQuery({
            ...assetSearchQuery(ticker),
            retry: false,
          })
          const name = results.find((item) => item.ticker === ticker)?.name
          if (name && name !== ticker) setTickerName(ticker, name)
        } catch {
          // The ticker alone is enough to go on. Ask again when the basket changes.
          askedRef.current.delete(ticker)
        }
      }
    }
    void lookUp()
    return () => {
      cancelled = true
    }
  }, [selectedTickers, queryClient])
}
