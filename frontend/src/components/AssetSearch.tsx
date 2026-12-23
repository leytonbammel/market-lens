import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { AssetResult, useAssetSearch } from '../api/marketApi.ts'
import { useMarketStore } from '../store/useMarketStore.ts'
import { FRED_SERIES, MAX_TICKERS } from '../utils/presets.ts'

function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delay)
    return () => window.clearTimeout(id)
  }, [value, delay])
  return debounced
}

const FRED_RESULTS: AssetResult[] = FRED_SERIES.map((item) => ({
  ticker: item.ticker,
  name: item.name,
  type: item.type ?? 'macro',
}))

export default function AssetSearch() {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)

  const debouncedQuery = useDebounce(query.trim(), 250)
  const { data: remoteResults = [], isFetching, isError } = useAssetSearch(debouncedQuery)
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const addTicker = useMarketStore((s) => s.addTicker)

  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])

  const listboxId = useId()
  const isAtLimit = selectedTickers.length >= MAX_TICKERS

  const options = useMemo<AssetResult[]>(() => {
    const trimmed = query.trim().toLowerCase()
    if (!trimmed) {
      return FRED_RESULTS
    }

    const matchingFred = FRED_RESULTS.filter(
      (item) =>
        item.ticker.toLowerCase().includes(trimmed) ||
        item.name.toLowerCase().includes(trimmed)
    )

    const merged: AssetResult[] = []
    const seen = new Set<string>()
    for (const item of [...remoteResults, ...matchingFred]) {
      if (!seen.has(item.ticker)) {
        seen.add(item.ticker)
        merged.push(item)
      }
    }
    return merged
  }, [query, remoteResults])

  // Global "/" shortcut focuses search input
  useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      event.preventDefault()
      inputRef.current?.focus()
      setOpen(true)
    }
    document.addEventListener('keydown', onGlobalKeyDown)
    return () => document.removeEventListener('keydown', onGlobalKeyDown)
  }, [])

  // Close dropdown on outside click
  useEffect(() => {
    const onMouseDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
        setActiveIndex(-1)
      }
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [])

  // Clamp activeIndex when options change
  useEffect(() => {
    if (!open || options.length === 0) {
      setActiveIndex(-1)
      return
    }
    setActiveIndex((prev) => (prev >= options.length ? 0 : prev))
  }, [open, options.length])

  // Scroll active option into view
  useEffect(() => {
    if (activeIndex >= 0 && optionRefs.current[activeIndex]) {
      optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' })
    }
  }, [activeIndex])

  const selectAsset = (asset: AssetResult) => {
    addTicker(asset.ticker, asset.name)
    setQuery('')
    setOpen(false)
    setActiveIndex(-1)
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        setActiveIndex(options.length > 0 ? 0 : -1)
      } else if (options.length > 0) {
        setActiveIndex((prev) => (prev + 1) % options.length)
      }
      return
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        setActiveIndex(options.length > 0 ? options.length - 1 : -1)
      } else if (options.length > 0) {
        setActiveIndex((prev) => (prev <= 0 ? options.length - 1 : prev - 1))
      }
      return
    }

    if (event.key === 'Enter') {
      if (open && options.length > 0) {
        event.preventDefault()
        const target = activeIndex >= 0 ? options[activeIndex] : options[0]
        if (target) selectAsset(target)
      }
      return
    }

    if (event.key === 'Escape') {
      event.preventDefault()
      if (open) {
        setOpen(false)
        setActiveIndex(-1)
      } else if (query) {
        setQuery('')
      }
    }
  }

  const activeOptionId =
    open && activeIndex >= 0 && activeIndex < options.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined

  return (
    <div ref={containerRef} className="search-box">
      <div className="search-input-wrap">
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label="Search ticker, asset name, or FRED macro series"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          placeholder={isAtLimit ? `Limit reached (${MAX_TICKERS} assets)` : 'Search ticker or FRED series…'}
          value={query}
          disabled={isAtLimit}
          onChange={(e) => {
            setQuery(e.target.value)
            setOpen(true)
            setActiveIndex(0)
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={handleKeyDown}
          className="search-input"
        />
        <kbd className="search-kbd" aria-hidden="true">
          /
        </kbd>
      </div>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Asset search results"
          className="search-listbox"
        >
          <div className="search-section-label">
            {query.trim() ? 'Search Results & FRED Series' : 'FRED Macro Series'}
          </div>

          {query.trim() && isFetching && (
            <div className="search-hint" role="status">
              Searching…
            </div>
          )}

          {query.trim() && isError && options.length === 0 && (
            <div className="search-hint" role="alert">
              Search service unavailable. Try typing a FRED series name.
            </div>
          )}

          {!isFetching && query.trim() && options.length === 0 && !isError && (
            <div className="search-hint">No results for &ldquo;{query.trim()}&rdquo;</div>
          )}

          {options.map((asset, index) => {
            const isAdded = selectedTickers.includes(asset.ticker)
            const isActive = index === activeIndex
            const optionClasses = [
              'search-option',
              isActive ? 'is-active' : '',
              isAdded ? 'is-added' : '',
            ]
              .filter(Boolean)
              .join(' ')

            return (
              <button
                key={asset.ticker}
                ref={(el) => {
                  optionRefs.current[index] = el
                }}
                id={`${listboxId}-opt-${index}`}
                type="button"
                role="option"
                aria-selected={isActive}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => selectAsset(asset)}
                className={optionClasses}
              >
                <span className="search-option-ticker">{asset.ticker}</span>
                <span className="search-option-name">{asset.name}</span>
                {isAdded ? (
                  <span className="search-option-added">Added</span>
                ) : (
                  <span className="search-option-tag">{asset.type}</span>
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
