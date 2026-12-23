import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useCorrelationMatrix } from '../api/marketApi.ts'
import { useChartTokens } from '../hooks/useTheme.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import {
  getHeatmapCellTextColor,
  getHeatmapLabelSpec,
  getOrderedTickers,
  HeatmapCellCoord,
  moveHeatmapCursor,
} from '../utils/heatmap.ts'
import Card from './Card.tsx'
import Plot from './Plot.tsx'

export interface CorrelationHeatmapProps {
  isAnyLoading: boolean
}

export default function CorrelationHeatmap({ isAnyLoading }: CorrelationHeatmapProps) {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const windowDays = useMarketStore((s) => s.window)
  const focusPair = useMarketStore((s) => s.focusPair)
  const setFocusPair = useMarketStore((s) => s.setFocusPair)
  const dateRange = useResolvedDateRange()
  const tokens = useChartTokens()

  const { data, isLoading, isError, error, refetch } = useCorrelationMatrix(
    selectedTickers,
    dateRange.start,
    dateRange.end,
    windowDays
  )

  const [cursor, setCursor] = useState<HeatmapCellCoord | null>(null)
  const [hasKeyboardFocus, setHasKeyboardFocus] = useState(false)
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 })
  const containerRef = useRef<HTMLDivElement>(null)

  const selectAId = useId()
  const selectBId = useId()

  const orderedTickers = useMemo(() => getOrderedTickers(data), [data])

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
      orderedTickers.map((colTicker) => data.matrix[rowTicker]?.[colTicker] ?? null)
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
          tickfont: {
            family: tokens.fontMono,
            size: containerSize.width > 0 && containerSize.width < 480 ? 10 : 11,
            color: tokens.textMuted,
          },
        },
      },
    ]
  }, [data, orderedTickers, tokens, containerSize.width])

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
          const val = data.matrix[rowTicker]?.[colTicker] ?? null
          annotations.push({
            x: colTicker,
            y: rowTicker,
            text: val !== null ? val.toFixed(2) : '—',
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
    tokens,
    labelSpec,
    selectedCoord,
    hasKeyboardFocus,
    cursor,
    containerSize.width,
  ])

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
        setFocusPair({ a, b })
      }
    }
  }

  const handleSelectPairDropdown = (nextA: string, nextB: string) => {
    if (!nextA || !nextB || nextA === nextB) return
    setFocusPair({ a: nextA, b: nextB })
  }

  const missingTickers = data?.missing ?? []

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
          const val = data?.matrix?.[a]?.[b]
          const corrLabel = val !== null && val !== undefined ? val.toFixed(2) : 'unavailable'
          return a === b
            ? `${a} diagonal cell (1.00). Move to an off-diagonal cell and press Enter to inspect a pair.`
            : `${a} versus ${b}, correlation ${corrLabel}. Press Enter to inspect pair.`
        })()
      : ''

  return (
    <Card
      title={`Rolling ${windowDays}-Day Correlation Matrix`}
      subtitle={
        orderedTickers.length >= 2
          ? `Clustered order · ${dateRange.start} to ${dateRange.end}${!labelSpec.showLabels ? ' · hover cells for values' : ''}`
          : undefined
      }
      status={cardStatus}
      loadingMessage="Computing correlation matrix…"
      emptyMessage={emptyMessage}
      errorMessage={error instanceof Error ? error.message : 'Failed to load correlation matrix.'}
      onRetry={() => void refetch()}
    >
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
          revision={`${orderedTickers.join(',')}-${focusPair?.a ?? ''}-${focusPair?.b ?? ''}-${labelSpec.showLabels}-${labelSpec.fontSize}-${hasKeyboardFocus ? `${cursor?.row},${cursor?.col}` : ''}`}
          onClick={(event) => {
            const pt = (event as { points?: Array<{ x?: unknown; y?: unknown }> })?.points?.[0]
            if (
              pt &&
              typeof pt.x === 'string' &&
              typeof pt.y === 'string' &&
              pt.x !== pt.y
            ) {
              setFocusPair({ a: pt.y, b: pt.x })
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
        </div>
      </div>
    </Card>
  )
}
