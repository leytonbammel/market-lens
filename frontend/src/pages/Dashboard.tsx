import React, { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useAssetCurrencies } from '../api/marketApi.ts'
import AssetSearch from '../components/AssetSearch.tsx'
import AssetStatsTable from '../components/AssetStatsTable.tsx'
import Card from '../components/Card.tsx'
import CCFChart from '../components/CCFChart.tsx'
import CointegrationCard from '../components/CointegrationCard.tsx'
import CommandPalette from '../components/CommandPalette.tsx'
import CorrelationHeatmap from '../components/CorrelationHeatmap.tsx'
import CurrencyNotice from '../components/CurrencyNotice.tsx'
import DateRangePicker from '../components/DateRangePicker.tsx'
import EmptyState from '../components/EmptyState.tsx'
import HeaderMoreMenu from '../components/HeaderMoreMenu.tsx'
import ImportCsvDialog from '../components/ImportCsvDialog.tsx'
import InsightsCard from '../components/InsightsCard.tsx'
import LeadLagScannerCard from '../components/LeadLagScannerCard.tsx'
import PairChart from '../components/PairChart.tsx'
import PairScatterCard from '../components/PairScatterCard.tsx'
import PairSelectorBar from '../components/PairSelectorBar.tsx'
import PerformanceCard from '../components/PerformanceCard.tsx'
import PortfolioView from '../components/PortfolioView.tsx'
import PresetsMenu from '../components/PresetsMenu.tsx'
import RiskFreeControl from '../components/RiskFreeControl.tsx'
import RollingPairCard from '../components/RollingPairCard.tsx'
import SectionNav from '../components/SectionNav.tsx'
import ShortcutsHelpModal from '../components/ShortcutsHelpModal.tsx'
import SummaryCard from '../components/SummaryCard.tsx'
import TickerChips from '../components/TickerChips.tsx'
import ViewTabs from '../components/ViewTabs.tsx'
import WindowSelector from '../components/WindowSelector.tsx'
import { IngestionStatusContext } from '../hooks/useAwaitingTickers.ts'
import { useIngestion } from '../hooks/useIngestion.ts'
import { useMissingNames } from '../hooks/useMissingNames.ts'
import { useResolvedTheme } from '../hooks/useTheme.ts'
import { useUrlSync } from '../hooks/useUrlSync.ts'
import { useBacktestStore } from '../store/useBacktestStore.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import { decodeSharedStrategy, STRATEGY_URL_PARAM } from '../utils/backtest/shareLink.ts'
import { getBacktestLoadPlan } from '../utils/backtest/loading.ts'
import { getRatesToLoad, withRateStatuses } from '../utils/currency.ts'
import { formatRangeToggleLabel } from '../utils/dates.ts'
import { isJobTerminal } from '../utils/ingestion.ts'
import { getPortfolioBenchmarkToLoad } from '../utils/portfolio.ts'
import { getRiskFreeTickerToLoad } from '../utils/riskFree.ts'
import { getOverviewSections, getPairSections } from '../utils/sections.ts'
import { matchGlobalShortcut } from '../utils/shortcuts.ts'
import { getStressBenchmarkToLoad } from '../utils/stress.ts'

const BacktestView = lazy(() => import('../components/backtest/BacktestView.tsx'))

