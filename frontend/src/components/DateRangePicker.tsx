import React from 'react'
import { useMarketStore } from '../store/useMarketStore'

export default function DateRangePicker() {
  const { dateRange, setDateRange } = useMarketStore()
  const today = new Date().toISOString().split('T')[0]

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
      <span style={styles.label}>From</span>
      <input
        type="date"
        value={dateRange.start}
        max={dateRange.end}
        onChange={(e) => setDateRange({ ...dateRange, start: e.target.value })}
        style={styles.input}
      />
      <span style={styles.label}>To</span>
      <input
        type="date"
        value={dateRange.end}
        min={dateRange.start}
        max={today}
        onChange={(e) => setDateRange({ ...dateRange, end: e.target.value })}
        style={styles.input}
      />
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  label: { fontSize: 13, color: '#6b7280', flexShrink: 0 },
  input: {
    padding: '6px 10px',
    background: '#1e2130',
    border: '1px solid #374151',
    borderRadius: 6,
    color: '#e6e8ed',
    fontSize: 13,
    outline: 'none',
    colorScheme: 'dark',
  },
}
