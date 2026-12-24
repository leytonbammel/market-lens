import { useEffect } from 'react'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import { serializeUrlState } from '../utils/urlState.ts'

export function useUrlSync(): string {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const datePreset = useMarketStore((s) => s.datePreset)
  const windowDays = useMarketStore((s) => s.window)
  const focusPair = useMarketStore((s) => s.focusPair)
  const activeView = useMarketStore((s) => s.activeView)
  const portfolioWeights = useMarketStore((s) => s.portfolioWeights)
  const heatmapRegime = useMarketStore((s) => s.heatmapRegime)
  const stressBenchmark = useMarketStore((s) => s.stressBenchmark)
  const portfolioBenchmark = useMarketStore((s) => s.portfolioBenchmark)
  const baseCurrency = useMarketStore((s) => s.baseCurrency)
  const riskFree = useMarketStore((s) => s.riskFree)
  const dateRange = useResolvedDateRange()

  const queryString = serializeUrlState({
    selectedTickers,
    datePreset,
    dateRange,
    window: windowDays,
    focusPair,
    activeView,
    portfolioWeights,
    heatmapRegime,
    stressBenchmark,
    portfolioBenchmark,
    baseCurrency,
    riskFree,
  })

  useEffect(() => {
    if (typeof window === 'undefined') return
    const nextUrl =
      selectedTickers.length > 0
        ? `${window.location.pathname}${queryString}${window.location.hash}`
        : `${window.location.pathname}${window.location.hash}`

    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`
    if (nextUrl !== currentUrl) {
      window.history.replaceState(null, '', nextUrl)
    }
  }, [queryString, selectedTickers.length])

  return queryString
}
