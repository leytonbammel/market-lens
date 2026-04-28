import React from 'react'
// @ts-ignore
import createPlotlyComponent from 'react-plotly.js/factory'
// @ts-ignore
import Plotly from 'plotly.js-dist-min'
const Plot = createPlotlyComponent(Plotly)
import { useMarketStore } from '../store/useMarketStore'
import { useCCF } from '../api/marketApi'

export default function CCFChart() {
  const { focusPair, dateRange } = useMarketStore()
  const { data, isLoading, isError, refetch } = useCCF(
    focusPair?.a ?? null,
    focusPair?.b ?? null,
    dateRange.start,
    dateRange.end
  )

  if (!focusPair) return null

  if (isLoading) {
    return (
      <div style={styles.center}>
        <span style={{ color: '#6b7280', fontSize: 13 }}>Computing CCF…</span>
      </div>
    )
  }

  if (isError) {
    return (
      <div style={{ ...styles.center, flexDirection: 'column', gap: 10 }}>
        <span style={{ color: '#ef4444', fontSize: 13 }}>Failed to load CCF.</span>
        <button onClick={() => refetch()} style={styles.retryBtn}>Retry</button>
      </div>
    )
  }

  const lags = data?.lags ?? []
  const n = data?.n ?? lags.length
  const bound = n > 0 ? 1.96 / Math.sqrt(n) : 0.2

  const lagValues = lags.map((p) => p.lag)
  const corrValues = lags.map((p) => p.corr)
  const barColors = corrValues.map((c) => (c >= 0 ? '#10b981' : '#ef4444'))

  const xMin = lagValues.length > 0 ? Math.min(...lagValues) : -30
  const xMax = lagValues.length > 0 ? Math.max(...lagValues) : 30

  return (
    <Plot
      data={[
        {
          type: 'bar',
          x: lagValues,
          y: corrValues,
          marker: { color: barColors, opacity: 0.85 },
          name: 'CCF',
          hovertemplate: 'Lag %{x}<br>ρ = %{y:.3f}<extra></extra>',
        },
        {
          type: 'scatter',
          x: [xMin, xMax],
          y: [bound, bound],
          mode: 'lines',
          line: { color: '#6b7280', dash: 'dash', width: 1 },
          showlegend: false,
          hoverinfo: 'skip',
        },
        {
          type: 'scatter',
          x: [xMin, xMax],
          y: [-bound, -bound],
          mode: 'lines',
          line: { color: '#6b7280', dash: 'dash', width: 1 },
          showlegend: false,
          hoverinfo: 'skip',
        },
      ] as any}
      layout={{
        title: {
          text: `Cross-Correlation: ${focusPair.a} × ${focusPair.b}`,
          font: { size: 12, color: '#9ca3af' },
          x: 0,
        },
        paper_bgcolor: 'transparent',
        plot_bgcolor: 'transparent',
        font: { color: '#9ca3af', size: 11 },
        margin: { l: 44, r: 20, t: 36, b: 40 },
        xaxis: {
          title: { text: 'Lag (days)', font: { size: 10 } },
          showgrid: false,
          color: '#4b5563',
          zeroline: false,
        },
        yaxis: {
          showgrid: false,
          zeroline: true,
          zerolinecolor: '#374151',
          zerolinewidth: 1,
        },
        bargap: 0.2,
        annotations: [
          {
            x: xMax,
            y: bound + 0.02,
            xanchor: 'right',
            yanchor: 'bottom',
            text: `positive lags = ${focusPair.a} leads ${focusPair.b}`,
            showarrow: false,
            font: { size: 9, color: '#6b7280' },
          },
        ],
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
