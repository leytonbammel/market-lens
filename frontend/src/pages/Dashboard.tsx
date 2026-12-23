import React, { useEffect, useRef, useState } from 'react'
import AssetSearch from '../components/AssetSearch.tsx'
import AssetStatsTable from '../components/AssetStatsTable.tsx'
import CCFChart from '../components/CCFChart.tsx'
import CointegrationCard from '../components/CointegrationCard.tsx'
import CorrelationHeatmap from '../components/CorrelationHeatmap.tsx'
import DateRangePicker from '../components/DateRangePicker.tsx'
import EmptyState from '../components/EmptyState.tsx'
import InsightsCard from '../components/InsightsCard.tsx'
import LeadLagScannerCard from '../components/LeadLagScannerCard.tsx'
import PairChart from '../components/PairChart.tsx'
import PairScatterCard from '../components/PairScatterCard.tsx'
import PerformanceCard from '../components/PerformanceCard.tsx'
import PresetsMenu from '../components/PresetsMenu.tsx'
import RollingPairCard from '../components/RollingPairCard.tsx'
import ShortcutsHelpModal from '../components/ShortcutsHelpModal.tsx'
import TickerChips from '../components/TickerChips.tsx'
import WatchlistsMenu from '../components/WatchlistsMenu.tsx'
import WindowSelector from '../components/WindowSelector.tsx'
import { useIngestion } from '../hooks/useIngestion.ts'
import { useResolvedTheme } from '../hooks/useTheme.ts'
import { useUrlSync } from '../hooks/useUrlSync.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import { matchGlobalShortcut } from '../utils/shortcuts.ts'

export default function Dashboard() {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const swapFocusPair = useMarketStore((s) => s.swapFocusPair)
  const dateRange = useResolvedDateRange()
  const { resolvedTheme, toggleTheme } = useResolvedTheme()
  const queryString = useUrlSync()
  const { statuses, retryTicker, retryAllFailed, isAnyLoading } = useIngestion(
    selectedTickers,
    dateRange
  )

  const searchInputRef = useRef<HTMLInputElement>(null)
  const [copyFeedback, setCopyFeedback] = useState<'idle' | 'copied' | 'error'>('idle')
  const [shortcutsOpen, setShortcutsOpen] = useState(false)

  useEffect(() => {
    if (copyFeedback === 'idle') return
    const timer = window.setTimeout(() => setCopyFeedback('idle'), 2000)
    return () => window.clearTimeout(timer)
  }, [copyFeedback])

  useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      const action = matchGlobalShortcut(event, shortcutsOpen)
      if (!action) return

      if (action === 'focus-search') {
        const input = searchInputRef.current
        if (!input || input.disabled) return
        event.preventDefault()
        input.focus()
        return
      }

      if (action === 'toggle-theme') {
        event.preventDefault()
        toggleTheme()
        return
      }

      if (action === 'swap-pair') {
        event.preventDefault()
        swapFocusPair()
        return
      }

      if (action === 'toggle-help') {
        event.preventDefault()
        setShortcutsOpen((prev) => !prev)
        return
      }

      if (action === 'close-help') {
        event.preventDefault()
        setShortcutsOpen(false)
      }
    }

    document.addEventListener('keydown', onGlobalKeyDown)
    return () => document.removeEventListener('keydown', onGlobalKeyDown)
  }, [shortcutsOpen, toggleTheme, swapFocusPair])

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
          <h1 className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span>MarketLens</span>
          </h1>

          <div className="header-controls">
            <AssetSearch inputRef={searchInputRef} />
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
            <button
              type="button"
              className="btn btn-icon mono"
              onClick={() => setShortcutsOpen(true)}
              aria-label="Keyboard shortcuts help"
              aria-haspopup="dialog"
              aria-expanded={shortcutsOpen}
              title="Keyboard shortcuts (?)"
            >
              ?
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
        {selectedTickers.length === 0 ? (
          <EmptyState />
        ) : selectedTickers.length === 1 ? (
          <div className="workspace-stack">
            <PerformanceCard />
            <AssetStatsTable />
            <EmptyState />
          </div>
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

            <PerformanceCard />

            <div className="workspace-pair-row">
              <PairScatterCard />
              <CCFChart />
            </div>

            <div className="workspace-pair-row">
              <CointegrationCard />
              <LeadLagScannerCard />
            </div>

            <AssetStatsTable />
          </div>
        )}
      </main>

      <ShortcutsHelpModal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />
    </div>
  )
}
