import { formatRequestedRange } from '../utils/dates.ts'
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useCorrelationMatrix, useStressCorrelations } from '../api/marketApi.ts'
import { useChartTokens } from '../hooks/useTheme.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import { buildMatrixCsv, triggerCsvDownload } from '../utils/csv.ts'
import {
  describeHeatmapSummary,
  formatHeatmapCellAriaLabel,
  formatHeatmapCellReadout,
  formatHeatmapCellText,
  getHeatmapCellTextColor,
  getHeatmapLabelSpec,
  getHeatmapMatrixValues,
  getOrderedTickers,
  hasAnyOffDiagonalValue,
  HeatmapCellCoord,
  HeatmapCellDetails,
  moveHeatmapCursor,
} from '../utils/heatmap.ts'
import {
  isJobTerminal,
  tickersAwaitingData,
  type TickerIngestionStatus,
} from '../utils/ingestion.ts'
import {
  formatStressDefinition,
  formatStressExclusionReason,
  formatStressReason,
  getStressActiveValues,
  getStressBenchmarkOptions,
  getStressBenchmarkProblem,
  getStressBenchmarkToLoad,
  getStressCsvCorner,
  getStressOrderedTickers,
  getStressPending,
  getStressRegimeTitle,
  HeatmapRegime,
} from '../utils/stress.ts'
import { formatFixed, formatSigned } from '../utils/numbers.ts'
import Card from './Card.tsx'
import Plot, { downloadPlotPng } from './Plot.tsx'

const REGIME_OPTIONS: ReadonlyArray<{ id: HeatmapRegime; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'stress', label: 'Stress' },
  { id: 'calm', label: 'Calm' },
  { id: 'stress_diff', label: 'Stress−Calm' },
]

export interface CorrelationHeatmapProps {
  isAnyLoading: boolean
  statuses: Record<string, TickerIngestionStatus>
  onRetryTicker: (ticker: string) => void
}

