import React, { useEffect, useId, useMemo, useState } from 'react'
import type { BacktestSuccessResponse, TradeRow } from '../../api/backtestApi.ts'
import { useAssetPriceForRun } from '../../api/marketApi.ts'
import { useChartTokens } from '../../hooks/useTheme.ts'
import { escapePlotlyText } from '../../utils/backtest/plotlyText.ts'
import {
  buildPositionMarksAndSpans,
  buildSpanPolygonCoords,
  buildSpanStripCoords,
  computeLocalPriceRange,
  computeTradeZoomRange,
  countSpansInWindow,
  describePricePositionsChart,
  reconstructAssetPrices,
  shouldDefaultLogScale,
} from '../../utils/backtest/pricePositions.ts'
import Plot from '../Plot.tsx'

export interface PricePositionsChartProps {
  result: BacktestSuccessResponse
  baseCurrency: string | null
  selectedAsset: string
  onSelectAsset: (ticker: string) => void
  zoomedTrade: TradeRow | null
  onClearZoom: () => void
  onBackToTrades?: (() => void) | null
}

const DENSE_SPAN_THRESHOLD = 15

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace('#', '')
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16)
    const g = parseInt(clean[1] + clean[1], 16)
    const b = parseInt(clean[2] + clean[2], 16)
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`
    }
  } else if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16)
    const g = parseInt(clean.slice(2, 4), 16)
    const b = parseInt(clean.slice(4, 6), 16)
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`
    }
  }
  return `rgba(51, 140, 237, ${alpha})`
}

