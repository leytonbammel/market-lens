import React, { useEffect, useState } from 'react'
import AssetSearch from '../components/AssetSearch.tsx'
import AssetStatsTable from '../components/AssetStatsTable.tsx'
import CCFChart from '../components/CCFChart.tsx'
import CointegrationCard from '../components/CointegrationCard.tsx'
import CorrelationHeatmap from '../components/CorrelationHeatmap.tsx'
import DateRangePicker from '../components/DateRangePicker.tsx'
import EmptyState from '../components/EmptyState.tsx'
import InsightsCard from '../components/InsightsCard.tsx'
import PairChart from '../components/PairChart.tsx'
import PresetsMenu from '../components/PresetsMenu.tsx'
import RollingPairCard from '../components/RollingPairCard.tsx'
import TickerChips from '../components/TickerChips.tsx'
import WatchlistsMenu from '../components/WatchlistsMenu.tsx'
import WindowSelector from '../components/WindowSelector.tsx'
import { useIngestion } from '../hooks/useIngestion.ts'
import { useResolvedTheme } from '../hooks/useTheme.ts'
import { useUrlSync } from '../hooks/useUrlSync.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'

export default function Dashboard() {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const dateRange = useResolvedDateRange()
  const { resolvedTheme, toggleTheme } = useResolvedTheme()
  const queryString = useUrlSync()
  const { statuses, retryTicker, retryAllFailed, isAnyLoading } = useIngestion(
    selectedTickers,
    dateRange
  )

  const [copyFeedback, setCopyFeedback] = useState<'idle' | 'copied' | 'error'>('idle')

  useEffect(() => {
    if (copyFeedback === 'idle') return
    const timer = window.setTimeout(() => setCopyFeedback('idle'), 2000)
    return () => window.clearTimeout(timer)
  }, [copyFeedback])

  const handleCopyLink = async () => {
    const shareUrl = `${window.location.origin}${window.location.pathname}${queryString}`
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(shareUrl)
      } else {
        const input = document.createElement('input')
        input.value = shareUrl
        document.body.appendChild(input)
        input.select()
        document.execCommand('copy')
        document.body.removeChild(input)
      }
      setCopyFeedback('copied')
    } catch {
      setCopyFeedback('error')
    }
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-row">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span>MarketLens</span>
          </div>

          <div className="header-controls">
            <AssetSearch />
            <DateRangePicker />
            <WindowSelector />
          </div>

          <div className="header-actions">
            <PresetsMenu />
            <WatchlistsMenu />
            <button
              type="button"
              className="btn"
              onClick={() => void handleCopyLink()}
              aria-label="Copy shareable link to current view"
            >
              {copyFeedback === 'copied'
                ? 'Copied'
                : copyFeedback === 'error'
                  ? 'Copy failed'
                  : 'Copy link'}
            </button>
            <button
              type="button"
              className="btn"
              onClick={toggleTheme}
              aria-label={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} theme`}
              aria-pressed={resolvedTheme === 'light'}
            >
              {resolvedTheme === 'dark' ? 'Light' : 'Dark'}
            </button>
          </div>
        </div>
      </header>

      <TickerChips
        statuses={statuses}
        onRetryTicker={retryTicker}
        onRetryAllFailed={retryAllFailed}
      />

      <main className="app-main">
        {selectedTickers.length < 2 ? (
          <EmptyState />
        ) : (
          <div className="workspace-stack">
            <div className="workspace-grid">
              <div className="heatmap-column">
                <CorrelationHeatmap isAnyLoading={isAnyLoading} />
              </div>
              <div className="pair-column">
                <PairChart />
                <RollingPairCard />
              </div>
            </div>

            <InsightsCard />
            <AssetStatsTable />

            <div className="workspace-pair-row">
              <CCFChart />
              <CointegrationCard />
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
