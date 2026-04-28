import React, { useState, useRef, useEffect } from 'react'
import { useAssetSearch, AssetResult } from '../api/marketApi'
import { useMarketStore } from '../store/useMarketStore'

function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(id)
  }, [value, delay])
  return debounced
}

const TYPE_COLOR: Record<string, string> = {
  stock: '#3b82f6',
  etf: '#10b981',
  crypto: '#f59e0b',
  macro: '#8b5cf6',
}

export default function AssetSearch() {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const debouncedQ = useDebounce(query, 300)
  const { data: results = [], isFetching } = useAssetSearch(debouncedQ)
  const { addTicker, dateRange } = useMarketStore()
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  async function handleSelect(asset: AssetResult) {
    addTicker(asset.ticker, asset.name)
    setQuery('')
    setOpen(false)
    try {
      await fetch('/api/assets/load', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tickers: [asset.ticker], start: dateRange.start, end: dateRange.end }),
      })
    } catch {
      // ingestion failure is non-blocking — data may already be in DB
    }
  }

  return (
    <div ref={containerRef} style={{ position: 'relative', minWidth: 260 }}>
      <input
        type="text"
        placeholder="Search ticker or name…"
        value={query}
        onChange={(e) => { setQuery(e.target.value); setOpen(true) }}
        onFocus={() => { if (query) setOpen(true) }}
        style={styles.input}
      />
      {open && debouncedQ && (
        <div style={styles.dropdown}>
          {isFetching && <div style={styles.hint}>Searching…</div>}
          {!isFetching && results.length === 0 && (
            <div style={styles.hint}>No results for "{debouncedQ}"</div>
          )}
          {results.map((asset) => (
            <button
              key={asset.ticker}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleSelect(asset)}
              style={styles.item}
            >
              <span style={styles.ticker}>{asset.ticker}</span>
              <span style={styles.name}>{asset.name}</span>
              <span style={{ ...styles.badge, background: TYPE_COLOR[asset.type] ?? '#6b7280' }}>
                {asset.type}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  input: {
    width: '100%',
    padding: '7px 12px',
    background: '#1e2130',
    border: '1px solid #374151',
    borderRadius: 6,
    color: '#e6e8ed',
    fontSize: 14,
    outline: 'none',
  },
  dropdown: {
    position: 'absolute',
    top: 'calc(100% + 4px)',
    left: 0,
    right: 0,
    background: '#1e2130',
    border: '1px solid #374151',
    borderRadius: 6,
    zIndex: 200,
    maxHeight: 320,
    overflowY: 'auto',
    boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
  },
  hint: {
    padding: '10px 12px',
    color: '#6b7280',
    fontSize: 13,
  },
  item: {
    display: 'flex',
    alignItems: 'center',
    width: '100%',
    padding: '9px 12px',
    background: 'none',
    border: 'none',
    color: '#e6e8ed',
    cursor: 'pointer',
    textAlign: 'left',
    fontSize: 14,
    gap: 8,
    transition: 'background 0.1s',
  },
  ticker: {
    fontWeight: 600,
    fontFamily: 'monospace',
    minWidth: 70,
  },
  name: {
    color: '#9ca3af',
    flex: 1,
    fontSize: 13,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  badge: {
    padding: '2px 7px',
    borderRadius: 4,
    fontSize: 10,
    color: '#fff',
    fontWeight: 700,
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
    flexShrink: 0,
  },
}
