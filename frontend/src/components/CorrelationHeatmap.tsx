import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useCorrelationMatrix } from '../api/marketApi.ts'
import { useChartTokens } from '../hooks/useTheme.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import { buildMatrixCsv, triggerCsvDownload } from '../utils/csv.ts'
import {
  formatHeatmapCellText,
  getHeatmapCellTextColor,
  getHeatmapLabelSpec,
  getHeatmapMatrixValues,
  getOrderedTickers,
  hasAnyOffDiagonalValue,
  HeatmapCellCoord,
  HeatmapViewMode,
  moveHeatmapCursor,
} from '../utils/heatmap.ts'
import Card from './Card.tsx'
import Plot, { downloadPlotPng } from './Plot.tsx'

export interface CorrelationHeatmapProps {
  isAnyLoading: boolean
}

export default function CorrelationHeatmap({ isAnyLoading }: CorrelationHeatmapProps) {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const windowDays = useMarketStore((s) => s.window)
  const focusPair = useMarketStore((s) => s.focusPair)
  const setFocusPair = useMarketStore((s) => s.setFocusPair)
  const selectPair = useMarketStore((s) => s.selectPair)
  const clustered = useMarketStore((s) => s.heatmapClustered)
  const setClustered = useMarketStore((s) => s.setHeatmapClustered)
  const viewMode = useMarketStore((s) => s.heatmapViewMode)
  const setViewMode = useMarketStore((s) => s.setHeatmapViewMode)
  const dateRange = useResolvedDateRange()
  const tokens = useChartTokens()

  const { data, isLoading, isPlaceholderData, isError, error, refetch } = useCorrelationMatrix(
    selectedTickers,
    dateRange.start,
    dateRange.end,
    windowDays
  )

  const [isExportingPng, setIsExportingPng] = useState(false)
  const [pngError, setPngError] = useState<string | null>(null)
  const [cursor, setCursor] = useState<HeatmapCellCoord | null>(null)
  const [hasKeyboardFocus, setHasKeyboardFocus] = useState(false)
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 })
  const containerRef = useRef<HTMLDivElement>(null)
  const graphDivRef = useRef<HTMLElement | null>(null)

  const handleGraphDiv = useCallback((div: HTMLElement | null) => {
    graphDivRef.current = div
  }, [])

  const selectAId = useId()
  const selectBId = useId()

  const orderedTickers = useMemo(() => getOrderedTickers(data, clustered), [data, clustered])
  const activeValues = useMemo(() => getHeatmapMatrixValues(data, viewMode), [data, viewMode])
  const hasChangesData = useMemo(
    () => (viewMode === 'change' ? hasAnyOffDiagonalValue(orderedTickers, activeValues) : true),
    [viewMode, orderedTickers, activeValues]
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
    if (!data || orderedTickers.length < 2) return []

    const z: (number | null)[][] = orderedTickers.map((rowTicker) =>
      orderedTickers.map((colTicker) => activeValues[rowTicker]?.[colTicker] ?? null)
    )

    const hoverText: string[][] = orderedTickers.map((rowTicker) =>
      orderedTickers.map((colTicker) => {
        const rho = data.matrix[rowTicker]?.[colTicker]
        const obs = data.observations?.[rowTicker]?.[colTicker] ?? 0
        const delta = data.changes?.[rowTicker]?.[colTicker]
        const rhoStr = rho !== null && rho !== undefined ? rho.toFixed(3) : 'n/a'
        const deltaStr =
          delta !== null && delta !== undefined
            ? `${delta > 0 ? '+' : ''}${delta.toFixed(3)}`
            : 'n/a'
        return `${rowTicker} × ${colTicker}<br>ρ = ${rhoStr}<br>Δ vs prior = ${deltaStr}<br>n = ${obs}`
      })
    )

    const tickText =
      viewMode === 'change'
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
  }, [data, orderedTickers, activeValues, viewMode, tokens, containerSize.width])

  const plotLayout = useMemo(() => {
    if (!data || orderedTickers.length < 2) return {}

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
            text: formatHeatmapCellText(val, viewMode),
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
        tickfont: { size: tickFontSize },
      },
      yaxis: {
        showgrid: false,
        zeroline: false,
        autorange: 'reversed',
        tickfont: { size: tickFontSize },
      },
      annotations,
      shapes,
    }
  }, [
    data,
    orderedTickers,
    activeValues,
    viewMode,
    tokens,
    labelSpec,
    selectedCoord,
    hasKeyboardFocus,
    cursor,
    containerSize.width,
  ])

  const handleExportCsv = () => {
    if (orderedTickers.length < 2) return
    const csv = buildMatrixCsv(orderedTickers, activeValues, viewMode)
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
      const modeSlug = viewMode === 'change' ? 'changes' : 'correlations'
      await downloadPlotPng(
        graphDivRef.current,
        `marketlens-${modeSlug}-${windowDays}d-${dateRange.start}-to-${dateRange.end}`
      )
    } catch (err) {
      const detail = err instanceof Error && err.message ? err.message : 'Unable to generate PNG image.'
      setPngError(detail)
    } finally {
      setIsExportingPng(false)
    }
  }

  const handleHeatmapKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (orderedTickers.length < 2) return
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      setCursor((prev) => moveHeatmapCursor(prev, event.key, orderedTickers.length))
      return
    }
    if ((event.key === 'Enter' || event.key === ' ') && cursor) {
      event.preventDefault()
      const a = orderedTickers[cursor.row]
      const b = orderedTickers[cursor.col]
      if (a && b && a !== b) {
        selectPair({ a, b })
      }
    }
  }

  const handleSelectPairDropdown = (nextA: string, nextB: string) => {
    if (!nextA || !nextB || nextA === nextB) return
    setFocusPair({ a: nextA, b: nextB })
  }

  const missingTickers = isPlaceholderData ? [] : data?.missing ?? []

  let cardStatus: 'ready' | 'loading' | 'empty' | 'error' = 'ready'
  let emptyMessage = 'Add at least 2 assets to compute a correlation matrix.'
  if (selectedTickers.length < 2) {
    cardStatus = 'empty'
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

  const cursorAnnouncement =
    hasKeyboardFocus && cursor && orderedTickers[cursor.row] && orderedTickers[cursor.col]
      ? (() => {
          const a = orderedTickers[cursor.row]
          const b = orderedTickers[cursor.col]
          const val = activeValues[a]?.[b]
          const valLabel =
            val !== null && val !== undefined ? formatHeatmapCellText(val, viewMode) : 'unavailable'
          const metricName = viewMode === 'change' ? 'change versus prior window' : 'correlation'
          return a === b
            ? `${a} diagonal cell. Move to an off-diagonal cell and press Enter to inspect a pair.`
            : `${a} versus ${b}, ${metricName} ${valLabel}. Press Enter to inspect pair.`
        })()
      : ''

  const orderLabel = clustered ? 'Clustered order' : 'Selected order'
  const viewLabel = viewMode === 'change' ? 'Δ vs prior window' : 'Correlation (ρ)'

  return (
    <Card
      title={
        viewMode === 'change'
          ? `Correlation Shift vs Prior ${windowDays}-Day Window`
          : `Rolling ${windowDays}-Day Correlation Matrix`
      }
      subtitle={
        orderedTickers.length >= 2
          ? `${orderLabel} · ${viewLabel} · ${dateRange.start} to ${dateRange.end}${!labelSpec.showLabels ? ' · hover cells for values' : ''}`
          : undefined
      }
      actions={
        cardStatus === 'ready' ? (
          <div className="heatmap-toolbar" role="toolbar" aria-label="Heatmap display and export controls">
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

            <button
              type="button"
              className="btn btn-sm"
              onClick={handleExportCsv}
              disabled={isPlaceholderData}
              aria-label="Export matrix as CSV"
            >
              CSV
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={isExportingPng || isPlaceholderData}
              onClick={() => void handleExportPng()}
              aria-label="Export heatmap as PNG image"
            >
              {isExportingPng ? 'Saving…' : 'PNG'}
            </button>
          </div>
        ) : null
      }
      status={cardStatus}
      loadingMessage="Computing correlation matrix…"
      emptyMessage={emptyMessage}
      errorMessage={error instanceof Error ? error.message : 'Failed to load correlation matrix.'}
      onRetry={() => void refetch()}
      updating={isPlaceholderData}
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

      {missingTickers.length > 0 && (
        <div className="notice-banner" role="status">
          <span className="notice-banner-tag">Missing</span>
          <span>
            No observations in range for{' '}
            <span className="mono">{missingTickers.join(', ')}</span>
            {isAnyLoading ? ' (ingestion still in progress).' : '.'}
          </span>
        </div>
      )}

      {viewMode === 'change' && !hasChangesData && (
        <div className="notice-banner" role="status">
          <span className="notice-banner-tag">Prior Window</span>
          <span>
            Not enough history in the selected date range to compute a preceding {windowDays}-day
            comparison window. Try a longer date range or shorter rolling window.
          </span>
        </div>
      )}

      <div
        ref={containerRef}
        className="heatmap-interactive"
        tabIndex={0}
        role="application"
        aria-label="Correlation matrix heatmap. Use arrow keys to navigate cells and press Enter to select a pair."
        onFocus={() => setHasKeyboardFocus(true)}
        onBlur={() => setHasKeyboardFocus(false)}
        onKeyDown={handleHeatmapKeyDown}
      >
        <Plot
          data={plotData}
          layout={plotLayout}
          className="ml-plot-wrap--heatmap"
          onGraphDiv={handleGraphDiv}
          revision={`${orderedTickers.join(',')}-${viewMode}-${clustered}-${focusPair?.a ?? ''}-${focusPair?.b ?? ''}-${labelSpec.showLabels}-${labelSpec.fontSize}-${hasKeyboardFocus ? `${cursor?.row},${cursor?.col}` : ''}`}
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
      </div>

      <span className="sr-only" aria-live="polite">
        {cursorAnnouncement}
      </span>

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
    </Card>
  )
}