export default function Dashboard() {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const focusPair = useMarketStore((s) => s.focusPair)
  const activeView = useMarketStore((s) => s.activeView)
  const setActiveView = useMarketStore((s) => s.setActiveView)
  const initialSharedTokenRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get(STRATEGY_URL_PARAM)
      : null
  )

  useEffect(() => {
    const token = initialSharedTokenRef.current
    if (!token) return
    setActiveView('backtest')
    let cancelled = false
    void decodeSharedStrategy(token).then((payload) => {
      if (cancelled) return
      initialSharedTokenRef.current = null
      if (payload) {
        useBacktestStore.getState().setPendingSharedStrategy(payload, null)
      } else {
        useBacktestStore
          .getState()
          .setPendingSharedStrategy(null, 'The shared strategy link could not be decoded.')
      }
    })
    return () => {
      cancelled = true
    }
  }, [setActiveView])
  const setFocusPair = useMarketStore((s) => s.setFocusPair)
  const swapFocusPair = useMarketStore((s) => s.swapFocusPair)
  const dateRange = useResolvedDateRange()
  const datePreset = useMarketStore((s) => s.datePreset)
  const windowDays = useMarketStore((s) => s.window)
  const heatmapRegime = useMarketStore((s) => s.heatmapRegime)
  const stressBenchmark = useMarketStore((s) => s.stressBenchmark)
  const portfolioBenchmark = useMarketStore((s) => s.portfolioBenchmark)
  const { resolvedTheme, toggleTheme } = useResolvedTheme()
  const queryString = useUrlSync()
  const baseCurrency = useMarketStore((s) => s.baseCurrency)
  const riskFree = useMarketStore((s) => s.riskFree)
  const outsideStress = getStressBenchmarkToLoad(heatmapRegime, selectedTickers, stressBenchmark)
  const outsidePortfolio = getPortfolioBenchmarkToLoad(
    activeView,
    selectedTickers,
    portfolioBenchmark
  )
  const backtestBenchmark = useBacktestStore((s) => s.benchmark)
  const backtestNeeds = useBacktestStore((s) => s.needs)
  const backtestLoad = useMemo(
    () =>
      getBacktestLoadPlan(
        activeView,
        selectedTickers,
        dateRange,
        backtestNeeds,
        backtestBenchmark,
        riskFree
      ),
    [activeView, selectedTickers, dateRange, backtestNeeds, backtestBenchmark, riskFree]
  )
  // Benchmarks and backtest script series count too: a yen basket against SPY mixes currencies.
  const compared = useMemo(
    () => [
      ...new Set(
        [...selectedTickers, outsideStress, outsidePortfolio, ...backtestLoad.extras].filter(
          (t): t is string => Boolean(t)
        )
      ),
    ],
    [selectedTickers, outsideStress, outsidePortfolio, backtestLoad.extras]
  )
  const {
    data: currencies,
    isError: currenciesFailed,
    isFetching: currenciesFetching,
    refetch: refetchCurrencies,
  } = useAssetCurrencies(compared)
  const rates = getRatesToLoad(currencies, baseCurrency)
  const {
    statuses: loadStatuses,
    retryTicker,
    retryAllFailed,
    isAnyLoading: areAssetsLoading,
  } = useIngestion(selectedTickers, backtestLoad.range, [
    outsideStress,
    outsidePortfolio,
    getRiskFreeTickerToLoad(riskFree, selectedTickers),
    ...backtestLoad.extras,
    ...rates,
  ])
  // The views wait for exchange rates as they do for prices; the chips show the prices alone.
  const statuses = useMemo(
    () =>
      currenciesFailed ? loadStatuses : withRateStatuses(loadStatuses, currencies, baseCurrency),
    [loadStatuses, currencies, currenciesFailed, baseCurrency]
  )
  const isAnyLoading =
    areAssetsLoading ||
    selectedTickers.some((t) => statuses[t] !== undefined && !isJobTerminal(statuses[t].state))

  useMissingNames(selectedTickers)

  const appShellRef = useRef<HTMLDivElement>(null)
  const headerRef = useRef<HTMLElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const tabpanelRef = useRef<HTMLDivElement>(null)
  const prevViewRef = useRef(activeView)
  const [copyFeedback, setCopyFeedback] = useState<'idle' | 'copied' | 'error'>('idle')
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [mobileRangeOpen, setMobileRangeOpen] = useState(false)
  const rangeToggleRef = useRef<HTMLButtonElement>(null)
  const rangePanelRef = useRef<HTMLDivElement>(null)
  const rangePanelId = useId()
  const openImport = useCallback(() => setImportOpen(true), [])
  const closeImport = useCallback(() => setImportOpen(false), [])
  const rangeSummary = formatRangeToggleLabel(datePreset, dateRange, windowDays)

  // The panel comes before its toggle in the DOM, so Tab would not reach it from there.
  // The panel itself takes focus: a held Enter would press a control inside it.
  useEffect(() => {
    if (mobileRangeOpen) rangePanelRef.current?.focus()
  }, [mobileRangeOpen])

  const closeRangeOnEscape = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape' || !mobileRangeOpen) return
    event.preventDefault()
    setMobileRangeOpen(false)
    rangeToggleRef.current?.focus()
  }

  // After a selection-triggered view switch (e.g. clicking a heatmap cell, insight tile,
  // or scanner row), the originating control unmounts and focus drops to document.body.
  // Move focus cleanly onto the active tabpanel so keyboard users stay oriented.
  useEffect(() => {
    const prevView = prevViewRef.current
    prevViewRef.current = activeView
    if (prevView === activeView) return
    const activeEl = document.activeElement
    if (!activeEl || activeEl === document.body || !activeEl.isConnected) {
      window.scrollTo({ top: 0 })
      tabpanelRef.current?.focus({ preventScroll: true })
    }
  }, [activeView])

  // Keep sticky tab bar docked cleanly below the sticky header regardless of header wrap height.
  useEffect(() => {
    const headerEl = headerRef.current
    const shellEl = appShellRef.current
    if (!headerEl || !shellEl) return

    const syncHeaderHeight = () => {
      const height = Math.round(headerEl.getBoundingClientRect().height)
      shellEl.style.setProperty('--header-height', `${height}px`)
    }

    syncHeaderHeight()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(syncHeaderHeight)
    observer.observe(headerEl)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (copyFeedback === 'idle') return
    const timer = window.setTimeout(() => setCopyFeedback('idle'), 2000)
    return () => window.clearTimeout(timer)
  }, [copyFeedback])

  useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if (importOpen) return // the dialog handles its own keys
      const action = matchGlobalShortcut(event, shortcutsOpen, paletteOpen)
      if (!action) return

      if (action === 'toggle-palette') {
        event.preventDefault()
        setShortcutsOpen(false)
        setPaletteOpen((prev) => !prev)
        return
      }

      if (action === 'close-palette') {
        event.preventDefault()
        setPaletteOpen(false)
        return
      }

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
        return
      }

      if (action === 'view-overview') {
        event.preventDefault()
        setActiveView('overview')
        return
      }

      if (action === 'view-pair') {
        event.preventDefault()
        setActiveView('pair')
        return
      }

      if (action === 'view-scanner') {
        event.preventDefault()
        setActiveView('scanner')
        return
      }

      if (action === 'view-stats') {
        event.preventDefault()
        setActiveView('stats')
        return
      }

      if (action === 'view-portfolio') {
        event.preventDefault()
        setActiveView('portfolio')
        return
      }

      if (action === 'view-backtest') {
        event.preventDefault()
        setActiveView('backtest')
      }
    }

    document.addEventListener('keydown', onGlobalKeyDown)
    return () => document.removeEventListener('keydown', onGlobalKeyDown)
  }, [shortcutsOpen, paletteOpen, importOpen, toggleTheme, swapFocusPair, setActiveView])

  const handleCopyLink = useCallback(async () => {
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
  }, [queryString])

  const renderActiveView = () => {
    if (activeView === 'overview') {
      if (selectedTickers.length === 1) {
        return (
          <div className="workspace-stack">
            <PerformanceCard />
            <EmptyState onImportCsv={openImport} />
          </div>
        )
      }
      return (
        <div className="workspace-stack">
          <SectionNav
            sections={getOverviewSections()}
            className="section-nav--compact-only"
            label="Overview sections"
          />
          <SummaryCard />
          <div className="overview-grid">
            <div className="heatmap-column">
              <CorrelationHeatmap
                isAnyLoading={isAnyLoading}
                statuses={statuses}
                onRetryTicker={retryTicker}
              />
            </div>
            <div className="overview-side-column">
              <InsightsCard />
              <PerformanceCard />
            </div>
          </div>
        </div>
      )
    }

    if (activeView === 'pair') {
      if (selectedTickers.length < 2) {
        return (
          <div className="workspace-stack">
            <Card
              title="Pair Analysis"
              status="empty"
              emptyMessage={`You currently have ${selectedTickers.length} asset selected (${selectedTickers[0]}). Add at least one more asset to inspect pairwise series, rolling correlation, scatter, cross-correlation, and cointegration.`}
            />
            <EmptyState onImportCsv={openImport} />
          </div>
        )
      }

      if (!focusPair) {
        const firstA = selectedTickers[0]
        const firstB = selectedTickers[1]
        return (
          <div className="workspace-stack">
            <PairSelectorBar />
            <Card
              title="Select a Pair to Inspect"
              subtitle="Pair series, rolling correlation & beta, return scatter, cross-correlation, and cointegration"
              status="ready"
            >
              <div className="card-state">
                <p>
                  Choose Asset A and Asset B above, or select a pair from the Correlation Matrix in
                  Overview or the Lead/Lag Scanner.
                </p>
                <div className="pair-empty-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setFocusPair({ a: firstA, b: firstB })}
                  >
                    Inspect <span className="mono">{firstA} × {firstB}</span>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setActiveView('overview')}
                  >
                    Go to Overview
                  </button>
                </div>
              </div>
            </Card>
          </div>
        )
      }

      return (
        <div className="workspace-stack">
          <PairSelectorBar />
          <SectionNav sections={getPairSections()} label="Pair analysis sections" />

          <div className="workspace-pair-row">
            <PairChart />
            <RollingPairCard />
          </div>

          <div className="workspace-pair-row">
            <PairScatterCard />
            <CCFChart />
          </div>

          <CointegrationCard />
        </div>
      )
    }

    if (activeView === 'scanner') {
      return (
        <div className="workspace-stack">
          <LeadLagScannerCard />
        </div>
      )
    }

    if (activeView === 'portfolio') {
      return (
        <div className="workspace-stack">
          <PortfolioView
            currencies={currencies}
            statuses={statuses}
            isAnyLoading={isAnyLoading}
            onRetryTicker={retryTicker}
          />
        </div>
      )
    }

    if (activeView === 'backtest') {
      return (
        <Suspense
          fallback={
            <div className="workspace-stack">
              <Card
                title="Backtest"
                status="loading"
                loadingMessage="Loading backtest workspace…"
              />
            </div>
          }
        >
          <BacktestView statuses={statuses} neededTickers={backtestLoad.neededTickers} />
        </Suspense>
      )
    }

    return (
      <div className="workspace-stack">
        <AssetStatsTable />
      </div>
    )
  }

  return (
    <div ref={appShellRef} className="app-shell">
      <header ref={headerRef} className="app-header">
        <div className="header-row">
          <h1 className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span>MarketLens</span>
          </h1>

          <div className="header-controls">
            <AssetSearch inputRef={searchInputRef} />
            <div
              ref={rangePanelRef}
              id={rangePanelId}
              role="group"
              aria-label="Range and window"
              tabIndex={-1}
              className={mobileRangeOpen ? 'header-range-panel is-open' : 'header-range-panel'}
              onKeyDown={closeRangeOnEscape}
            >
              <DateRangePicker />
              <WindowSelector />
            </div>
          </div>

          <div className="header-actions">
            <button
              ref={rangeToggleRef}
              type="button"
              className={mobileRangeOpen ? 'btn btn-active header-range-toggle' : 'btn header-range-toggle'}
              aria-expanded={mobileRangeOpen}
              aria-controls={rangePanelId}
              aria-label={`Range: ${rangeSummary} — date range and window controls`}
              onClick={() => setMobileRangeOpen((prev) => !prev)}
              onKeyDown={closeRangeOnEscape}
            >
              <span>Range:</span>
              <span className="mono">{rangeSummary}</span>
              <span aria-hidden="true">{mobileRangeOpen ? '▴' : '▾'}</span>
            </button>
            <PresetsMenu />
            <HeaderMoreMenu
              resolvedTheme={resolvedTheme}
              copyFeedback={copyFeedback}
              shortcutsOpen={shortcutsOpen}
              onToggleTheme={toggleTheme}
              onCopyLink={() => void handleCopyLink()}
              onOpenShortcuts={() => setShortcutsOpen(true)}
              onImportCsv={openImport}
            />
          </div>
        </div>
      </header>

      <TickerChips
        statuses={loadStatuses}
        onRetryTicker={retryTicker}
        onRetryAllFailed={retryAllFailed}
        onImportCsv={openImport}
      />

      {selectedTickers.length > 0 ? (
        <ViewTabs
          activeView={activeView}
          onSelectView={setActiveView}
          onOpenPalette={() => setPaletteOpen(true)}
          paletteOpen={paletteOpen}
        />
      ) : null}

      <main className="app-main">
        {selectedTickers.length === 0 ? (
          <EmptyState onImportCsv={openImport} />
        ) : (
          <div
            ref={tabpanelRef}
            id={`view-panel-${activeView}`}
            role="tabpanel"
            aria-labelledby={`view-tab-${activeView}`}
            tabIndex={0}
            className="view-tabpanel"
          >
            <CurrencyNotice
              currencies={currencies}
              statuses={loadStatuses}
              failed={currenciesFailed}
              refreshing={currenciesFetching}
              onRetry={() => void refetchCurrencies()}
              onRetryTicker={retryTicker}
            />
            {activeView === 'stats' || activeView === 'portfolio' || activeView === 'backtest' ? (
              <RiskFreeControl
                currencies={currencies}
                statuses={loadStatuses}
                refreshing={currenciesFetching}
                onRetryTicker={retryTicker}
              />
            ) : null}
            <IngestionStatusContext.Provider value={statuses}>
              {renderActiveView()}
            </IngestionStatusContext.Provider>
          </div>
        )}
      </main>

      <span className="sr-only" aria-live="polite">
        {copyFeedback === 'copied'
          ? 'Shareable link copied to clipboard.'
          : copyFeedback === 'error'
            ? 'Failed to copy shareable link.'
            : ''}
      </span>

      <CommandPalette
        open={paletteOpen}
        resolvedTheme={resolvedTheme}
        onClose={() => setPaletteOpen(false)}
        onToggleTheme={toggleTheme}
        onCopyLink={() => void handleCopyLink()}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onImportCsv={openImport}
      />

      <ImportCsvDialog open={importOpen} onClose={closeImport} />

      <ShortcutsHelpModal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />
    </div>
  )
}
