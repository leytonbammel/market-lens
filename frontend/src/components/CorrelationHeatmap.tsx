import React from 'react'
// @ts-ignore
import createPlotlyComponent from 'react-plotly.js/factory'
// @ts-ignore
import Plotly from 'plotly.js-dist-min'
const Plot = createPlotlyComponent(Plotly)
import { useMarketStore } from '../store/useMarketStore'
import { useCorrelationMatrix } from '../api/marketApi'

export default function CorrelationHeatmap() {
  const { selectedTickers, dateRange, window, setFocusPair } = useMarketStore()
  const { data: matrix, isLoading, isError, refetch } = useCorrelationMatrix(
    selectedTickers,
    dateRange.start,
    dateRange.end,
    window
  )

  if (selectedTickers.length < 2) {
    return <Placeholder text="Add at least 2 assets to see the correlation heatmap." />
  }

  if (isLoading) {
    return <Skeleton />
  }

  if (isError || !matrix) {
    return (
      <ErrorState message="Failed to load correlation matrix." onRetry={() => refetch()} />
    )
  }

  const tickers = selectedTickers.filter((t) => matrix[t])
  if (tickers.length < 2) {
    return <Placeholder text="Waiting for data to load — this may take a moment on first run." />
  }

  const z = tickers.map((row) => tickers.map((col) => matrix[row]?.[col] ?? null))
  const textAnnotations = z.map((row) =>
    row.map((v) => (v !== null ? v.toFixed(2) : ''))
  )

  return (
    <Plot
      data={[
        {
          type: 'heatmap',
          x: tickers,
          y: tickers,
          z,
          text: textAnnotations,
          texttemplate: '%{text}',
          textfont: { size: 11, color: '#111' },
          colorscale: 'RdBu',
          zmin: -1,
          zmax: 1,
          reversescale: true,
          hovertemplate: '%{y} × %{x}<br>ρ = %{z:.3f}<extra></extra>',
          showscale: true,
          colorbar: {
            thickness: 12,
            tickfont: { color: '#9ca3af', size: 11 },
            tickvals: [-1, -0.5, 0, 0.5, 1],
          },
        } as any,
      ]}
      layout={{
        paper_bgcolor: 'transparent',
        plot_bgcolor: 'transparent',
        font: { color: '#e6e8ed', size: 12 },
        margin: { l: 80, r: 60, t: 40, b: 80 },
        title: {
          text: `Rolling ${window}-Day Correlation Matrix`,
          font: { size: 13, color: '#9ca3af' },
          x: 0,
        },
        xaxis: { showgrid: false, tickangle: -30 },
        yaxis: { showgrid: false },
      } as any}
      config={{ responsive: true, displayModeBar: false }}
      style={{ width: '100%', height: '100%' }}
      onClick={(event: any) => {
        const pt = event?.points?.[0]
        if (pt && pt.x && pt.y && pt.x !== pt.y) {
          setFocusPair({ a: pt.y as string, b: pt.x as string })
        }
      }}
    />
  )
}

function Placeholder({ text }: { text: string }) {
  return (
    <div style={styles.center}>
      <span style={{ color: '#4b5563', fontSize: 14, textAlign: 'center', maxWidth: 300 }}>{text}</span>
    </div>
  )
}

function Skeleton() {
  return (
    <div style={{ ...styles.center, flexDirection: 'column', gap: 8 }}>
      <div style={styles.pulse} />
      <span style={{ color: '#4b5563', fontSize: 13 }}>Computing correlations…</span>
    </div>
  )
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div style={{ ...styles.center, flexDirection: 'column', gap: 12 }}>
      <span style={{ color: '#ef4444', fontSize: 14 }}>{message}</span>
      <button onClick={onRetry} style={styles.retryBtn}>Retry</button>
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  center: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
    width: '100%',
  },
  pulse: {
    width: 200,
    height: 200,
    borderRadius: 4,
    background: '#1e2130',
    animation: 'pulse 1.5s ease-in-out infinite',
  },
  retryBtn: {
    padding: '6px 16px',
    background: '#3b82f6',
    border: 'none',
    borderRadius: 6,
    color: '#fff',
    cursor: 'pointer',
    fontSize: 13,
  },
}
