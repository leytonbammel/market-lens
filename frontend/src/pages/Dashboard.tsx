import React from 'react'
import AssetSearch from '../components/AssetSearch'
import CorrelationHeatmap from '../components/CorrelationHeatmap'
import PairChart from '../components/PairChart'
import CCFChart from '../components/CCFChart'
import DateRangePicker from '../components/DateRangePicker'
import WindowSelector from '../components/WindowSelector'
import { useMarketStore } from '../store/useMarketStore'
import { useCointegration } from '../api/marketApi'

const DEFAULT_PRESET: Array<{ ticker: string; name: string }> = [
  { ticker: 'SPY',      name: 'SPDR S&P 500 ETF Trust' },
  { ticker: 'GLD',      name: 'SPDR Gold Shares' },
  { ticker: 'TLT',      name: 'iShares 20+ Year Treasury Bond ETF' },
  { ticker: 'BTC-USD',  name: 'Bitcoin USD' },
  { ticker: 'DX-Y.NYB', name: 'US Dollar Index' },
  { ticker: 'CL=F',     name: 'Crude Oil Futures' },
]

function CointegrationCard() {
  const { focusPair, dateRange } = useMarketStore()
  const { data, isLoading } = useCointegration(
    focusPair?.a ?? null,
    focusPair?.b ?? null,
    dateRange.start,
    dateRange.end
  )

  if (!focusPair) return null

  return (
    <div style={styles.card}>
      <div style={styles.cardLabel}>Cointegration Test</div>
      {isLoading ? (
        <span style={{ color: '#4b5563', fontSize: 13 }}>Running test…</span>
      ) : data ? (
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
            <span
              style={{
                padding: '3px 10px',
                borderRadius: 4,
                background: data.is_cointegrated ? '#064e3b' : '#450a0a',
                color: data.is_cointegrated ? '#6ee7b7' : '#fca5a5',
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
              }}
            >
              {data.is_cointegrated ? 'Cointegrated' : 'Not Cointegrated'}
            </span>
            <span style={{ fontSize: 12, color: '#6b7280' }}>p = {data.p_value}</span>
          </div>
          <p style={{ fontSize: 12, color: '#9ca3af', lineHeight: 1.6 }}>
            {data.interpretation}
          </p>
        </div>
      ) : null}
    </div>
  )
}

function TickerChip({ ticker }: { ticker: string }) {
  const removeTicker = useMarketStore((s) => s.removeTicker)
  const name = useMarketStore((s) => s.tickerNames[ticker])
  const [hovered, setHovered] = React.useState(false)

  return (
    <span
      style={{ ...styles.chip, position: 'relative' }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <span style={{ fontFamily: 'monospace', fontSize: 12 }}>{ticker}</span>
      <button
        onClick={() => removeTicker(ticker)}
        title={`Remove ${ticker}`}
        style={styles.chipX}
      >
        ×
      </button>
      {hovered && name && (
        <span style={styles.tooltip}>{name}</span>
      )}
    </span>
  )
}

export default function Dashboard() {
  const { selectedTickers, addTicker, dateRange } = useMarketStore()

  async function loadPreset() {
    for (const { ticker, name } of DEFAULT_PRESET) addTicker(ticker, name)
    try {
      await fetch('/api/assets/load', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tickers: DEFAULT_PRESET.map((p) => p.ticker), start: dateRange.start, end: dateRange.end }),
      })
    } catch {
      // non-blocking
    }
  }

  return (
    <div style={styles.root}>
      {/* ── Top bar ── */}
      <header style={styles.topBar}>
        <span style={styles.logo}>MarketLens</span>
        <div style={styles.controls}>
          <AssetSearch />
          <DateRangePicker />
          <WindowSelector />
          <button onClick={loadPreset} style={styles.presetBtn} title="Load SPY, GLD, TLT, BTC-USD, DXY, CL">
            Load Preset
          </button>
        </div>
      </header>

      {/* ── Ticker chips ── */}
      {selectedTickers.length > 0 && (
        <div style={styles.chips}>
          {selectedTickers.map((t) => (
            <TickerChip key={t} ticker={t} />
          ))}
        </div>
      )}

      {/* ── Main layout ── */}
      <div style={styles.main}>
        {/* Left 60%: heatmap */}
        <div style={styles.leftPanel}>
          <CorrelationHeatmap />
        </div>

        {/* Right 40%: pair analysis */}
        <div style={styles.rightPanel}>
          <div style={styles.pairChartSlot}>
            <PairChart />
          </div>
          <div style={styles.ccfSlot}>
            <CCFChart />
          </div>
          <CointegrationCard />
        </div>
      </div>
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  root: {
    display: 'flex',
    flexDirection: 'column',
    height: '100vh',
    minWidth: 1280,
    overflow: 'hidden',
    background: '#0f1117',
  },
  topBar: {
    display: 'flex',
    alignItems: 'center',
    gap: 16,
    padding: '10px 20px',
    borderBottom: '1px solid #1a1d2e',
    background: '#12151f',
    flexShrink: 0,
    flexWrap: 'wrap',
  },
  logo: {
    fontSize: 17,
    fontWeight: 700,
    color: '#3b82f6',
    letterSpacing: '-0.3px',
    whiteSpace: 'nowrap',
    marginRight: 4,
  },
  controls: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    flex: 1,
    flexWrap: 'wrap',
  },
  presetBtn: {
    padding: '6px 14px',
    background: '#1e2130',
    border: '1px solid #374151',
    borderRadius: 6,
    color: '#d1d5db',
    cursor: 'pointer',
    fontSize: 13,
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  chips: {
    display: 'flex',
    gap: 6,
    padding: '7px 20px',
    flexWrap: 'wrap',
    borderBottom: '1px solid #1a1d2e',
    flexShrink: 0,
    background: '#0f1117',
  },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    padding: '3px 8px',
    background: '#1e2130',
    border: '1px solid #374151',
    borderRadius: 4,
    color: '#e6e8ed',
    fontSize: 12,
  },
  chipX: {
    background: 'none',
    border: 'none',
    color: '#6b7280',
    cursor: 'pointer',
    padding: 0,
    fontSize: 15,
    lineHeight: 1,
    display: 'flex',
    alignItems: 'center',
  },
  tooltip: {
    position: 'absolute',
    bottom: 'calc(100% + 6px)',
    left: '50%',
    transform: 'translateX(-50%)',
    background: '#1e2130',
    border: '1px solid #374151',
    borderRadius: 5,
    padding: '5px 10px',
    fontSize: 12,
    color: '#d1d5db',
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
    zIndex: 100,
    boxShadow: '0 4px 12px rgba(0,0,0,0.4)',
  },
  main: {
    display: 'flex',
    flex: 1,
    overflow: 'hidden',
  },
  leftPanel: {
    flex: '0 0 60%',
    padding: 12,
    borderRight: '1px solid #1a1d2e',
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
  },
  rightPanel: {
    flex: '0 0 40%',
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    overflow: 'hidden',
  },
  pairChartSlot: {
    flex: '0 0 38%',
    borderBottom: '1px solid #1a1d2e',
    minHeight: 0,
  },
  ccfSlot: {
    flex: '0 0 34%',
    borderBottom: '1px solid #1a1d2e',
    minHeight: 0,
  },
  card: {
    flex: 1,
    padding: '12px 16px',
    overflowY: 'auto',
    minHeight: 0,
  },
  cardLabel: {
    fontSize: 11,
    fontWeight: 600,
    color: '#4b5563',
    textTransform: 'uppercase',
    letterSpacing: '0.07em',
    marginBottom: 10,
  },
}