export default function CorrelationHeatmap({
  isAnyLoading,
  statuses,
  onRetryTicker,
}: CorrelationHeatmapProps) {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const windowDays = useMarketStore((s) => s.window)
  const focusPair = useMarketStore((s) => s.focusPair)
  const setFocusPair = useMarketStore((s) => s.setFocusPair)
  const selectPair = useMarketStore((s) => s.selectPair)
  const clustered = useMarketStore((s) => s.heatmapClustered)
  const setClustered = useMarketStore((s) => s.setHeatmapClustered)
  const viewMode = useMarketStore((s) => s.heatmapViewMode)
  const setViewMode = useMarketStore((s) => s.setHeatmapViewMode)
  const regime = useMarketStore((s) => s.heatmapRegime)
  const setRegime = useMarketStore((s) => s.setHeatmapRegime)
  const stressBenchmark = useMarketStore((s) => s.stressBenchmark)
  const setStressBenchmark = useMarketStore((s) => s.setStressBenchmark)
  const dateRange = useResolvedDateRange()
  const baseCurrency = useMarketStore((s) => s.baseCurrency)
  const tokens = useChartTokens()

  const isStressRegime = regime !== 'all'

  const { data, isLoading, isFetching, isPlaceholderData, isError, error, refetch } = useCorrelationMatrix(
    selectedTickers,
    dateRange.start,
    dateRange.end,
    windowDays
  )

  const stressQuery = useStressCorrelations(
    selectedTickers,
    dateRange.start,
    dateRange.end,
    stressBenchmark,
    isStressRegime
  )
  const stressData = stressQuery.data

  const [isExportingPng, setIsExportingPng] = useState(false)
  const [pngError, setPngError] = useState<string | null>(null)
  const [displayMode, setDisplayMode] = useState<'chart' | 'table'>('chart')
  const [cursor, setCursor] = useState<HeatmapCellCoord | null>(null)
  const [hasKeyboardFocus, setHasKeyboardFocus] = useState(false)
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 })
  const containerRef = useRef<HTMLDivElement>(null)
  const graphDivRef = useRef<HTMLElement | null>(null)
  const cellRefs = useRef<Record<string, HTMLButtonElement | null>>({})

  const handleGraphDiv = useCallback((div: HTMLElement | null) => {
    graphDivRef.current = div
  }, [])

  const selectAId = useId()
  const selectBId = useId()
  const benchmarkSelectId = useId()

  const benchmarkOptions = useMemo(
    () => getStressBenchmarkOptions(selectedTickers, stressBenchmark),
    [selectedTickers, stressBenchmark]
  )

  const orderedTickers = useMemo(() => {
    if (isStressRegime) {
      return getStressOrderedTickers(stressData, data?.order, clustered)
    }
    return getOrderedTickers(data, clustered)
  }, [isStressRegime, stressData, data, clustered])

  const activeValues = useMemo(() => {
    if (isStressRegime) {
      return getStressActiveValues(stressData, regime)
    }
    return getHeatmapMatrixValues(data, viewMode)
  }, [isStressRegime, stressData, regime, data, viewMode])

  const isSignedScale = isStressRegime ? regime === 'stress_diff' : viewMode === 'change'
  const cellFormatMode = isSignedScale ? 'change' : 'corr'

  const hasChangesData = useMemo(
    () => (!isStressRegime && viewMode === 'change' ? hasAnyOffDiagonalValue(orderedTickers, activeValues) : true),
    [isStressRegime, viewMode, orderedTickers, activeValues]
  )

  // Measure container width/height so cell labels hide or shrink cleanly on narrow viewports (e.g. 390px)
  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const updateSize = () => {
      const rect = el.getBoundingClientRect()
      const width = Math.round(rect.width)
      const height = Math.round(rect.height)
      setContainerSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height }
      )
    }

    updateSize()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(updateSize)
    observer.observe(el)
    return () => observer.disconnect()
  }, [orderedTickers.length])

  // Keep keyboard cursor inside bounds when orderedTickers changes
  useEffect(() => {
    if (orderedTickers.length < 2) {
      setCursor(null)
      return
    }
    if (focusPair) {
      const rowIdx = orderedTickers.indexOf(focusPair.a)
      const colIdx = orderedTickers.indexOf(focusPair.b)
      if (rowIdx >= 0 && colIdx >= 0) {
        setCursor({ row: rowIdx, col: colIdx })
        return
      }
    }
    setCursor((prev) => {
      if (!prev) return { row: 0, col: 1 }
      return {
        row: Math.min(prev.row, orderedTickers.length - 1),
        col: Math.min(prev.col, orderedTickers.length - 1),
      }
    })
  }, [orderedTickers, focusPair])

  const selectedCoord = useMemo<HeatmapCellCoord | null>(() => {
    if (!focusPair) return null
    const row = orderedTickers.indexOf(focusPair.a)
    const col = orderedTickers.indexOf(focusPair.b)
    if (row < 0 || col < 0) return null
    return { row, col }
  }, [focusPair, orderedTickers])

  const labelSpec = useMemo(
    () => getHeatmapLabelSpec(containerSize.width, containerSize.height, orderedTickers.length),
    [containerSize.width, containerSize.height, orderedTickers.length]
  )

  const plotData = useMemo(() => {
    if (orderedTickers.length < 2) return []
    if (isStressRegime && (!stressData || !stressData.stress || !stressData.calm)) return []
    if (!isStressRegime && !data) return []

    const z: (number | null)[][] = orderedTickers.map((rowTicker) =>
      orderedTickers.map((colTicker) => activeValues[rowTicker]?.[colTicker] ?? null)
    )

    const hoverText: string[][] = orderedTickers.map((rowTicker) =>
      orderedTickers.map((colTicker) => {
        if (isStressRegime && stressData && stressData.stress && stressData.calm) {
          const sVal = stressData.stress[rowTicker]?.[colTicker]
          const cVal = stressData.calm[rowTicker]?.[colTicker]
          const diffVal =
            sVal !== null && sVal !== undefined && cVal !== null && cVal !== undefined
              ? sVal - cVal
              : null
          const sObs = stressData.observations?.stress?.[rowTicker]?.[colTicker] ?? 0
          const cObs = stressData.observations?.calm?.[rowTicker]?.[colTicker] ?? 0
          const sStr = sVal !== null && sVal !== undefined ? formatFixed(sVal, 3) : 'n/a'
          const cStr = cVal !== null && cVal !== undefined ? formatFixed(cVal, 3) : 'n/a'
          const dStr =
            diffVal !== null ? formatSigned(diffVal, 3) : 'n/a'
          return `${rowTicker} × ${colTicker}<br>Stress ρ = ${sStr} (n = ${sObs})<br>Calm ρ = ${cStr} (n = ${cObs})<br>Stress − Calm = ${dStr}`
        }

        const rho = data?.matrix[rowTicker]?.[colTicker]
        const obs = data?.observations?.[rowTicker]?.[colTicker] ?? 0
        const delta = data?.changes?.[rowTicker]?.[colTicker]
        const rhoStr = rho !== null && rho !== undefined ? formatFixed(rho, 3) : 'n/a'
        const deltaStr =
          delta !== null && delta !== undefined
            ? formatSigned(delta, 3)
            : 'n/a'
        return `${rowTicker} × ${colTicker}<br>ρ = ${rhoStr}<br>Δ vs prior = ${deltaStr}<br>n = ${obs}`
      })
    )

    const tickText = isSignedScale
      ? ['≤−1', '−0.5', '0', '+0.5', '≥+1']
      : ['-1', '-0.5', '0', '0.5', '1']

    return [
      {
        type: 'heatmap',
        x: orderedTickers,
        y: orderedTickers,
        z,
        text: hoverText,
        hovertemplate: '%{text}<extra></extra>',
        colorscale: [
          [0, tokens.corrNeg],
          [0.5, tokens.corrMid],
          [1, tokens.corrPos],
        ],
        zmin: -1,
        zmax: 1,
        xgap: 1,
        ygap: 1,
        showscale: true,
        colorbar: {
          thickness: containerSize.width > 0 && containerSize.width < 480 ? 10 : 12,
          len: 0.85,
          outlinewidth: 0,
          tickvals: [-1, -0.5, 0, 0.5, 1],
          ticktext: tickText,
          tickfont: {
            family: tokens.fontMono,
            size: containerSize.width > 0 && containerSize.width < 480 ? 10 : 11,
            color: tokens.textMuted,
          },
        },
      },
    ]
  }, [
    isStressRegime,
    stressData,
    data,
    orderedTickers,
    activeValues,
    isSignedScale,
    tokens,
    containerSize.width,
  ])

  const plotLayout = useMemo(() => {
    if (orderedTickers.length < 2) return {}
    if (isStressRegime && (!stressData || !stressData.stress || !stressData.calm)) return {}
    if (!isStressRegime && !data) return {}

    const colorScale = {
      neg: tokens.corrNeg,
      mid: tokens.corrMid,
      pos: tokens.corrPos,
    }

    const annotations: Record<string, unknown>[] = []
    if (labelSpec.showLabels) {
      for (let r = 0; r < orderedTickers.length; r += 1) {
        const rowTicker = orderedTickers[r]
        for (let c = 0; c < orderedTickers.length; c += 1) {
          const colTicker = orderedTickers[c]
          const val = activeValues[rowTicker]?.[colTicker] ?? null
          annotations.push({
            x: colTicker,
            y: rowTicker,
            text: formatHeatmapCellText(val, cellFormatMode),
            showarrow: false,
            font: {
              family: tokens.fontMono,
              size: labelSpec.fontSize,
              color: getHeatmapCellTextColor(val, colorScale, tokens.textPrimary),
            },
          })
        }
      }
    }

    const shapes: Record<string, unknown>[] = []
    if (selectedCoord) {
      shapes.push({
        type: 'rect',
        xref: 'x',
        yref: 'y',
        x0: selectedCoord.col - 0.5,
        x1: selectedCoord.col + 0.5,
        y0: selectedCoord.row - 0.5,
        y1: selectedCoord.row + 0.5,
        line: { color: tokens.textPrimary, width: 2.5 },
        fillcolor: 'rgba(0,0,0,0)',
      })
    }
    if (
      hasKeyboardFocus &&
      cursor &&
      (!selectedCoord || cursor.row !== selectedCoord.row || cursor.col !== selectedCoord.col)
    ) {
      shapes.push({
        type: 'rect',
        xref: 'x',
        yref: 'y',
        x0: cursor.col - 0.5,
        x1: cursor.col + 0.5,
        y0: cursor.row - 0.5,
        y1: cursor.row + 0.5,
        line: { color: tokens.accent, width: 2, dash: 'dot' },
        fillcolor: 'rgba(0,0,0,0)',
      })
    }

    const tickFontSize = containerSize.width > 0 && containerSize.width < 480 ? 10 : 11

    return {
      margin: labelSpec.margins,
      xaxis: {
        showgrid: false,
        zeroline: false,
        tickangle: -35,
        side: 'bottom',
        automargin: true,
        tickfont: { size: tickFontSize },
      },
      yaxis: {
        showgrid: false,
        zeroline: false,
        autorange: 'reversed',
        automargin: true,
        tickfont: { size: tickFontSize },
      },
      annotations,
      shapes,
    }
  }, [
    isStressRegime,
    stressData,
    data,
    orderedTickers,
    activeValues,
    cellFormatMode,
    tokens,
    labelSpec,
    selectedCoord,
    hasKeyboardFocus,
    cursor,
    containerSize.width,
  ])

  const activePlaceholder = isStressRegime ? stressQuery.isPlaceholderData : isPlaceholderData

  const handleExportCsv = () => {
    if (orderedTickers.length < 2) return
    const benchSlug = (stressData?.benchmark ?? stressBenchmark).replace(/[^A-Za-z0-9_-]/g, '_')
    if (isStressRegime) {
      const csv = buildMatrixCsv(
        orderedTickers,
        activeValues,
        cellFormatMode,
        getStressCsvCorner(regime, stressData?.benchmark ?? stressBenchmark),
        baseCurrency
      )
      triggerCsvDownload(
        `marketlens-${regime}-${benchSlug}-${dateRange.start}-to-${dateRange.end}.csv`,
        csv
      )
      return
    }
    const csv = buildMatrixCsv(orderedTickers, activeValues, viewMode, undefined, baseCurrency)
    const modeSlug = viewMode === 'change' ? 'changes' : 'correlations'
    triggerCsvDownload(
      `marketlens-${modeSlug}-${windowDays}d-${dateRange.start}-to-${dateRange.end}.csv`,
      csv
    )
  }

  const handleExportPng = async () => {
    if (isExportingPng) return
    if (!graphDivRef.current) {
      setPngError('Heatmap chart is not ready to export yet.')
      return
    }
    setPngError(null)
    setIsExportingPng(true)
    try {
      const benchSlug = (stressData?.benchmark ?? stressBenchmark).replace(/[^A-Za-z0-9_-]/g, '_')
      const baseName = isStressRegime
        ? `marketlens-${regime}-${benchSlug}-${dateRange.start}-to-${dateRange.end}`
        : `marketlens-${viewMode === 'change' ? 'changes' : 'correlations'}-${windowDays}d-${dateRange.start}-to-${dateRange.end}`
      await downloadPlotPng(graphDivRef.current, baseName)
    } catch (err) {
      const detail = err instanceof Error && err.message ? err.message : 'Unable to generate PNG image.'
      setPngError(detail)
    } finally {
      setIsExportingPng(false)
    }
  }

  const handleCellKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    row: number,
    col: number
  ) => {
    if (orderedTickers.length < 2) return
    if (
      [
        'ArrowUp',
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight',
        'Home',
        'End',
        'PageUp',
        'PageDown',
      ].includes(event.key)
    ) {
      event.preventDefault()
      const next = moveHeatmapCursor({ row, col }, event.key, orderedTickers.length)
      if (next) {
        setCursor(next)
        cellRefs.current[`${next.row}-${next.col}`]?.focus()
      }
    }
  }

  const handleSelectPairDropdown = (nextA: string, nextB: string) => {
    if (!nextA || !nextB || nextA === nextB) return
    setFocusPair({ a: nextA, b: nextB })
  }

  const missingAwaiting = tickersAwaitingData(selectedTickers, statuses, isAnyLoading || isFetching)
  const missingTickers = isPlaceholderData
    ? []
    : (data?.missing ?? []).filter((ticker) => !missingAwaiting.includes(ticker))
  const stressExcluded = stressQuery.isPlaceholderData ? [] : stressData?.excluded ?? []
  const hasStressMatrices = Boolean(
    stressData && stressData.stress !== null && stressData.calm !== null
  )
  const canRenderPlot = isStressRegime
    ? hasStressMatrices && orderedTickers.length >= 2
    : orderedTickers.length >= 2

  // A benchmark outside the basket has no chip, so its loading state is shown here.
  const outsideBenchmark = getStressBenchmarkToLoad(regime, selectedTickers, stressBenchmark)
  const outsideStatus = outsideBenchmark ? statuses[outsideBenchmark] : undefined
  const isBenchmarkLoading = Boolean(outsideStatus && !isJobTerminal(outsideStatus.state))
  const benchmarkProblem = outsideBenchmark
    ? getStressBenchmarkProblem(outsideBenchmark, outsideStatus)
    : null
  const stressAwaiting = tickersAwaitingData(
    Array.from(new Set([...selectedTickers, stressBenchmark])),
    statuses,
    isAnyLoading || isBenchmarkLoading || stressQuery.isFetching
  )
  const stressPending =
    stressData && !stressQuery.isPlaceholderData ? getStressPending(stressData, stressAwaiting) : []
  const isStressEmpty = !hasStressMatrices || Boolean(stressData?.reason) || orderedTickers.length < 2
  const isStressComputing =
    stressQuery.isLoading || (stressQuery.isPlaceholderData && isStressEmpty)

  let cardStatus: 'ready' | 'loading' | 'empty' | 'error' = 'ready'
  let emptyMessage = 'Add at least 2 assets to compute a correlation matrix.'
  if (selectedTickers.length < 2) {
    cardStatus = 'empty'
  } else if (isStressRegime) {
    // Keep cardStatus 'ready' so the benchmark selector and verbatim note remain visible
    // alongside loading/error/reason states for stress splits.
    cardStatus = 'ready'
  } else if (isLoading) {
    cardStatus = 'loading'
  } else if (isError) {
    cardStatus = 'error'
  } else if (orderedTickers.length < 2) {
    cardStatus = 'empty'
    emptyMessage = isAnyLoading
      ? 'Fetching price history for selected assets…'
      : 'Fewer than 2 selected assets have data in this date range.'
  }

  const metricName = isStressRegime
    ? regime === 'stress_diff'
      ? 'stress minus calm correlation difference'
      : `${regime}-day correlation`
    : viewMode === 'change'
      ? 'change versus prior window'
      : 'correlation'

  const getCellDetails = useCallback(
    (rowTicker: string, colTicker: string): HeatmapCellDetails => {
      const value = activeValues[rowTicker]?.[colTicker] ?? null
      if (isStressRegime && stressData && stressData.stress && stressData.calm) {
        return {
          rowTicker,
          colTicker,
          value,
          mode: cellFormatMode,
          metricLabel: metricName,
          stressValue: stressData.stress[rowTicker]?.[colTicker] ?? null,
          calmValue: stressData.calm[rowTicker]?.[colTicker] ?? null,
          stressObs: stressData.observations?.stress?.[rowTicker]?.[colTicker] ?? 0,
          calmObs: stressData.observations?.calm?.[rowTicker]?.[colTicker] ?? 0,
        }
      }
      return {
        rowTicker,
        colTicker,
        value,
        mode: cellFormatMode,
        metricLabel: metricName,
        observations: data?.observations?.[rowTicker]?.[colTicker] ?? 0,
        delta: data?.changes?.[rowTicker]?.[colTicker] ?? null,
      }
    },
    [activeValues, cellFormatMode, data, isStressRegime, metricName, stressData]
  )

  const activeCoord = cursor ?? (orderedTickers.length >= 2 ? { row: 0, col: 1 } : null)
  const activeCellDetails =
    activeCoord && orderedTickers[activeCoord.row] && orderedTickers[activeCoord.col]
      ? getCellDetails(orderedTickers[activeCoord.row], orderedTickers[activeCoord.col])
      : null

  const cursorReadout =
    activeCellDetails ? formatHeatmapCellReadout(activeCellDetails) : ''

  const orderLabel = clustered ? 'Clustered order' : 'Selected order'
  const viewLabel = viewMode === 'change' ? 'Δ vs prior window' : 'Correlation (ρ)'
  const activeBenchmark = stressData?.benchmark ?? stressBenchmark

  const cardTitle = isStressRegime
    ? getStressRegimeTitle(regime, activeBenchmark)
    : viewMode === 'change'
      ? `Correlation Shift vs Prior ${windowDays}-Day Window`
      : `Rolling ${windowDays}-Day Correlation Matrix`

  const heatmapSummary = useMemo(
    () => describeHeatmapSummary(orderedTickers, activeValues, cellFormatMode, cardTitle),
    [orderedTickers, activeValues, cellFormatMode, cardTitle]
  )

  const cardSubtitle = isStressRegime
    ? `${orderLabel} · ${formatRequestedRange(dateRange.start, dateRange.end)}${canRenderPlot && !labelSpec.showLabels ? ' · hover cells for values' : ''}`
    : orderedTickers.length >= 2
      ? `${orderLabel} · ${viewLabel} · ${formatRequestedRange(dateRange.start, dateRange.end)}${!labelSpec.showLabels ? ' · hover cells for values' : ''}`
      : undefined

  return (
    <Card
      id="overview-matrix"
      title={cardTitle}
      subtitle={cardSubtitle}
      actions={
        selectedTickers.length >= 2 && (cardStatus === 'ready' || isStressRegime) ? (
          <div className="heatmap-toolbar" role="toolbar" aria-label="Heatmap display and export controls">
            <div className="segmented" role="group" aria-label="Correlation regime">
              {REGIME_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className="segmented-btn"
                  aria-pressed={regime === opt.id}
                  onClick={() => setRegime(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="segmented" role="group" aria-label="Matrix axis order">
              <button
                type="button"
                className="segmented-btn"
                aria-pressed={clustered}
                onClick={() => setClustered(true)}
              >
                Clustered
              </button>
              <button
                type="button"
                className="segmented-btn"
                aria-pressed={!clustered}
                onClick={() => setClustered(false)}
              >
                Selected
              </button>
            </div>

            {!isStressRegime && (
              <div className="segmented" role="group" aria-label="Heatmap value view">
                <button
                  type="button"
                  className="segmented-btn"
                  aria-pressed={viewMode === 'corr'}
                  onClick={() => setViewMode('corr')}
                >
                  ρ
                </button>
                <button
                  type="button"
                  className="segmented-btn"
                  aria-pressed={viewMode === 'change'}
                  onClick={() => setViewMode('change')}
                >
                  Δ Prior
                </button>
              </div>
            )}

            <div className="segmented" role="group" aria-label="Heatmap display format">
              <button
                type="button"
                className="segmented-btn"
                aria-pressed={displayMode === 'chart'}
                onClick={() => setDisplayMode('chart')}
              >
                Chart
              </button>
              <button
                type="button"
                className="segmented-btn"
                aria-pressed={displayMode === 'table'}
                onClick={() => setDisplayMode('table')}
              >
                Table
              </button>
            </div>

            <div className="heatmap-export-group">
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleExportCsv}
                disabled={activePlaceholder || !canRenderPlot}
                aria-label="Export matrix as CSV"
              >
                CSV
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={isExportingPng || activePlaceholder || !canRenderPlot || displayMode === 'table'}
                onClick={() => void handleExportPng()}
                aria-label="Export heatmap as PNG image"
              >
                {isExportingPng ? 'Saving…' : 'PNG'}
              </button>
            </div>
          </div>
        ) : null
      }
      status={cardStatus}
      loadingMessage="Computing correlation matrix…"
      emptyMessage={emptyMessage}
      errorMessage={error instanceof Error ? error.message : 'Failed to load correlation matrix.'}
      onRetry={() => void refetch()}
      updating={activePlaceholder}
    >
      {pngError && (
        <div className="notice-banner notice-banner--error" role="alert">
          <span className="notice-banner-tag notice-banner-tag--critical">Export failed</span>
          <span className="notice-banner-text">{pngError}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setPngError(null)}
            aria-label="Dismiss PNG export error"
          >
            Dismiss
          </button>
        </div>
      )}

      {isStressRegime && (
        <div className="stress-control-bar">
          <span className="pair-field">
            <label htmlFor={benchmarkSelectId} className="control-label">
              Benchmark
            </label>
            <select
              id={benchmarkSelectId}
              className="select-input"
              value={stressBenchmark}
              onChange={(e) => setStressBenchmark(e.target.value)}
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

          {stressData && (!stressData.reason || stressData.reason === 'too_few_stress_days') && (
            <span className="stress-definition mono">
              {formatStressDefinition(stressData)}
            </span>
          )}
          {isBenchmarkLoading && (
            <span className="chip-status chip-status--loading" role="status">
              <span className="spinner" aria-hidden="true" />
              Loading {outsideBenchmark}
            </span>
          )}
        </div>
      )}

      {outsideBenchmark && benchmarkProblem && (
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
      )}

      {!isStressRegime && missingTickers.length > 0 && (
        <div className="notice-banner" role="status">
          <span className="notice-banner-tag">Missing</span>
          <span>
            No observations in range for{' '}
            <span className="mono">{missingTickers.join(', ')}</span>
            {isAnyLoading ? ' (ingestion still in progress).' : '.'}
          </span>
        </div>
      )}

      {isStressRegime && stressExcluded.length > 0 && (
        <div className="notice-banner" role="status">
          <span className="notice-banner-tag">Excluded</span>
          <span className="notice-banner-text">
            Omitted from daily stress/calm split:{' '}
            {stressExcluded.map((item, idx) => (
              <React.Fragment key={item.ticker}>
                {idx > 0 ? ', ' : ''}
                <span className="mono">{item.ticker}</span> (
                {item.reason === 'no_data' && stressAwaiting.includes(item.ticker)
                  ? 'price history still loading'
                  : formatStressExclusionReason(item.reason)}
                )
              </React.Fragment>
            ))}
            .
          </span>
        </div>
      )}

      {!isStressRegime && viewMode === 'change' && !hasChangesData && (
        <div className="notice-banner" role="status">
          <span className="notice-banner-tag">Prior Window</span>
          <span>
            Not enough history in the selected date range to compute a preceding {windowDays}-day
            comparison window. Try a longer date range or shorter rolling window.
          </span>
        </div>
      )}

      {isStressRegime && isStressComputing ? (
        <div className="card-state" role="status" aria-live="polite">
          <span className="spinner spinner--lg" aria-hidden="true" />
          <span>Computing stress and calm correlation matrices…</span>
        </div>
      ) : isStressRegime && stressQuery.isError ? (
        <div className="card-state card-state--error" role="alert">
          <span className="card-state-badge">
            <span className="status-dot status-dot--critical" aria-hidden="true" />
            Error
          </span>
          <span>
            {stressQuery.error instanceof Error
              ? stressQuery.error.message
              : 'Failed to load stress correlations.'}
          </span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void stressQuery.refetch()}
          >
            Retry
          </button>
        </div>
      ) : isStressRegime && stressPending.length > 0 ? (
        <div className="card-state" role="status" aria-live="polite">
          <span className="spinner spinner--lg" aria-hidden="true" />
          <span>Price history is still loading for {stressPending.join(', ')}…</span>
        </div>
      ) : isStressRegime && stressData && (!hasStressMatrices || stressData.reason) ? (
        <div className="card-state" role="status">
          <span>
            {formatStressReason(stressData.reason, stressData.benchmark, stressData.n_stress)}
          </span>
        </div>
      ) : isStressRegime && orderedTickers.length < 2 ? (
        <div className="card-state" role="status">
          <span>
            Fewer than 2 daily assets remain for stress/calm correlations in this date range.
          </span>
        </div>
      ) : (
        <div
          ref={containerRef}
          className="heatmap-interactive"
          onFocus={() => setHasKeyboardFocus(true)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setHasKeyboardFocus(false)
            }
          }}
        >
          {displayMode === 'chart' ? (
            <Plot
              data={plotData}
              layout={plotLayout}
              className="ml-plot-wrap--heatmap"
              decorative={true}
              onGraphDiv={handleGraphDiv}
              revision={`${orderedTickers.join(',')}-${regime}-${activeBenchmark}-${viewMode}-${clustered}-${focusPair?.a ?? ''}-${focusPair?.b ?? ''}-${labelSpec.showLabels}-${labelSpec.fontSize}-${hasKeyboardFocus ? `${cursor?.row},${cursor?.col}` : ''}`}
              onClick={(event) => {
                const pt = (event as { points?: Array<{ x?: unknown; y?: unknown }> })?.points?.[0]
                if (
                  pt &&
                  typeof pt.x === 'string' &&
                  typeof pt.y === 'string' &&
                  pt.x !== pt.y
                ) {
                  selectPair({ a: pt.y, b: pt.x })
                }
              }}
            />
          ) : (
            <p className="chart-alt-desc">{heatmapSummary}</p>
          )}

          <div
            className={
              displayMode === 'table'
                ? 'table-scroll heatmap-table-scroll'
                : 'sr-only'
            }
            role={displayMode === 'table' ? 'region' : undefined}
            aria-label={displayMode === 'table' ? `${cardTitle} table` : undefined}
            tabIndex={displayMode === 'table' ? 0 : undefined}
          >
            <table
              role="grid"
              className="stats-table compact-table heatmap-grid-table"
              aria-label={`${cardTitle}. Use arrow keys to move between cells and Enter to inspect a pair.`}
            >
              <caption className="sr-only">{heatmapSummary}</caption>
              <thead>
                <tr>
                  <th scope="col">Asset</th>
                  {orderedTickers.map((colTicker) => (
                    <th key={colTicker} scope="col" className="is-num mono">
                      {colTicker}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {orderedTickers.map((rowTicker, r) => (
                  <tr key={rowTicker}>
                    <th scope="row" className="mono">
                      {rowTicker}
                    </th>
                    {orderedTickers.map((colTicker, c) => {
                      const details = getCellDetails(rowTicker, colTicker)
                      const isDiag = r === c
                      const isCursor =
                        activeCoord !== null && activeCoord.row === r && activeCoord.col === c
                      const isSelected =
                        selectedCoord !== null && selectedCoord.row === r && selectedCoord.col === c
                      const val = details.value
                      const tone =
                        isDiag || val === null
                          ? ''
                          : val >= 0.35
                            ? 'tone-positive'
                            : val <= -0.35
                              ? 'tone-negative'
                              : ''
                      const cellText = formatHeatmapCellText(val, cellFormatMode)
                      const cellKey = `${r}-${c}`
                      return (
                        <td key={colTicker} role="gridcell" className="is-num">
                          <button
                            ref={(el) => {
                              cellRefs.current[cellKey] = el
                            }}
                            type="button"
                            tabIndex={isCursor ? 0 : -1}
                            className={[
                              'heatmap-grid-cell-btn mono',
                              tone,
                              isDiag ? 'is-diagonal' : '',
                              isSelected ? 'is-selected' : '',
                            ]
                              .filter(Boolean)
                              .join(' ')}
                            aria-label={formatHeatmapCellAriaLabel(details)}
                            onFocus={() => setCursor({ row: r, col: c })}
                            onKeyDown={(e) => handleCellKeyDown(e, r, c)}
                            onClick={() => {
                              setCursor({ row: r, col: c })
                              if (!isDiag) {
                                selectPair({ a: rowTicker, b: colTicker })
                              }
                            }}
                          >
                            {cellText}
                          </button>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {cursorReadout && (
            <div
              className={
                hasKeyboardFocus
                  ? 'heatmap-cell-readout is-focused mono'
                  : 'heatmap-cell-readout mono'
              }
            >
              {cursorReadout}
            </div>
          )}
        </div>
      )}

      {isStressRegime && stressData?.note && (
        <div className="stress-note-banner" role="note">
          <span className="stress-note-label">Method note</span>
          <span className="stress-note-text">{stressData.note}</span>
        </div>
      )}

      {canRenderPlot && (
        <div className="heatmap-footer">
          <span>Click any cell or focus matrix and use arrow keys + Enter.</span>
          <div className="pair-picker">
            <span className="pair-field">
              <label htmlFor={selectAId} className="control-label">
                Pair A
              </label>
              <select
                id={selectAId}
                className="select-input"
                value={focusPair?.a ?? ''}
                onChange={(e) => {
                  const nextA = e.target.value
                  const fallbackB =
                    focusPair?.b && focusPair.b !== nextA
                      ? focusPair.b
                      : orderedTickers.find((t) => t !== nextA) ?? ''
                  handleSelectPairDropdown(nextA, fallbackB)
                }}
              >
                <option value="">Select…</option>
                {orderedTickers.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </span>

            <span className="pair-field">
              <label htmlFor={selectBId} className="control-label">
                Pair B
              </label>
              <select
                id={selectBId}
                className="select-input"
                value={focusPair?.b ?? ''}
                onChange={(e) => {
                  const nextB = e.target.value
                  const fallbackA =
                    focusPair?.a && focusPair.a !== nextB
                      ? focusPair.a
                      : orderedTickers.find((t) => t !== nextB) ?? ''
                  handleSelectPairDropdown(fallbackA, nextB)
                }}
              >
                <option value="">Select…</option>
                {orderedTickers.map((t) => (
                  <option key={t} value={t} disabled={t === focusPair?.a}>
                    {t}
                  </option>
                ))}
              </select>
            </span>

            <button
              type="button"
              className="btn btn-sm"
              disabled={!focusPair}
              onClick={() => focusPair && selectPair(focusPair)}
            >
              Open pair
            </button>
          </div>
        </div>
      )}
    </Card>
  )
}
