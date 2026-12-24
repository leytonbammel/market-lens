import React, { Component, Suspense, lazy, useEffect, useId, useMemo, useRef } from 'react'
import { useIsPrinting } from '../hooks/useIsPrinting.ts'
import { ChartTokens, useChartTokens } from '../hooks/useTheme.ts'

const LazyPlotlyChart = lazy(() => import('./PlotlyChart.tsx'))

interface PlotErrorBoundaryProps {
  children: React.ReactNode
}

interface PlotErrorBoundaryState {
  hasError: boolean
}

class PlotErrorBoundary extends Component<PlotErrorBoundaryProps, PlotErrorBoundaryState> {
  state: PlotErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): PlotErrorBoundaryState {
    return { hasError: true }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="ml-plot-error" role="alert">
          <span className="card-state-badge">
            <span className="status-dot status-dot--critical" aria-hidden="true" />
            Error
          </span>
          <span>Chart failed to load</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => window.location.reload()}
          >
            Reload page
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

export async function downloadPlotPng(
  graphDiv: HTMLElement,
  filename: string,
  dimensions?: { width?: number; height?: number }
): Promise<void> {
  // @ts-ignore plotly.js-dist-min has no bundled TS declarations
  const { default: Plotly } = await import('plotly.js-dist-min')
  const rect = graphDiv.getBoundingClientRect()
  const width = Math.max(640, Math.round(dimensions?.width ?? rect.width))
  const height = Math.max(480, Math.round(dimensions?.height ?? rect.height))
  await Plotly.downloadImage(graphDiv, {
    format: 'png',
    filename,
    width,
    height,
    scale: 2,
  })
}

/** Fits inside a card on A4 and Letter paper; a chart cannot measure the page before it prints. */
const PRINT_CHART_WIDTH = 640

const EMPTY_LAYOUT: Record<string, unknown> = {}
const DEFAULT_PLOT_CONFIG: Record<string, unknown> = {
  responsive: true,
  displayModeBar: false,
}

export interface PlotProps {
  data: Record<string, unknown>[]
  layout?: Record<string, unknown>
  config?: Record<string, unknown>
  className?: string
  ariaLabel?: string
  ariaDescription?: string
  decorative?: boolean
  onClick?: (event: unknown) => void
  onGraphDiv?: (div: HTMLElement | null) => void
  revision?: string | number
}

function mergeAxisDefaults(
  axis: Record<string, unknown> | undefined,
  tokens: ChartTokens
): Record<string, unknown> | undefined {
  if (!axis) return undefined
  return {
    gridcolor: tokens.grid,
    gridwidth: 1,
    linecolor: tokens.axis,
    zerolinecolor: tokens.axis,
    tickfont: {
      family: tokens.fontMono,
      size: 11,
      color: tokens.textMuted,
      ...(typeof axis.tickfont === 'object' && axis.tickfont !== null
        ? (axis.tickfont as Record<string, unknown>)
        : {}),
    },
    ...axis,
  }
}

export default function Plot({
  data,
  layout = EMPTY_LAYOUT,
  config,
  className,
  ariaLabel,
  ariaDescription,
  decorative = false,
  onClick,
  onGraphDiv,
  revision,
}: PlotProps) {
  const tokens = useChartTokens()
  const isPrinting = useIsPrinting()
  const dataRevisionRef = useRef(0)
  const descId = useId()

  const dataRevision = useMemo(() => {
    dataRevisionRef.current += 1
    return dataRevisionRef.current
  }, [data, layout, tokens, revision, isPrinting])

  useEffect(() => {
    return () => {
      onGraphDiv?.(null)
    }
  }, [onGraphDiv])

  const mergedLayout = useMemo(() => {
    const baseFont =
      typeof layout.font === 'object' && layout.font !== null
        ? (layout.font as Record<string, unknown>)
        : {}
    const baseHoverlabel =
      typeof layout.hoverlabel === 'object' && layout.hoverlabel !== null
        ? (layout.hoverlabel as Record<string, unknown>)
        : {}

    const nextLayout: Record<string, unknown> = {
      autosize: true,
      paper_bgcolor: tokens.surface,
      plot_bgcolor: tokens.surface,
      uirevision: revision !== undefined ? String(revision) : 'preserve',
      ...layout,
      font: {
        family: tokens.fontSans,
        color: tokens.textMuted,
        size: 12,
        ...baseFont,
      },
      hoverlabel: {
        bgcolor: tokens.raised,
        bordercolor: tokens.border,
        font: {
          family: tokens.fontMono,
          color: tokens.textPrimary,
          size: 12,
        },
        ...baseHoverlabel,
      },
      datarevision: dataRevision,
    }

    if (layout.xaxis && typeof layout.xaxis === 'object') {
      nextLayout.xaxis = mergeAxisDefaults(layout.xaxis as Record<string, unknown>, tokens)
    }
    if (layout.yaxis && typeof layout.yaxis === 'object') {
      nextLayout.yaxis = mergeAxisDefaults(layout.yaxis as Record<string, unknown>, tokens)
    }
    if (layout.yaxis2 && typeof layout.yaxis2 === 'object') {
      nextLayout.yaxis2 = mergeAxisDefaults(layout.yaxis2 as Record<string, unknown>, tokens)
    }

    if (isPrinting) {
      nextLayout.autosize = false
      nextLayout.width = PRINT_CHART_WIDTH
    }

    return nextLayout
  }, [layout, tokens, dataRevision, revision, isPrinting])

  const mergedConfig = useMemo(
    () => (config ? { ...DEFAULT_PLOT_CONFIG, ...config } : DEFAULT_PLOT_CONFIG),
    [config]
  )

  const hasAccessibleImage = Boolean(ariaLabel || ariaDescription)
  const hideSvgTree = hasAccessibleImage || decorative

  return (
    <div className={className ? `ml-plot-wrap ${className}` : 'ml-plot-wrap'}>
      <PlotErrorBoundary>
        <Suspense
          fallback={
            <div className="ml-plot-loading" role="status" aria-live="polite">
              Loading chart…
            </div>
          }
        >
          {/* Only the chart is an image: its children are hidden from screen readers. */}
          <div
            className="ml-plot-inner"
            role={hasAccessibleImage ? 'img' : undefined}
            aria-label={ariaLabel}
            aria-describedby={ariaDescription ? descId : undefined}
          >
            {ariaDescription ? (
              <span id={descId} className="sr-only">
                {ariaDescription}
              </span>
            ) : null}
            <div className="ml-plot-inner" aria-hidden={hideSvgTree || undefined}>
              <LazyPlotlyChart
                data={data}
                layout={mergedLayout}
                config={mergedConfig}
                useResizeHandler={true}
                className="ml-plot"
                onClick={onClick}
                onInitialized={(_figure: unknown, graphDiv: HTMLElement) => {
                  onGraphDiv?.(graphDiv)
                }}
                onUpdate={(_figure: unknown, graphDiv: HTMLElement) => {
                  onGraphDiv?.(graphDiv)
                }}
              />
            </div>
          </div>
        </Suspense>
      </PlotErrorBoundary>
    </div>
  )
}
