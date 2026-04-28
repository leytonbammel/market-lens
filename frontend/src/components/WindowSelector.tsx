import React from 'react'
import { useMarketStore } from '../store/useMarketStore'

const OPTIONS = [30, 90, 180, 365]

export default function WindowSelector() {
  const { window, setWindow } = useMarketStore()

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
      <span style={{ fontSize: 13, color: '#6b7280' }}>Window</span>
      <div style={{ display: 'flex', gap: 4 }}>
        {OPTIONS.map((w) => {
          const active = window === w
          return (
            <button
              key={w}
              onClick={() => setWindow(w)}
              style={{
                padding: '5px 10px',
                background: active ? '#3b82f6' : '#1e2130',
                border: `1px solid ${active ? '#3b82f6' : '#374151'}`,
                borderRadius: 5,
                color: active ? '#fff' : '#9ca3af',
                cursor: 'pointer',
                fontSize: 12,
                fontWeight: active ? 700 : 400,
                transition: 'all 0.1s',
              }}
            >
              {w}d
            </button>
          )
        })}
      </div>
    </div>
  )
}
