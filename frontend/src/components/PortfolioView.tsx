import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  fetchWeightPreset,
  usePortfolio,
  useWeightPreset,
  type AssetCurrenciesResponse,
  type PortfolioResponse,
  type WeightPresetMethod,
} from '../api/marketApi.ts'
import { printPage } from '../hooks/useIsPrinting.ts'
import { useChartTokens } from '../hooks/useTheme.ts'
import { useBacktestStore } from '../store/useBacktestStore.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import {
  buildPortfolioWeightStrategy,
  formatPortfolioBacktestNote,
  PORTFOLIO_WEIGHTS_UNDO_LABEL,
  weightsToPercentages,
} from '../utils/backtest/portfolioWeights.ts'
import {
  formatPercent,
  formatSignedPercent,
  formatSignedRatio,
  getSignedTone,
} from '../utils/assetStats.ts'
import { formatFixed } from '../utils/numbers.ts'
import {
  buildPortfolioPrintSummary,
  formatPrintLoadWarning,
  buildRiskContributionRows,
  buildWeightDrafts,
  COMMON_PORTFOLIO_BENCHMARKS,
  computeNormalizedShares,
  computePortfolioDrawdownYRange,
  computeRiskBarXRange,
  formatBenchmarkPeriod,
  formatBenchmarkReason,
  formatPortfolioDate,
  formatPortfolioExclusionReason,
  formatPortfolioReason,
  formatPresetBasis,
  formatPresetReason,
  formatWeightFooterStatus,
  formatWeightForInput,
  getPortfolioBenchmarkToLoad,
  getPortfolioHoverFormat,
  getPortfolioPending,
  getPortfolioPeriodLabels,
  getPresetSampleFootnote,
  getPresetSampleStatus,
  getPresetSampleTag,
  getWeightInputHint,
  hasPositiveWeight,
  isExclusionPending,
  isPresetDataStale,
  materializeWeightsOnEdit,
  parseWeightInput,
  PortfolioChartMode,
  presetToWeights,
  previewPortfolioWeights,
  resolvePortfolioWeights,
  revertPendingWeight,
  shouldHidePortfolioWeekends,
  toPortfolioDrawdownPercent,
  WEIGHT_PRESETS,
} from '../utils/portfolio.ts'
import {
  isJobTerminal,
  tickersAwaitingData,
  type TickerIngestionStatus,
} from '../utils/ingestion.ts'
import { getStressBenchmarkOptions, getStressBenchmarkProblem } from '../utils/stress.ts'
import { formatPrintCurrency } from '../utils/currency.ts'
import { EARLIEST_DATE, formatRequestedRange, todayIso } from '../utils/dates.ts'
import { formatSharpeLabel } from '../utils/riskFree.ts'
import { getPortfolioSections } from '../utils/sections.ts'
import { buildPortfolioChartAlt, buildRiskContributionAlt } from '../utils/chartAlt.ts'
import CalendarReturnsCard from './CalendarReturnsCard.tsx'
import Card from './Card.tsx'
import ChartDataTable from './ChartDataTable.tsx'
import HoldoutCheck from './HoldoutCheck.tsx'
import MethodDisclosure from './MethodDisclosure.tsx'
import Plot from './Plot.tsx'
import SectionNav from './SectionNav.tsx'

const WEIGHT_DEBOUNCE_MS = 350

function weightsMapsEqual(
  a: Readonly<Record<string, number>> | null,
  b: Readonly<Record<string, number>>
): boolean {
  if (!a) return false
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (const key of keysA) {
    if (a[key] !== b[key]) return false
  }
  return true
}

function toneClass(value: number | null | undefined): string {
  const tone = getSignedTone(value)
  if (tone === 'positive') return 'tone-positive'
  if (tone === 'negative') return 'tone-negative'
  return 'tone-neutral'
}

export interface PortfolioViewProps {
  currencies: AssetCurrenciesResponse | undefined
  statuses: Record<string, TickerIngestionStatus>
  isAnyLoading: boolean
  onRetryTicker: (ticker: string) => void
}