export default function PricePositionsChart({
  result,
  baseCurrency,
  selectedAsset,
  onSelectAsset,
  zoomedTrade,
  onClearZoom,
  onBackToTrades = null,
}: PricePositionsChartProps) {
  const selectId = useId()
  const weightToggleId = useId()
  const logToggleId = useId()
  const tokens = useChartTokens()
  const [showWeight, setShowWeight] = useState(true)
  const [logScaleOverride, setLogScaleOverride] = useState<boolean | null>(null)

  const assetOptions = useMemo(() => {
    const set = new Set<string>(result.tickers)
    for (const a of result.assets) set.add(a.ticker)
    return Array.from(set)
  }, [result.tickers, result.assets])

  const activeTicker = assetOptions.includes(selectedAsset)
    ? selectedAsset
    : (assetOptions[0] ?? '')

  // Reset user log-scale override when switching asset or run
  useEffect(() => {
    setLogScaleOverride(null)
  }, [activeTicker, result])

  const assetTrades = useMemo(
    () => result.trades.filter((t) => t.ticker === activeTicker),
    [result.trades, activeTicker]
  )

  const priceQuery = useAssetPriceForRun(
    activeTicker || null,
    result.start,
    result.end,
    baseCurrency
  )

  const reconstructed = useMemo(
    () =>
      reconstructAssetPrices(
        priceQuery.data?.series,
        priceQuery.data?.statLast,
        assetTrades
      ),
    [priceQuery.data, assetTrades]
  )

  const defaultLogScale = useMemo(
    () => shouldDefaultLogScale(reconstructed.prices),
    [reconstructed.prices]
  )
  const canUseLogScale = useMemo(
    () => reconstructed.prices.some((v) => v !== null && Number.isFinite(v) && v > 0),
    [reconstructed.prices]
  )
  const useLogScale = canUseLogScale && (logScaleOverride ?? defaultLogScale)

  // Unconverted prices (e.g. indices/rates) have currency === null; never label them with baseCurrency.
  // Trade PnL always uses the run's baseCurrency (matching the Trades table).
  const priceCurrency = priceQuery.data?.currency ?? null

  const marksAndSpans = useMemo(
    () =>
      buildPositionMarksAndSpans(
        result.trades,
        activeTicker,
        result.end,
        baseCurrency,
        priceCurrency,
        result.bust
      ),
    [result.trades, activeTicker, result.end, baseCurrency, priceCurrency, result.bust]
  )

  const weightSeries = result.weights[activeTicker]
  const hasWeightSeries = Boolean(weightSeries && weightSeries.length === result.dates.length)
  const weightVisible = showWeight && hasWeightSeries

  const activeZoom =
    zoomedTrade && zoomedTrade.ticker === activeTicker ? zoomedTrade : null

  const zoomWindow = useMemo(
    () =>
      activeZoom ? computeTradeZoomRange(activeZoom, result.start, result.end) : null,
    [activeZoom, result.start, result.end]
  )

  const fullPriceRange = useMemo(
    () =>
      computeLocalPriceRange(
        reconstructed.dates,
        reconstructed.prices,
        undefined,
        undefined,
        activeZoom,
        useLogScale
      ),
    [reconstructed.dates, reconstructed.prices, activeZoom, useLogScale]
  )

  const visiblePriceRange = useMemo(
    () =>
      zoomWindow
        ? computeLocalPriceRange(
            reconstructed.dates,
            reconstructed.prices,
            zoomWindow.start,
            zoomWindow.end,
            activeZoom,
            useLogScale
          )
        : fullPriceRange,
    [reconstructed.dates, reconstructed.prices, zoomWindow, activeZoom, fullPriceRange, useLogScale]
  )

  const spansInView = useMemo(
    () =>
      countSpansInWindow(marksAndSpans.longSpans, zoomWindow?.start, zoomWindow?.end) +
      countSpansInWindow(marksAndSpans.shortSpans, zoomWindow?.start, zoomWindow?.end),
    [marksAndSpans.longSpans, marksAndSpans.shortSpans, zoomWindow]
  )
  const isDenseSpans = spansInView > DENSE_SPAN_THRESHOLD

  const traces = useMemo(() => {
    const list: Record<string, unknown>[] = []
    const spanBounds = fullPriceRange ?? (useLogScale ? [1, 10] : [0, 1])
    const stripRange = visiblePriceRange ?? spanBounds

    // Bottom indicator strip y-levels so long (solid) vs short (dotted) stay distinguishable without colour
    const longStripY = useLogScale
      ? Math.pow(10, Math.log10(stripRange[0]) + (Math.log10(stripRange[1]) - Math.log10(stripRange[0])) * 0.02)
      : stripRange[0] + (stripRange[1] - stripRange[0]) * 0.02
    const shortStripY = useLogScale
      ? Math.pow(10, Math.log10(stripRange[0]) + (Math.log10(stripRange[1]) - Math.log10(stripRange[0])) * 0.045)
      : stripRange[0] + (stripRange[1] - stripRange[0]) * 0.045

    if (marksAndSpans.longSpans.length > 0) {
      const coords = buildSpanPolygonCoords(marksAndSpans.longSpans, spanBounds[0], spanBounds[1])
      list.push({
        type: 'scatter',
        mode: 'lines',
        name: isDenseSpans ? 'Long held (solid strip)' : 'Long held (solid border)',
        x: coords.x,
        y: coords.y,
        fill: 'toself',
        fillcolor: hexToRgba(tokens.statusGood, 0.12),
        line: isDenseSpans
          ? { color: 'transparent', width: 0 }
          : { color: tokens.statusGood, width: 1.2, dash: 'solid' },
        hoverinfo: 'skip',
        xaxis: 'x',
        yaxis: 'y',
      })
      if (isDenseSpans) {
        const strip = buildSpanStripCoords(marksAndSpans.longSpans, longStripY)
        list.push({
          type: 'scatter',
          mode: 'lines',
          name: 'Long strip',
          showlegend: false,
          x: strip.x,
          y: strip.y,
          line: { color: tokens.statusGood, width: 3, dash: 'solid' },
          hoverinfo: 'skip',
          xaxis: 'x',
          yaxis: 'y',
        })
      }
    }

    if (marksAndSpans.shortSpans.length > 0) {
      const coords = buildSpanPolygonCoords(marksAndSpans.shortSpans, spanBounds[0], spanBounds[1])
      list.push({
        type: 'scatter',
        mode: 'lines',
        name: isDenseSpans ? 'Short held (dotted strip)' : 'Short held (dashed border)',
        x: coords.x,
        y: coords.y,
        fill: 'toself',
        fillcolor: hexToRgba(tokens.statusCritical, 0.12),
        line: isDenseSpans
          ? { color: 'transparent', width: 0 }
          : { color: tokens.statusCritical, width: 1.2, dash: 'dash' },
        hoverinfo: 'skip',
        xaxis: 'x',
        yaxis: 'y',
      })
      if (isDenseSpans) {
        const strip = buildSpanStripCoords(marksAndSpans.shortSpans, shortStripY)
        list.push({
          type: 'scatter',
          mode: 'lines',
          name: 'Short strip',
          showlegend: false,
          x: strip.x,
          y: strip.y,
          line: { color: tokens.statusCritical, width: 3, dash: 'dot' },
          hoverinfo: 'skip',
          xaxis: 'x',
          yaxis: 'y',
        })
      }
    }

    const safeTicker = escapePlotlyText(activeTicker)
    list.push({
      type: 'scatter',
      mode: 'lines',
      name: safeTicker,
      x: reconstructed.dates,
      y: reconstructed.prices,
      line: { color: tokens.series[0], width: 2 },
      hovertemplate: `%{x}<br>${safeTicker}: %{y:.5~g}<extra></extra>`,
      xaxis: 'x',
      yaxis: 'y',
    })

    if (marksAndSpans.longEntries.x.length > 0) {
      list.push({
        type: 'scatter',
        mode: 'markers',
        name: 'Long entry (▲)',
        x: marksAndSpans.longEntries.x,
        y: marksAndSpans.longEntries.y,
        text: marksAndSpans.longEntries.text,
        hovertemplate: '%{text}<extra></extra>',
        marker: {
          symbol: 'triangle-up',
          size: 10,
          color: tokens.statusGood,
          line: { color: tokens.surface, width: 1.2 },
        },
        xaxis: 'x',
        yaxis: 'y',
      })
    }

    if (marksAndSpans.longExits.x.length > 0) {
      list.push({
        type: 'scatter',
        mode: 'markers',
        name: 'Long exit (▼)',
        x: marksAndSpans.longExits.x,
        y: marksAndSpans.longExits.y,
        text: marksAndSpans.longExits.text,
        hovertemplate: '%{text}<extra></extra>',
        marker: {
          symbol: 'triangle-down',
          size: 10,
          color: tokens.accent,
          line: { color: tokens.surface, width: 1.2 },
        },
        xaxis: 'x',
        yaxis: 'y',
      })
    }

    if (marksAndSpans.shortEntries.x.length > 0) {
      list.push({
        type: 'scatter',
        mode: 'markers',
        name: 'Short entry (◆)',
        x: marksAndSpans.shortEntries.x,
        y: marksAndSpans.shortEntries.y,
        text: marksAndSpans.shortEntries.text,
        hovertemplate: '%{text}<extra></extra>',
        marker: {
          symbol: 'diamond',
          size: 9,
          color: tokens.statusCritical,
          line: { color: tokens.surface, width: 1.2 },
        },
        xaxis: 'x',
        yaxis: 'y',
      })
    }

    if (marksAndSpans.shortExits.x.length > 0) {
      list.push({
        type: 'scatter',
        mode: 'markers',
        name: 'Short exit (✕)',
        x: marksAndSpans.shortExits.x,
        y: marksAndSpans.shortExits.y,
        text: marksAndSpans.shortExits.text,
        hovertemplate: '%{text}<extra></extra>',
        marker: {
          symbol: 'x',
          size: 9,
          color: tokens.statusWarning,
          line: { color: tokens.statusWarning, width: 1.5 },
        },
        xaxis: 'x',
        yaxis: 'y',
      })
    }

    if (weightVisible && weightSeries) {
      list.push({
        type: 'scatter',
        mode: 'lines',
        name: 'Weight (%)',
        x: result.dates,
        y: weightSeries.map((w) => Number((w * 100).toFixed(2))),
        fill: 'tozeroy',
        fillcolor: hexToRgba(tokens.series[1], 0.16),
        line: { color: tokens.series[1], width: 1.5, shape: 'hv' },
        hovertemplate: `%{x}<br>${safeTicker} weight: %{y:.1f}%<extra></extra>`,
        xaxis: 'x',
        yaxis: 'y2',
      })
    }

    return list
  }, [
    fullPriceRange,
    visiblePriceRange,
    useLogScale,
    isDenseSpans,
    marksAndSpans,
    tokens,
    activeTicker,
    reconstructed,
    weightVisible,
    weightSeries,
    result.dates,
  ])

  const layout = useMemo(() => {
    const yTitle = reconstructed.isRebased
      ? 'Price (rebased = 100)'
      : priceCurrency
        ? `Price (${escapePlotlyText(priceCurrency)})`
        : 'Price'

    const yRange =
      visiblePriceRange && useLogScale
        ? [Math.log10(visiblePriceRange[0]), Math.log10(visiblePriceRange[1])]
        : visiblePriceRange

    const baseLayout: Record<string, unknown> = {
      margin: { l: 56, r: 16, t: 16, b: 36 },
      hovermode: 'closest',
      showlegend: true,
      legend: { orientation: 'h', yanchor: 'bottom', y: 1.02, xanchor: 'left', x: 0 },
      xaxis: {
        showgrid: true,
        zeroline: false,
        ...(zoomWindow ? { range: [zoomWindow.start, zoomWindow.end] } : {}),
      },
      yaxis: {
        title: { text: yTitle, font: { size: 11, color: tokens.textMuted } },
        type: useLogScale ? 'log' : 'linear',
        domain: weightVisible ? [0.3, 1] : [0, 1],
        showgrid: true,
        zeroline: false,
        ...(yRange ? { range: yRange } : {}),
      },
    }

    if (weightVisible) {
      baseLayout.yaxis2 = {
        title: { text: 'Weight (%)', font: { size: 11, color: tokens.textMuted } },
        domain: [0, 0.22],
        showgrid: true,
        zeroline: true,
        zerolinecolor: tokens.axis,
      }
    }

    return baseLayout
  }, [
    reconstructed.isRebased,
    priceCurrency,
    useLogScale,
    zoomWindow,
    tokens,
    weightVisible,
    visiblePriceRange,
  ])

  const chartDescription = useMemo(
    () =>
      describePricePositionsChart(
        activeTicker,
        result.start,
        result.end,
        assetTrades,
        activeZoom,
        result.bust
      ),
    [activeTicker, result.start, result.end, assetTrades, activeZoom, result.bust]
  )

  if (assetOptions.length === 0) {
    return null
  }

  const zoomEndLabel = activeZoom
    ? activeZoom.exit ??
      (result.bust ? 'Still open when the account was wiped out' : 'Still open')
    : ''

  return (
    <div className="bt-price-positions">
      <div className="bt-pp-toolbar">
        <div className="bt-pp-controls">
          <label htmlFor={selectId} className="bt-pp-label">
            Price and positions
          </label>
          <select
            id={selectId}
            className="bt-select bt-pp-select"
            value={activeTicker}
            onChange={(e) => {
              onSelectAsset(e.target.value)
              onClearZoom()
            }}
          >
            {assetOptions.map((ticker) => (
              <option key={ticker} value={ticker}>
                {ticker}
              </option>
            ))}
          </select>

          {hasWeightSeries ? (
            <label htmlFor={weightToggleId} className="bt-pp-toggle">
              <input
                id={weightToggleId}
                type="checkbox"
                checked={showWeight}
                onChange={(e) => setShowWeight(e.target.checked)}
              />
              <span>Weight panel</span>
            </label>
          ) : null}

          {canUseLogScale ? (
            <label htmlFor={logToggleId} className="bt-pp-toggle">
              <input
                id={logToggleId}
                type="checkbox"
                checked={useLogScale}
                onChange={(e) => setLogScaleOverride(e.target.checked)}
              />
              <span>Log scale</span>
            </label>
          ) : null}
        </div>

        {activeZoom || onBackToTrades ? (
          <div className="bt-pp-zoom-bar" role="status">
            {activeZoom ? (
              <>
                <span className="bt-pp-zoom-text mono">
                  Zoomed: {activeZoom.side} {activeZoom.entry} → {zoomEndLabel}
                </span>
                <button type="button" className="btn btn-sm" onClick={onClearZoom}>
                  Reset zoom
                </button>
              </>
            ) : null}
            {onBackToTrades ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onBackToTrades}>
                Back to trades
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {priceQuery.isLoading ? (
        <div className="bt-pp-state" role="status">
          Loading {activeTicker} prices for {result.start} to {result.end}…
        </div>
      ) : priceQuery.isError ? (
        <div className="bt-pp-state bt-pp-state--error" role="alert">
          <span>
            Could not load price history for {activeTicker}:{' '}
            {priceQuery.error instanceof Error ? priceQuery.error.message : 'Request failed'}.
          </span>
          <button type="button" className="btn btn-sm" onClick={() => void priceQuery.refetch()}>
            Retry
          </button>
        </div>
      ) : reconstructed.dates.length === 0 ? (
        <div className="bt-pp-state">
          No price series available for {activeTicker} over {result.start} to {result.end}.
        </div>
      ) : (
        <>
          <Plot
            data={traces}
            layout={layout}
            className={weightVisible ? 'bt-pp-plot is-tall' : 'bt-pp-plot'}
            ariaLabel={chartDescription}
            revision={`${activeTicker}-${result.start}-${result.end}-${baseCurrency ?? 'native'}-${activeZoom?.entry ?? 'full'}-${weightVisible ? 'w' : 'nw'}-${useLogScale ? 'log' : 'lin'}`}
          />
          <p className="bt-footnote">
            {chartDescription} Hover any mark for date, price, reason, and result; see the Trades
            tab for the full table.
          </p>
        </>
      )}
    </div>
  )
}
