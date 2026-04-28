import React from 'react'
// @ts-ignore
import createPlotlyComponent from 'react-plotly.js/factory'
// @ts-ignore
import Plotly from 'plotly.js-dist-min'
const Plot = createPlotlyComponent(Plotly)
import { useMarketStore } from '../store/useMarketStore'
import { usePairChart, useCorrelationMatrix } from '../api/marketApi'

export default function PairChart() {
  const { focusPair, dateRange, selectedTickers, window } = useMarketStore()
  const { data, isLoading, isError, refetch } = usePairChart(
    focusPair?.a ?? null,
    focusPair?.b ?? null,
    dateRange.start,
    dateRange.end
  )
  const { data: matrix } = useCorrelationMatrix(
    selectedTickers,
    dateRange.start,
    dateRange.end,
    window
  )

  if (!focusPair) {
    return (
      <div style={styles.center}>
        <span style={{ color: '#4b5563', fontSize: 13, textAlign: 'center', padding: '0 16px' }}>
          Click a cell in the heatmap to explore a pair
        </span>
      </div>
    )
  }

  if (isLoading) {
    return (
      <div style={styles.center}>
        <span style={{ color: '#6b7280', fontSize: 13 }}>Loading price data…</span>
      </div>
    )
  }

  if (isError) {
    return (
      <div style={{ ...styles.center, flexDirection: 'column', gap: 10 }}>
        <span style={{ color: '#ef4444', fontSize: 13 }}>Failed to load chart.</span>
        <button onClick={() => refetch()} style={styles.retryBtn}>Retry</button>
      </div>
    )
  }

  const corr = matrix?.[focusPair.a]?.[focusPair.b]
  const corrLabel = corr !== undefined ? `  ρ = ${corr.toFixed(3)}` : ''

  return (
    <Plot
      data={[
        {
          x: data?.dates ?? [],
          y: data?.a ?? [],
          name: focusPair.a,
          type: 'scatter',
          mode: 'lines',
          line: { color: '#60a5fa', width: 1.5 },
          yaxis: 'y',
          connectgaps: false,
        },
        {
          x: data?.dates ?? [],
          y: data?.b ?? [],
          name: focusPair.b,
          type: 'scatter',
          mode: 'lines',
          line: { color: '#fbbf24', width: 1.5 },
          yaxis: 'y2',
          connectgaps: false,
        },
      ] as any}
      layout={{
        title: {
          text: `${focusPair.a} vs ${focusPair.b}${corrLabel}`,
          font: { size: 12, color: '#9ca3af' },
          x: 0,
          pad: { l: 4 },
        },
        paper_bgcolor: 'transparent',
        plot_bgcolor: 'transparent',
        font: { color: '#9ca3af', size: 11 },
        margin: { l: 48, r: 48, t: 36, b: 32 },
        xaxis: { showgrid: false, color: '#4b5563' },
        yaxis: {
          showgrid: false,
          color: '#60a5fa',
          title: { text: focusPair.a, font: { size: 10 } },
        },
        yaxis2: {
          showgrid: false,
          color: '#fbbf24',
          overlaying: 'y',
          side: 'right',
          title: { text: focusPair.b, font: { size: 10 } },
        },
        legend: { orientation: 'h', y: -0.15, font: { size: 11 } },
        hovermode: 'x unified',
      } as any}
      config={{ responsive: true, displayModeBar: false }}
      style={{ width: '100%', height: '100%' }}
    />
  )
}

const styles: Record<string, React.CSSProperties> = {
  center: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
  },
  retryBtn: {
    padding: '5px 14px',
    background: '#3b82f6',
    border: 'none',
    borderRadius: 6,
    color: '#fff',
    cursor: 'pointer',
    fontSize: 12,
  },
}