export default function PortfolioView({
  currencies,
  statuses,
  isAnyLoading,
  onRetryTicker,
}: PortfolioViewProps) {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const tickerNames = useMarketStore((s) => s.tickerNames)
  const portfolioWeights = useMarketStore((s) => s.portfolioWeights)
  const setPortfolioWeights = useMarketStore((s) => s.setPortfolioWeights)
  const resetPortfolioWeights = useMarketStore((s) => s.resetPortfolioWeights)
  const benchmark = useMarketStore((s) => s.portfolioBenchmark)
  const setBenchmark = useMarketStore((s) => s.setPortfolioBenchmark)
  const appliedPreset = useMarketStore((s) => s.appliedWeightPreset)
  const setAppliedPreset = useMarketStore((s) => s.setAppliedWeightPreset)
  const setActiveView = useMarketStore((s) => s.setActiveView)
  const baseCurrency = useMarketStore((s) => s.baseCurrency)
  const riskFree = useMarketStore((s) => s.riskFree)
  const dateRange = useResolvedDateRange()
  const tokens = useChartTokens()
  const queryClient = useQueryClient()

  const baseId = useId()
  const [chartMode, setChartMode] = useState<PortfolioChartMode>('index')
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    buildWeightDrafts(selectedTickers, portfolioWeights)
  )
  const [invalidTickers, setInvalidTickers] = useState<Record<string, boolean>>({})

  const [presetLoading, setPresetLoading] = useState<WeightPresetMethod | null>(null)
  const [presetProblem, setPresetProblem] = useState<string | null>(null)
  const presetRequestRef = useRef<AbortController | null>(null)

  const debounceTimerRef = useRef<number | null>(null)
  const pendingWeightsRef = useRef<Record<string, number> | null>(null)
  const lastCommittedRef = useRef<Record<string, number> | null>(null)

  const clearPendingDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current)
      debounceTimerRef.current = null
    }
  }, [])

  /** Newer weights, another basket or another range must not be overwritten by a late answer. */
  const cancelPreset = useCallback(() => {
    presetRequestRef.current?.abort()
    presetRequestRef.current = null
    setPresetLoading(null)
    setPresetProblem(null)
  }, [])

  // Sync local input drafts when basket changes or store weights change externally
  // (e.g. URL restore, preset load, Equal weight reset), without clobbering active typing.
  const tickersKey = selectedTickers.join('\u0000')
  const prevTickersKeyRef = useRef(tickersKey)
  useEffect(() => {
    const tickersChanged = prevTickersKeyRef.current !== tickersKey
    prevTickersKeyRef.current = tickersKey
    if (!tickersChanged && weightsMapsEqual(lastCommittedRef.current, portfolioWeights)) {
      lastCommittedRef.current = null
      return
    }
    clearPendingDebounce()
    cancelPreset()
    pendingWeightsRef.current = null
    lastCommittedRef.current = null
    setInvalidTickers({})
    setDrafts(buildWeightDrafts(selectedTickers, portfolioWeights))
  }, [tickersKey, portfolioWeights, selectedTickers, clearPendingDebounce, cancelPreset])

  useEffect(() => cancelPreset, [dateRange.start, dateRange.end, baseCurrency, cancelPreset])

  useEffect(() => () => clearPendingDebounce(), [clearPendingDebounce])

  const commitPendingWeights = useCallback(() => {
    clearPendingDebounce()
    const pending = pendingWeightsRef.current
    if (!pending) return
    pendingWeightsRef.current = null
    lastCommittedRef.current = pending
    setPortfolioWeights(pending)
  }, [clearPendingDebounce, setPortfolioWeights])

  const handleWeightChange = (ticker: string, raw: string) => {
    cancelPreset()
    setDrafts((prev) => ({ ...prev, [ticker]: raw }))
    const parsed = parseWeightInput(raw)
    if (parsed === null) {
      setInvalidTickers((prev) => ({ ...prev, [ticker]: true }))
      pendingWeightsRef.current = revertPendingWeight(
        selectedTickers,
        portfolioWeights,
        pendingWeightsRef.current,
        ticker
      )
      return
    }

    setInvalidTickers((prev) => {
      if (!prev[ticker]) return prev
      const { [ticker]: _cleared, ...rest } = prev
      return rest
    })

    const baseWeights = pendingWeightsRef.current ?? portfolioWeights
    const nextWeights = materializeWeightsOnEdit(selectedTickers, baseWeights, ticker, parsed)
    pendingWeightsRef.current = nextWeights

    clearPendingDebounce()
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null
      const latest = pendingWeightsRef.current
      if (!latest) return
      pendingWeightsRef.current = null
      lastCommittedRef.current = latest
      setPortfolioWeights(latest)
    }, WEIGHT_DEBOUNCE_MS)
  }

  const handleWeightBlur = (ticker: string) => {
    if (!invalidTickers[ticker]) {
      const currentRaw = drafts[ticker] ?? ''
      const parsed = parseWeightInput(currentRaw)
      if (parsed !== null) {
        setDrafts((prev) => ({ ...prev, [ticker]: formatWeightForInput(parsed) }))
      }
    }
    commitPendingWeights()
  }

  const discardEdits = () => {
    clearPendingDebounce()
    pendingWeightsRef.current = null
    lastCommittedRef.current = null
    setInvalidTickers({})
  }

  const handleEqualWeight = () => {
    cancelPreset()
    discardEdits()
    resetPortfolioWeights()
    setDrafts(buildWeightDrafts(selectedTickers, {}))
  }

  const handlePreset = async (method: WeightPresetMethod) => {
    cancelPreset()
    const request = new AbortController()
    presetRequestRef.current = request
    setPresetLoading(method)
    try {
      const { start, end } = dateRange
      const response = await fetchWeightPreset(
        selectedTickers,
        method,
        start,
        end,
        baseCurrency,
        riskFree,
        request.signal
      )
      if (request.signal.aborted) return
      if (response.reason) {
        setPresetProblem(formatPresetReason(response))
        return
      }
      const weights = presetToWeights(selectedTickers, response)
      discardEdits()
      setPortfolioWeights(weights)
      setDrafts(buildWeightDrafts(selectedTickers, weights))
      setAppliedPreset({ response, weights, tickersKey, rangeKey: `${start} ${end}`, riskFree })
      const nextWeights = resolvePortfolioWeights(selectedTickers, weights)
      const nextCached = queryClient.getQueryData<PortfolioResponse>([
        'portfolio',
        selectedTickers,
        nextWeights,
        start,
        end,
        benchmark,
        baseCurrency,
        riskFree,
      ])
      if (
        (data && data.data_version !== response.data_version) ||
        (nextCached && nextCached.data_version !== response.data_version)
      ) {
        void queryClient.invalidateQueries({ queryKey: ['portfolio'] })
      }
    } catch (err) {
      if (request.signal.aborted) return
      setPresetProblem(err instanceof Error ? err.message : 'Failed to compute the weights.')
    } finally {
      if (presetRequestRef.current === request) {
        presetRequestRef.current = null
        setPresetLoading(null)
      }
    }
  }

  // Any later change of the weights or the basket makes it the user's own mix.
  const activePreset =
    appliedPreset &&
    appliedPreset.tickersKey === tickersKey &&
    weightsMapsEqual(appliedPreset.weights, portfolioWeights)
      ? appliedPreset.response
      : null

  // Committed weights drive the API query (debounced via store commit).
  const committedWeights = useMemo(
    () => resolvePortfolioWeights(selectedTickers, portfolioWeights),
    [selectedTickers, portfolioWeights]
  )
  const hasValidPositiveWeights = useMemo(
    () => hasPositiveWeight(committedWeights),
    [committedWeights]
  )

  // Live preview weights reflect immediate keystrokes for share % display.
  const previewWeights = useMemo(
    () => previewPortfolioWeights(selectedTickers, drafts, committedWeights),
    [selectedTickers, drafts, committedWeights]
  )

  const previewTotal = useMemo(
    () => previewWeights.reduce((acc, w) => acc + w, 0),
    [previewWeights]
  )
  const hasAnyInvalidDraft = Object.keys(invalidTickers).length > 0
  const invalidHint = Object.keys(invalidTickers)
    .map((ticker) => getWeightInputHint(drafts[ticker] ?? ''))
    .find((hint) => hint !== null)

  const { data, isLoading, isFetching, isPlaceholderData, isError, error, refetch } = usePortfolio(
    selectedTickers,
    committedWeights,
    dateRange.start,
    dateRange.end,
    benchmark
  )

  const awaitingTickers = tickersAwaitingData(selectedTickers, statuses, isAnyLoading || isFetching)

  // Kept while new weights load, so the rows and shares do not flicker.
  const excludedList = useMemo(
    () => (data?.excluded ?? []).filter((item) => selectedTickers.includes(item.ticker)),
    [data, selectedTickers]
  )
  const excludedMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const item of excludedList) {
      map.set(item.ticker, formatPortfolioExclusionReason(item.reason))
    }
    return map
  }, [excludedList])

  const previewShares = useMemo(
    () => computeNormalizedShares(selectedTickers, previewWeights, new Set(excludedMap.keys())),
    [selectedTickers, previewWeights, excludedMap]
  )

  const hasUncommittedInput = useMemo(
    () => previewWeights.some((w, i) => w !== committedWeights[i]),
    [previewWeights, committedWeights]
  )

  const backtestPercentages = useMemo(() => {
    if (hasAnyInvalidDraft) return null
    const canUseAnswerWeights = Boolean(
      data &&
        !data.reason &&
        !isPlaceholderData &&
        !hasUncommittedInput &&
        Object.keys(data.weights).length > 0
    )
    if (canUseAnswerWeights && data) {
      return weightsToPercentages(selectedTickers, data.weights)
    }
    // As on the page, assets the portfolio cannot hold get nothing
    return weightsToPercentages(
      selectedTickers,
      committedWeights.map((weight, i) => (excludedMap.has(selectedTickers[i]) ? 0 : weight))
    )
  }, [
    hasAnyInvalidDraft,
    data,
    isPlaceholderData,
    hasUncommittedInput,
    selectedTickers,
    committedWeights,
    excludedMap,
  ])

  const backtestDisabledReason = hasAnyInvalidDraft
    ? (invalidHint ?? 'Fix invalid weights before testing in Backtest.')
    : isPlaceholderData && !hasUncommittedInput
      ? 'Available once the portfolio has been updated.'
      : previewTotal <= 0 || !hasValidPositiveWeights
        ? 'Enter at least one positive weight to test in Backtest.'
        : !backtestPercentages
          ? 'None of the assets with a weight can be held in this range.'
          : null

  const handleTestInBacktest = () => {
    if (backtestDisabledReason || !backtestPercentages) return
    const nextStrategy = buildPortfolioWeightStrategy(backtestPercentages)
    const { settings, benchmark: btBenchmark, loadDraft } = useBacktestStore.getState()
    // Not marked as unsaved, like a template: the weights are still here, and a second click must not
    // push the user's own unsaved work out of the undo.
    loadDraft(nextStrategy, settings, btBenchmark, PORTFOLIO_WEIGHTS_UNDO_LABEL)
    setActiveView('backtest')
  }

  const periodLabels = getPortfolioPeriodLabels(data?.frequency)
  const hasSeries = Boolean(data && !data.reason && data.dates.length >= 2)
  const currentRangeKey = `${dateRange.start} ${dateRange.end}`
  const presetSampleStatus =
    activePreset && appliedPreset
      ? getPresetSampleStatus(
          activePreset,
          appliedPreset.rangeKey,
          currentRangeKey,
          isPlaceholderData ? null : data
        )
      : null
  const isPresetStale =
    !isPlaceholderData &&
    Boolean(
      appliedPreset &&
        isPresetDataStale(activePreset, data, appliedPreset.rangeKey, currentRangeKey)
    )
  // The risk-free rate changes no weights, only the Sharpe ratios of the holdout check, so that
  // is asked for again. An answer for changed prices would be about other weights.
  const isHoldoutOutdated = Boolean(
    activePreset &&
      appliedPreset &&
      presetSampleStatus !== 'other_range' &&
      (appliedPreset.riskFree !== riskFree || activePreset.holdout?.risk_free?.rate === null)
  )
  const { data: currentPreset } = useWeightPreset(
    selectedTickers,
    isHoldoutOutdated && activePreset ? activePreset.method : null,
    dateRange.start,
    dateRange.end
  )
  const holdoutPreset =
    isHoldoutOutdated && currentPreset?.data_version === activePreset?.data_version
      ? (currentPreset ?? activePreset)
      : activePreset
  const actualStart = hasSeries && data ? formatPortfolioDate(data.dates[0], data.frequency) : null
  const actualEnd =
    hasSeries && data
      ? formatPortfolioDate(data.dates[data.dates.length - 1], data.frequency)
      : null
  // Taken from the answer, which may still be about the previous benchmark.
  const comparison = hasSeries ? (data?.benchmark ?? null) : null
  const hasComparison = Boolean(comparison && !comparison.reason)
  const benchmarkOptions = useMemo(() => {
    const notInvestable = new Set(
      excludedList.filter((item) => item.reason === 'not_investable').map((item) => item.ticker)
    )
    return getStressBenchmarkOptions(
      selectedTickers.filter((ticker) => ticker === benchmark || !notInvestable.has(ticker)),
      benchmark,
      COMMON_PORTFOLIO_BENCHMARKS
    )
  }, [selectedTickers, excludedList, benchmark])
  // A benchmark outside the basket has no chip, so its loading state is shown here.
  const outsideBenchmark = getPortfolioBenchmarkToLoad('portfolio', selectedTickers, benchmark)
  const outsideStatus = outsideBenchmark ? statuses[outsideBenchmark] : undefined
  const isBenchmarkLoading = Boolean(outsideStatus && !isJobTerminal(outsideStatus.state))
  const benchmarkProblem = outsideBenchmark
    ? getStressBenchmarkProblem(outsideBenchmark, outsideStatus)
    : null
  const isBenchmarkAwaited =
    isBenchmarkLoading ||
    isPlaceholderData ||
    tickersAwaitingData([benchmark], statuses, isAnyLoading || isFetching).length > 0
  const comparisonStale = (comparison?.stale_in_last_period ?? []).filter(
    (item) => !data?.stale_in_last_period.some((known) => known.ticker === item.ticker)
  )
  const staleAssets = data?.stale_in_last_period ?? []

  const { valuePlotData, valuePlotLayout } = useMemo(() => {
    if (!data || !hasSeries) {
      return { valuePlotData: [], valuePlotLayout: {} }
    }

    const isDrawdown = chartMode === 'drawdown'
    const overlay = data.benchmark && !data.benchmark.reason ? data.benchmark : null
    const yValues = isDrawdown ? toPortfolioDrawdownPercent(data.drawdown) : data.index
    const hideWeekends = shouldHidePortfolioWeekends(data.dates)

    const trace = {
      x: data.dates,
      y: yValues,
      name: isDrawdown ? 'Portfolio drawdown' : 'Portfolio (base 100)',
      type: 'scatter',
      mode: 'lines',
      line: {
        color: tokens.series[0],
        width: 2,
      },
      connectgaps: false,
      hovertemplate: isDrawdown
        ? `%{x}<br>${overlay ? 'Portfolio' : 'Drawdown'}: %{y:.2f}%<extra></extra>`
        : `%{x}<br>${overlay ? 'Portfolio' : 'Value'}: %{y:.2f}<extra></extra>`,
    }
    const benchmarkTrace = overlay && {
      x: overlay.dates,
      y: isDrawdown ? toPortfolioDrawdownPercent(overlay.drawdown) : overlay.index,
      name: overlay.ticker,
      type: 'scatter',
      mode: 'lines',
      line: { color: tokens.series[1], width: 2 },
      connectgaps: false,
      hovertemplate: `${overlay.ticker}: %{y:.2f}${isDrawdown ? '%' : ''}<extra></extra>`,
    }

    const xaxis: Record<string, unknown> = {
      type: 'date',
      showgrid: true,
      zeroline: false,
    }
    const hoverFormat = getPortfolioHoverFormat(data.frequency)
    if (hoverFormat) xaxis.hoverformat = hoverFormat
    if (hideWeekends) {
      xaxis.rangebreaks = [{ bounds: ['sat', 'mon'] }]
    }

    const yaxis: Record<string, unknown> = isDrawdown
      ? {
          range: computePortfolioDrawdownYRange(data.drawdown, overlay?.drawdown ?? []),
          ticksuffix: '%',
          title: {
            text: 'Drawdown (%)',
            font: { size: 11, color: tokens.textMuted },
          },
          showgrid: true,
          zeroline: true,
          zerolinewidth: 1,
        }
      : {
          title: {
            text: 'Base 100',
            font: { size: 11, color: tokens.textMuted },
          },
          showgrid: true,
          zeroline: false,
        }

    const shapes: Record<string, unknown>[] = isDrawdown
      ? []
      : [
          {
            type: 'line',
            xref: 'paper',
            x0: 0,
            x1: 1,
            y0: 100,
            y1: 100,
            line: { color: tokens.axis, width: 1, dash: 'dot' },
          },
        ]

    return {
      valuePlotData: benchmarkTrace ? [trace, benchmarkTrace] : [trace],
      valuePlotLayout: {
        margin: { l: 56, r: 16, t: benchmarkTrace ? 32 : 12, b: 36 },
        xaxis,
        yaxis,
        shapes,
        showlegend: Boolean(benchmarkTrace),
        legend: {
          orientation: 'h',
          x: 0,
          y: 1.02,
          yanchor: 'bottom',
          font: { family: tokens.fontSans, size: 11, color: tokens.textPrimary },
        },
        hovermode: 'x unified',
      },
    }
  }, [data, hasSeries, chartMode, tokens])

  const riskRows = useMemo(
    () => buildRiskContributionRows(data, selectedTickers),
    [data, selectedTickers]
  )
  const hasRiskData = useMemo(
    () => riskRows.some((row) => row.riskPct !== null),
    [riskRows]
  )
  const hasNegativeRisk = useMemo(
    () => riskRows.some((row) => row.riskPct !== null && row.riskPct < 0),
    [riskRows]
  )

  const { riskPlotData, riskPlotLayout, riskChartHeight } = useMemo(() => {
    if (!hasSeries || !hasRiskData || riskRows.length === 0) {
      return { riskPlotData: [], riskPlotLayout: {}, riskChartHeight: 240 }
    }

    // Reverse order so the first selected ticker appears at the top of the horizontal bar chart.
    const displayRows = [...riskRows].reverse()
    const yTickers = displayRows.map((row) => row.ticker)
    const xRange = computeRiskBarXRange(displayRows)
    const height = Math.max(220, displayRows.length * 42 + 68)

    const weightTrace = {
      type: 'bar',
      orientation: 'h',
      name: 'Weight (%)',
      y: yTickers,
      x: displayRows.map((row) => row.weightPct),
      marker: { color: tokens.series[0] },
      hovertemplate: '%{y}<br>Weight: %{x:.1f}%<extra></extra>',
    }

    const riskTrace = {
      type: 'bar',
      orientation: 'h',
      name: 'Risk share (%)',
      y: yTickers,
      x: displayRows.map((row) => row.riskPct),
      marker: { color: tokens.series[1] },
      hovertemplate: '%{y}<br>Risk share: %{x:.1f}%<extra></extra>',
    }

    return {
      riskPlotData: [weightTrace, riskTrace],
      riskChartHeight: height,
      riskPlotLayout: {
        barmode: 'group',
        bargap: 0.25,
        bargroupgap: 0.1,
        margin: { l: 88, r: 20, t: 36, b: 36 },
        xaxis: {
          range: xRange,
          ticksuffix: '%',
          title: {
            text: 'Share (%)',
            font: { size: 11, color: tokens.textMuted },
          },
          showgrid: true,
          zeroline: true,
          zerolinecolor: tokens.axis,
          zerolinewidth: 1.5,
        },
        yaxis: {
          showgrid: false,
          zeroline: false,
          tickfont: { family: tokens.fontMono, size: 11, color: tokens.textPrimary },
        },
        showlegend: true,
        legend: {
          orientation: 'h',
          x: 0,
          y: 1.04,
          yanchor: 'bottom',
          font: { family: tokens.fontSans, size: 11, color: tokens.textPrimary },
        },
        hovermode: 'y unified',
      },
    }
  }, [hasSeries, hasRiskData, riskRows, tokens])

  const valueChartAlt = useMemo(
    () => (data && hasSeries ? buildPortfolioChartAlt(data, chartMode) : null),
    [data, hasSeries, chartMode]
  )

  const riskChartAlt = useMemo(
    () => (hasSeries && hasRiskData && riskRows.length > 0 ? buildRiskContributionAlt(riskRows) : null),
    [hasSeries, hasRiskData, riskRows]
  )

  let valueCardStatus: 'ready' | 'loading' | 'empty' | 'error' = 'ready'
  let loadingMessage = 'Computing portfolio history…'
  let valueEmptyMessage = 'Add assets and assign positive weights to view portfolio history.'
  if (selectedTickers.length === 0) {
    valueCardStatus = 'empty'
  } else if (!hasValidPositiveWeights) {
    valueCardStatus = 'empty'
    valueEmptyMessage =
      'All weights are zero. Enter at least one positive weight or click Equal weight.'
  } else if (isLoading) {
    valueCardStatus = 'loading'
  } else if (isError) {
    valueCardStatus = 'error'
  } else if (data?.reason) {
    const heldWeights = Object.fromEntries(
      selectedTickers.map((ticker, idx) => [ticker, committedWeights[idx] ?? 0])
    )
    const pending = getPortfolioPending(data, heldWeights, awaitingTickers)
    if (pending.length > 0) {
      valueCardStatus = 'loading'
      loadingMessage = `Price history is still loading for ${pending.join(', ')}…`
    } else {
      valueCardStatus = 'empty'
      valueEmptyMessage = formatPortfolioReason(data.reason, data.excluded)
    }
  } else if (!hasSeries) {
    valueCardStatus = 'empty'
    valueEmptyMessage = 'Not enough overlapping price history in the selected date range.'
  }

  let riskCardStatus: 'ready' | 'loading' | 'empty' | 'error' = valueCardStatus
  let riskEmptyMessage = valueEmptyMessage
  if (valueCardStatus === 'ready' && !hasRiskData) {
    riskCardStatus = 'empty'
    riskEmptyMessage =
      'Variance risk contributions are unavailable because portfolio volatility is zero over this period.'
  }

  const valueSubtitle =
    hasSeries && actualStart && actualEnd && data
      ? `Actual period: ${actualStart} to ${actualEnd} (${data.dates.length} ${periodLabels.dates})`
      : `Requested: ${formatRequestedRange(dateRange.start, dateRange.end)}`

  const showHoldout = Boolean(
    activePreset && presetSampleStatus !== 'other_range' && activePreset.holdout
  )
  const portfolioSections = useMemo(() => getPortfolioSections(showHoldout), [showHoldout])

  const printSummary = useMemo(
    () =>
      buildPortfolioPrintSummary({
        requestedStart: dateRange.start,
        requestedEnd: dateRange.end,
        actualStart,
        actualEnd,
        observations: data?.dates.length ?? 0,
        frequency: data?.frequency,
        benchmarkTicker: comparison && hasComparison ? comparison.ticker : null,
        benchmarkPeriod:
          comparison && hasComparison && data
            ? formatBenchmarkPeriod(comparison, data.frequency)
            : null,
        presetMethod: activePreset?.method ?? null,
        presetStatus: presetSampleStatus,
      }),
    [
      dateRange.start,
      dateRange.end,
      actualStart,
      actualEnd,
      data,
      comparison,
      hasComparison,
      activePreset,
      presetSampleStatus,
    ]
  )

  const loadWarning = formatPrintLoadWarning(selectedTickers, statuses)

  const hasTopNotices = Boolean(
    excludedList.length > 0 ||
      (hasSeries && !isPlaceholderData && data?.frequency_limited_by) ||
      (hasSeries && !isPlaceholderData && data?.limited_by && actualStart) ||
      (hasSeries && !isPlaceholderData && data?.end_limited_by && actualEnd) ||
      (hasSeries && !isPlaceholderData && staleAssets.length > 0)
  )

  return (
    <div className="portfolio-view">
      <header className="portfolio-print-header print-only">
        <div className="portfolio-print-title-row">
          <h1 className="portfolio-print-title">MarketLens — Portfolio Report</h1>
          <span className="portfolio-print-date mono">
            Printed {todayIso()}
          </span>
        </div>
        <dl className="portfolio-print-meta">
          <div>
            <dt>Requested range</dt>
            <dd className="mono">{printSummary.requestedRange}</dd>
          </div>
          {printSummary.actualPeriod && (
            <div>
              <dt>Actual period</dt>
              <dd className="mono">{printSummary.actualPeriod}</dd>
            </div>
          )}
          <div>
            <dt>Rebalancing</dt>
            <dd>{printSummary.rebalanceLabel}</dd>
          </div>
          <div>
            <dt>Currency</dt>
            <dd>
              {formatPrintCurrency(currencies, baseCurrency, [...selectedTickers, benchmark])}
            </dd>
          </div>
          {printSummary.benchmarkLabel && (
            <div>
              <dt>Benchmark</dt>
              <dd className="mono">{printSummary.benchmarkLabel}</dd>
            </div>
          )}
          {printSummary.presetLabel && (
            <div>
              <dt>Weight preset</dt>
              <dd>{printSummary.presetLabel}</dd>
            </div>
          )}
        </dl>
        <p className="portfolio-print-disclaimer">
          Analytical summary only. All active data-coverage notices, in-sample warnings, and
          methodology caveats are included below.
        </p>
        {loadWarning && <p className="portfolio-print-disclaimer">{loadWarning}</p>}
        {isPlaceholderData && (
          <p className="portfolio-print-disclaimer">
            Printed while new results were loading: the figures below are for the previous settings,
            and some notices are missing.
          </p>
        )}
      </header>

      {selectedTickers.length > 0 && (
        <div className="portfolio-toolbar">
          <SectionNav sections={portfolioSections} label="Portfolio sections" />
          <button
            type="button"
            className="btn btn-sm portfolio-print-btn"
            disabled={!hasSeries || isPlaceholderData}
            title={
              hasSeries && !isPlaceholderData
                ? 'Print portfolio report (keeps all notices and caveats)'
                : 'Available once portfolio history has loaded'
            }
            onClick={printPage}
          >
            Print report
          </button>
        </div>
      )}

      <div className="portfolio-grid">
        <div className="portfolio-weights-column">
          <Card
            id="portfolio-weights"
            title="Portfolio Weights"
            subtitle={`${periodLabels.adverb} rebalanced · renormalised across usable assets`}
            status={selectedTickers.length === 0 ? 'empty' : 'ready'}
            emptyMessage="Add assets above to configure portfolio weights."
          >
            <div className="weight-presets" role="group" aria-label="Weight presets">
              <button
                type="button"
                className="btn btn-sm"
                aria-pressed={!activePreset && Object.keys(portfolioWeights).length === 0}
                onClick={handleEqualWeight}
              >
                Equal weight
              </button>
              {WEIGHT_PRESETS.map(({ method, label, hint }) => {
                const isActive = activePreset?.method === method
                return (
                  <button
                    key={method}
                    type="button"
                    className={isActive ? 'btn btn-sm btn-active' : 'btn btn-sm'}
                    aria-pressed={isActive}
                    title={isAnyLoading ? 'Available once all price history has loaded' : hint}
                    disabled={isAnyLoading || presetLoading !== null}
                    aria-busy={presetLoading === method || undefined}
                    onClick={() => void handlePreset(method)}
                  >
                    {presetLoading === method ? 'Calculating…' : label}
                  </button>
                )
              })}
            </div>

            {presetProblem && (
              <div className="notice-banner notice-banner--error" role="alert">
                <span className="notice-banner-tag notice-banner-tag--critical">Preset</span>
                <span className="notice-banner-text">{presetProblem}</span>
              </div>
            )}

            {activePreset && presetSampleStatus && (
              <div className="notice-banner" role="status">
                <span className="notice-banner-tag">
                  {getPresetSampleTag(presetSampleStatus)}
                </span>
                <span className="notice-banner-text">
                  {formatPresetBasis(
                    activePreset,
                    excludedList.filter((item) => !isExclusionPending(item, awaitingTickers))
                  )}
                </span>
              </div>
            )}

            {activePreset && isPresetStale && (
              <div className="notice-banner" role="status">
                <span className="notice-banner-tag">Stale weights</span>
                <span className="notice-banner-text">
                  Data or currency changed since these weights were fitted - reapply.
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={isAnyLoading || presetLoading !== null}
                  onClick={() => void handlePreset(activePreset.method)}
                >
                  Reapply
                </button>
              </div>
            )}

            <div className="weight-table-head" aria-hidden="true">
              <span>Asset</span>
              <span className="weight-col-num">Weight</span>
              <span className="weight-col-num">Share</span>
            </div>

            <div className="weight-list">
              {selectedTickers.map((ticker) => {
                const inputId = `${baseId}-w-${ticker}`
                const excludedReason = excludedMap.get(ticker)
                const isExcluded = Boolean(excludedReason)
                const isLoadingData = excludedList.some(
                  (item) => item.ticker === ticker && isExclusionPending(item, awaitingTickers)
                )
                const isInvalid = Boolean(invalidTickers[ticker])
                const effectiveShare = isExcluded
                  ? null
                  : previewShares[ticker] ?? data?.weights?.[ticker] ?? 0
                const name = tickerNames[ticker]

                return (
                  <div
                    key={ticker}
                    className={isExcluded ? 'weight-row is-excluded' : 'weight-row'}
                  >
                    <div className="weight-asset-meta">
                      <label htmlFor={inputId} className="weight-ticker mono">
                        {ticker}
                      </label>
                      {isExcluded ? (
                        <span
                          className="weight-excluded-pill"
                          title={isLoadingData ? 'Price history is still loading' : excludedReason}
                        >
                          {isLoadingData ? 'Loading' : 'Excluded'}
                        </span>
                      ) : name ? (
                        <span className="weight-asset-name" title={name}>
                          {name}
                        </span>
                      ) : null}
                    </div>

                    <input
                      id={inputId}
                      type="text"
                      inputMode="decimal"
                      className={
                        isInvalid ? 'weight-input mono is-invalid' : 'weight-input mono'
                      }
                      value={drafts[ticker] ?? '0'}
                      aria-label={`Weight for ${ticker}`}
                      aria-invalid={isInvalid || undefined}
                      onChange={(e) => handleWeightChange(ticker, e.target.value)}
                      onBlur={() => handleWeightBlur(ticker)}
                    />

                    <span className="weight-share mono">
                      {isExcluded ? '—' : formatPercent(effectiveShare, 1)}
                    </span>
                  </div>
                )
              })}
            </div>

            {hasAnyInvalidDraft && (
              <div className="notice-banner notice-banner--error" role="alert">
                <span className="notice-banner-tag notice-banner-tag--critical">Invalid</span>
                <span>{invalidHint ?? 'Weights must be non-negative numbers.'}</span>
              </div>
            )}

            {!hasAnyInvalidDraft && previewTotal <= 0 && (
              <div className="notice-banner" role="status">
                <span className="notice-banner-tag">Zero total</span>
                <span>Enter at least one positive weight or reset to equal weight.</span>
              </div>
            )}

            <div className="weight-footer">
              <span className="mono">
                Input sum: {formatWeightForInput(previewTotal)}
              </span>
              <span>{formatWeightFooterStatus(previewTotal)}</span>
            </div>

            <div className="weight-backtest-row">
              <button
                type="button"
                className="btn btn-sm"
                disabled={backtestDisabledReason !== null}
                title={backtestDisabledReason ?? undefined}
                onClick={handleTestInBacktest}
              >
                Test in Backtest
              </button>
              <span className="descriptive-note">
                {formatPortfolioBacktestNote(activePreset, presetSampleStatus)}
              </span>
            </div>

            <p className="descriptive-note">
              Inverse volatility and Minimum variance (long-only) are in-sample: they are fitted to
              the past returns of the selected range, so results over that same range look better
              than anyone could have achieved. Historical calculation, not investment advice.
            </p>

            <MethodDisclosure>
              <p>
                Zero-weight assets do not shorten the common history. Weights persist locally and
                sync to the URL (<span className="mono">w_p=</span>).
              </p>
            </MethodDisclosure>
          </Card>

          {holdoutPreset && presetSampleStatus !== 'other_range' && (
            <HoldoutCheck preset={holdoutPreset} />
          )}
        </div>

        <div className="portfolio-charts-column">
          {hasTopNotices && (
            <div className="notices-stack">
              {excludedList.length > 0 && (
                <div className="notice-banner" role="status">
                  <span className="notice-banner-tag">Excluded</span>
                  <span className="notice-banner-text">
                    Omitted from portfolio:{' '}
                    {excludedList.map((item, idx) => (
                      <React.Fragment key={item.ticker}>
                        {idx > 0 ? ', ' : ''}
                        <span className="mono">{item.ticker}</span> (
                        {isExclusionPending(item, awaitingTickers)
                          ? 'price history still loading'
                          : formatPortfolioExclusionReason(item.reason)}
                        )
                      </React.Fragment>
                    ))}
                    .
                    {Object.keys(data?.weights ?? {}).length > 0
                      ? ' Remaining weights are renormalised.'
                      : ''}
                  </span>
                </div>
              )}

              {hasSeries && data?.frequency_limited_by && !isPlaceholderData && (
                <div className="notice-banner" role="status">
                  <span className="notice-banner-tag">{periodLabels.adverb} values</span>
                  <span className="notice-banner-text">
                    Every asset is reduced to one value per period, because{' '}
                    <span className="mono">{data.frequency_limited_by}</span> only has{' '}
                    {data.frequency} data. Moves and drawdowns within a period do not show. Set its
                    weight to 0 to use more frequent data.
                  </span>
                </div>
              )}

              {hasSeries && data?.limited_by && actualStart && !isPlaceholderData && (
                <div className="notice-banner" role="status">
                  <span className="notice-banner-tag">History Cut</span>
                  <span className="notice-banner-text">
                    Actual start is <span className="mono">{actualStart}</span> (requested{' '}
                    {dateRange.start <= EARLIEST_DATE ? (
                      'all available data'
                    ) : (
                      <span className="mono">{dateRange.start}</span>
                    )}
                    ) — limited by{' '}
                    <span className="mono">{data.limited_by}</span>, whose data starts latest.
                  </span>
                </div>
              )}

              {hasSeries && data?.end_limited_by && actualEnd && !isPlaceholderData && (
                <div className="notice-banner" role="status">
                  <span className="notice-banner-tag">End Cut</span>
                  <span className="notice-banner-text">
                    The last value is from <span className="mono">{actualEnd}</span> (requested{' '}
                    <span className="mono">{dateRange.end}</span>) — limited by{' '}
                    <span className="mono">{data.end_limited_by}</span>, whose data stops earliest.
                    Newer data of the other assets is not used.
                  </span>
                </div>
              )}

              {hasSeries && staleAssets.length > 0 && !isPlaceholderData && (
                <div className="notice-banner" role="status">
                  <span className="notice-banner-tag">Stale data</span>
                  <span className="notice-banner-text">
                    The value for <span className="mono">{actualEnd}</span> uses older prices:{' '}
                    {staleAssets.map((item, idx) => (
                      <React.Fragment key={item.ticker}>
                        {idx > 0 ? ', ' : ''}
                        <span className="mono">{item.ticker}</span> (last{' '}
                        <span className="mono">{item.last}</span>)
                      </React.Fragment>
                    ))}
                    .
                  </span>
                </div>
              )}
            </div>
          )}

          <Card
            id="portfolio-growth"
            title={
              chartMode === 'drawdown' ? 'Portfolio Drawdown' : 'Portfolio Growth of 100'
            }
            subtitle={valueSubtitle}
            actions={
              valueCardStatus === 'ready' ? (
                <div className="segmented" role="group" aria-label="Portfolio chart mode">
                  <button
                    type="button"
                    className="segmented-btn"
                    aria-pressed={chartMode === 'index'}
                    onClick={() => setChartMode('index')}
                  >
                    Growth of 100
                  </button>
                  <button
                    type="button"
                    className="segmented-btn"
                    aria-pressed={chartMode === 'drawdown'}
                    onClick={() => setChartMode('drawdown')}
                  >
                    Drawdown
                  </button>
                </div>
              ) : null
            }
            status={valueCardStatus}
            loadingMessage={loadingMessage}
            emptyMessage={valueEmptyMessage}
            errorMessage={
              error instanceof Error ? error.message : 'Failed to load portfolio data.'
            }
            onRetry={() => void refetch()}
            updating={isPlaceholderData}
          >
            {data && hasSeries && (
              <>
                <div className="metrics-grid portfolio-metrics-grid">
                  <div className="metric-box">
                    <span className="metric-label">Ann. Return</span>
                    <span className={`metric-value ${toneClass(data.ann_return)}`}>
                      {formatSignedPercent(data.ann_return)}
                    </span>
                  </div>
                  <div className="metric-box">
                    <span className="metric-label">Ann. Volatility</span>
                    <span className="metric-value">{formatPercent(data.ann_vol)}</span>
                  </div>
                  <div className="metric-box">
                    <span className="metric-label">{formatSharpeLabel(data.risk_free)}</span>
                    <span className={`metric-value ${toneClass(data.sharpe)}`}>
                      {formatSignedRatio(data.sharpe)}
                    </span>
                  </div>
                  <div className="metric-box">
                    <span className="metric-label">Max Drawdown</span>
                    <span className={`metric-value ${toneClass(data.max_drawdown)}`}>
                      {formatSignedPercent(data.max_drawdown)}
                    </span>
                  </div>
                </div>

                <div className="benchmark-panel">
                  <div className="benchmark-panel-header">
                    <span className="pair-field">
                      <label htmlFor={`${baseId}-benchmark`} className="control-label">
                        Benchmark
                      </label>
                      <select
                        id={`${baseId}-benchmark`}
                        className="select-input"
                        value={benchmark}
                        onChange={(e) => setBenchmark(e.target.value)}
                      >
                        {benchmarkOptions.selected.length > 0 && (
                          <optgroup label="Selected basket">
                            {benchmarkOptions.selected.map((ticker) => (
                              <option key={ticker} value={ticker}>
                                {ticker}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {benchmarkOptions.common.length > 0 && (
                          <optgroup label="Common benchmarks">
                            {benchmarkOptions.common.map((ticker) => (
                              <option key={ticker} value={ticker}>
                                {ticker}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                    </span>
                    {comparison && hasComparison && (
                      <span className="stress-definition mono">
                        vs {comparison.ticker} · {formatBenchmarkPeriod(comparison, data.frequency)}
                      </span>
                    )}
                    {isBenchmarkLoading && (
                      <span className="chip-status chip-status--loading" role="status">
                        <span className="spinner" aria-hidden="true" />
                        Loading {outsideBenchmark}
                      </span>
                    )}
                  </div>

                  {outsideBenchmark && benchmarkProblem ? (
                    <div className="notice-banner notice-banner--error" role="alert">
                      <span className="notice-banner-tag notice-banner-tag--critical">Benchmark</span>
                      <span className="notice-banner-text">{benchmarkProblem}</span>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => onRetryTicker(outsideBenchmark)}
                      >
                        Retry
                      </button>
                    </div>
                  ) : comparison?.reason && !isBenchmarkAwaited ? (
                    <div className="notice-banner" role="status">
                      <span className="notice-banner-tag">Benchmark</span>
                      <span className="notice-banner-text">{formatBenchmarkReason(comparison)}</span>
                    </div>
                  ) : null}

                  {comparison && hasComparison && (
                    <div className="metrics-grid portfolio-metrics-grid">
                      <div className="metric-box">
                        <span className="metric-label">Beta to {comparison.ticker}</span>
                        <span className="metric-value">
                          {comparison.beta === null ? '—' : formatFixed(comparison.beta, 2)}
                        </span>
                      </div>
                      <div className="metric-box">
                        <span className="metric-label">{comparison.ticker} Ann. Return</span>
                        <span className={`metric-value ${toneClass(comparison.ann_return)}`}>
                          {formatSignedPercent(comparison.ann_return)}
                        </span>
                      </div>
                      <div
                        className="metric-box"
                        title="Annualised portfolio return minus annualised benchmark return, on common dates"
                      >
                        <span className="metric-label">Tracking Diff. (ann.)</span>
                        <span
                          className={`metric-value ${toneClass(comparison.tracking_difference)}`}
                        >
                          {formatSignedPercent(comparison.tracking_difference)}
                        </span>
                      </div>
                      <div
                        className="metric-box"
                        title="Annualised volatility of the portfolio's return minus the benchmark's"
                      >
                        <span className="metric-label">Tracking Error (ann.)</span>
                        <span className="metric-value">
                          {formatPercent(comparison.tracking_error)}
                        </span>
                      </div>
                    </div>
                  )}

                  {hasComparison && comparisonStale.length > 0 && !isPlaceholderData && (
                    <div className="notice-banner" role="status">
                      <span className="notice-banner-tag">Stale data</span>
                      <span className="notice-banner-text">
                        The last compared period uses older prices:{' '}
                        {comparisonStale
                          .map((item) => `${item.ticker} (last ${item.last})`)
                          .join(', ')}
                        .
                      </span>
                    </div>
                  )}
                </div>

                <Plot
                  data={valuePlotData}
                  layout={valuePlotLayout}
                  className="ml-plot-wrap--portfolio"
                  ariaLabel={
                    chartMode === 'drawdown'
                      ? 'Portfolio drawdown chart'
                      : 'Portfolio growth of 100 chart'
                  }
                  ariaDescription={valueChartAlt?.summary}
                  revision={`port-val-${chartMode}-${actualStart}-${actualEnd}-${data.dates.length}-${committedWeights.join(',')}-${hasComparison && comparison ? `${comparison.ticker}:${comparison.dates[0]}:${comparison.dates.length}:${comparison.index[comparison.index.length - 1]}` : ''}`}
                />
                <ChartDataTable alt={valueChartAlt} />

                <p className="descriptive-note">
                  Before trading costs, financing, or cash. Analytical summary only, not investment
                  advice.
                  {presetSampleStatus ? getPresetSampleFootnote(presetSampleStatus) : ''}
                  {hasComparison && comparison
                    ? chartMode === 'drawdown'
                      ? ` The ${comparison.ticker} drawdown counts from its highest value since ${formatPortfolioDate(comparison.dates[0], data.frequency)}, the first common date${comparison.frequency !== data.frequency ? `, and uses ${comparison.frequency} values, so falls within a period do not show` : ''}.`
                      : ` The ${comparison.ticker} line starts at the portfolio's value on ${formatPortfolioDate(comparison.dates[0], data.frequency)}, their first common date.`
                    : ''}
                </p>

                <MethodDisclosure>
                  <p>
                    {periodLabels.adverb} rebalanced historical simulation on common dates.
                    Sharpe is the annualised return
                    {data.risk_free
                      ? ' minus the annualised yield of the 3-month US T-bill over the same dates,'
                      : ' (risk-free rate 0)'}{' '}
                    divided by the annualised volatility.
                  </p>
                </MethodDisclosure>
              </>
            )}
          </Card>

          <CalendarReturnsCard
            id="portfolio-calendar"
            data={hasSeries ? data : undefined}
            status={valueCardStatus}
            loadingMessage={loadingMessage}
            emptyMessage={valueEmptyMessage}
            errorMessage={error instanceof Error ? error.message : 'Failed to load portfolio data.'}
            onRetry={() => void refetch()}
            updating={isPlaceholderData}
          />

          <Card
            id="portfolio-risk"
            title="Risk Contribution vs. Weight"
            subtitle="Share of portfolio return variance compared with asset weight"
            status={riskCardStatus}
            loadingMessage={isLoading ? 'Computing risk contributions…' : loadingMessage}
            emptyMessage={riskEmptyMessage}
            errorMessage={
              error instanceof Error ? error.message : 'Failed to load risk contributions.'
            }
            onRetry={() => void refetch()}
            updating={isPlaceholderData}
          >
            {hasSeries && hasRiskData && (
              <>
                <div style={{ height: `${riskChartHeight}px` }}>
                  <Plot
                    data={riskPlotData}
                    layout={riskPlotLayout}
                    className="ml-plot-wrap--risk"
                    ariaLabel="Risk contribution versus portfolio weight chart"
                    ariaDescription={riskChartAlt?.summary}
                    revision={`port-risk-${riskRows.map((r) => `${r.ticker}:${r.weightPct.toFixed(2)}:${r.riskPct?.toFixed(2) ?? 'n'}`).join(',')}`}
                  />
                </div>
                <ChartDataTable alt={riskChartAlt} />
                <p className="descriptive-note">Historical observation only.</p>
                <MethodDisclosure>
                  <p>
                    Variance risk share equals wᵢ · Cov(rᵢ, rₚ) / Var(rₚ) and sums to 100%.
                    {hasNegativeRisk
                      ? ' Negative bars mark assets that historically offset portfolio moves over this period.'
                      : ' Values can be negative when an asset historically offsets portfolio moves.'}
                  </p>
                </MethodDisclosure>
              </>
            )}
          </Card>
        </div>
      </div>
    </div>
  )
}
