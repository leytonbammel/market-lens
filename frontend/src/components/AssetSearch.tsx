import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { hostHintFrom } from '../utils/apiErrors.ts'
import { AssetResult, useAssetSearch, useUploadedSeries } from '../api/marketApi.ts'
import { useStableList } from '../hooks/useStableList.ts'
import { useMarketStore } from '../store/useMarketStore.ts'
import { findUploads, type UploadedSeries } from '../utils/csvImport.ts'
import { CSV_SERIES_NAME, FRED_SERIES, MAX_TICKERS } from '../utils/presets.ts'
import {
  canAutoAdd,
  getHighlightedOptionIndex,
  isFirstOptionFinal,
  keepShown,
  MAX_SEARCH_LENGTH,
  promoteExactMatch,
} from '../utils/search.ts'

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

const NO_UPLOADS: UploadedSeries[] = []

const keepOptions = (shown: AssetResult[], next: AssetResult[], keepIndex: number) =>
  keepShown(shown, next, keepIndex, (option) => option.ticker)

export interface AssetSearchProps {
  inputRef?: React.RefObject<HTMLInputElement>
}

export default function AssetSearch({ inputRef: externalInputRef }: AssetSearchProps) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  // Enter pressed before the results arrived: the query to add as soon as they do.
  const [queuedQuery, setQueuedQuery] = useState<string | null>(null)

  const trimmedQuery = query.trim()
  const debouncedQuery = useDebounce(trimmedQuery, 250)
  const {
    results: remoteResults,
    isQuickReady,
    isComplete,
    isError,
    error,
  } = useAssetSearch(debouncedQuery)
  const { data: uploads = NO_UPLOADS } = useUploadedSeries()
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const addTicker = useMarketStore((s) => s.addTicker)

  const containerRef = useRef<HTMLDivElement>(null)
  const internalInputRef = useRef<HTMLInputElement>(null)
  const inputRef = externalInputRef ?? internalInputRef
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])

  const listboxId = useId()
  const isAtLimit = selectedTickers.length >= MAX_TICKERS
  const isCurrentQuery = trimmedQuery.length > 0 && debouncedQuery === trimmedQuery
  const isRemoteSettled = isCurrentQuery && isComplete
  const isWaitingForRemote = trimmedQuery.length > 0 && !isRemoteSettled
  const hasRemoteResults = isRemoteSettled || (isCurrentQuery && isQuickReady)

  const rankedOptions = useMemo<AssetResult[]>(() => {
    const matchingUploads = findUploads(uploads, trimmedQuery).map((item) => ({
      ticker: item.ticker,
      name: `${CSV_SERIES_NAME}, ${item.first} to ${item.last}`,
      type: 'csv',
    }))
    if (!trimmedQuery) {
      return [...matchingUploads, ...FRED_RESULTS]
    }

    const qLower = trimmedQuery.toLowerCase()
    const matchingFred = FRED_RESULTS.filter(
      (item) =>
        item.ticker.toLowerCase().includes(qLower) ||
        item.name.toLowerCase().includes(qLower)
    )

    const merged: AssetResult[] = []
    const seen = new Set<string>()
    const settledRemote = hasRemoteResults ? remoteResults : []

    for (const item of [...matchingUploads, ...settledRemote, ...matchingFred]) {
      if (!seen.has(item.ticker)) {
        seen.add(item.ticker)
        merged.push(item)
      }
    }
    return promoteExactMatch(merged, trimmedQuery)
  }, [trimmedQuery, hasRemoteResults, remoteResults, uploads])

  // Until then Enter waits, and nothing is highlighted unless the user picks it.
  const isFirstSettled =
    isRemoteSettled || (hasRemoteResults && isFirstOptionFinal(rankedOptions[0], trimmedQuery))
  // The last row that late results must leave where it is.
  const keepIndexRef = useRef(-1)
  const options = useStableList(trimmedQuery, rankedOptions, keepIndexRef, keepOptions)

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

  const highlightedIndex = getHighlightedOptionIndex(
    activeIndex,
    options.length,
    trimmedQuery.length > 0,
    isFirstSettled && queuedQuery === null
  )
  useLayoutEffect(() => {
    keepIndexRef.current = open ? highlightedIndex : -1
  })

  // Clamp activeIndex when options change
  useEffect(() => {
    if (!open || options.length === 0) {
      setActiveIndex(-1)
      return
    }
    setActiveIndex((prev) => (prev >= options.length ? -1 : prev))
  }, [open, options.length])

  // Scroll highlighted option into view
  useEffect(() => {
    if (highlightedIndex >= 0 && optionRefs.current[highlightedIndex]) {
      optionRefs.current[highlightedIndex]?.scrollIntoView({ block: 'nearest' })
    }
  }, [highlightedIndex])

  const selectAsset = (asset: AssetResult) => {
    addTicker(asset.ticker, asset.type === 'csv' ? CSV_SERIES_NAME : asset.name)
    setQuery('')
    setOpen(false)
    setActiveIndex(-1)
  }

  useEffect(() => {
    if (queuedQuery === null || !isFirstSettled) return
    setQueuedQuery(null)
    if (queuedQuery !== trimmedQuery || isAtLimit) return
    // By rank, not as shown: a FRED id that was typed may be listed below a kept row.
    const first = rankedOptions[0]
    if (canAutoAdd(first, trimmedQuery, remoteResults, isError)) selectAsset(first)
    // selectAsset is new on every render and only sets state.
  }, [queuedQuery, isFirstSettled, trimmedQuery, rankedOptions, isAtLimit, remoteResults, isError])

  // Choosing a row by hand replaces an Enter that is still waiting.
  const highlight = (index: number) => {
    setQueuedQuery(null)
    setActiveIndex(index)
  }

  const handleContainerBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const nextFocused = event.relatedTarget as Node | null
    if (!nextFocused || !containerRef.current?.contains(nextFocused)) {
      setOpen(false)
      setQueuedQuery(null)
      setActiveIndex(-1)
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // The shortcut that focuses this field, pressed while already here; no symbol starts with it.
    if (event.key === '/' && query === '') {
      event.preventDefault()
      return
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        highlight(options.length > 0 ? 0 : -1)
      } else if (options.length > 0) {
        highlight((highlightedIndex + 1) % options.length)
      }
      return
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        highlight(options.length > 0 ? options.length - 1 : -1)
      } else if (options.length > 0) {
        highlight(highlightedIndex <= 0 ? options.length - 1 : highlightedIndex - 1)
      }
      return
    }

    if (event.key === 'Enter') {
      if (!open) return
      if (trimmedQuery && !isFirstSettled && activeIndex < 0) {
        event.preventDefault()
        setQueuedQuery(trimmedQuery)
        return
      }
      if (highlightedIndex >= 0 && options[highlightedIndex]) {
        event.preventDefault()
        selectAsset(options[highlightedIndex])
      }
      return
    }

    if (event.key === 'Escape') {
      event.preventDefault()
      if (open) {
        setOpen(false)
        setQueuedQuery(null)
        setActiveIndex(-1)
      } else if (query) {
        setQuery('')
      } else {
        event.currentTarget.blur() // so that the single-key shortcuts work again
      }
    }
  }

  const activeOptionId =
    open && highlightedIndex >= 0 && highlightedIndex < options.length
      ? `${listboxId}-opt-${highlightedIndex}`
      : undefined

  return (
    <div ref={containerRef} className="search-box" onBlur={handleContainerBlur}>
      <div className="search-input-wrap">
        <input
          maxLength={MAX_SEARCH_LENGTH}
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label="Search ticker, asset name, or FRED macro series"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          placeholder={
            isAtLimit ? `Limit reached (${MAX_TICKERS} assets)` : 'Search ticker or FRED…'
          }
          value={query}
          disabled={isAtLimit}
          onChange={(e) => {
            setQuery(e.target.value)
            setOpen(true)
            setActiveIndex(-1)
            setQueuedQuery(null)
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
          tabIndex={-1}
          aria-label="Asset search results"
          className="search-listbox"
        >
          <div className="search-section-label">
            {trimmedQuery
              ? 'Search Results & FRED Series'
              : uploads.length > 0
                ? 'Imported & FRED Macro Series'
                : 'FRED Macro Series'}
          </div>

          {isRemoteSettled && isError && options.length === 0 && (
            <div className="search-hint" role="alert">
              {hostHintFrom(error) ??
                'Search service unavailable. Try typing a FRED series name.'}
            </div>
          )}

          {isRemoteSettled && !isError && options.length === 0 && (
            <div className="search-hint">No results for &ldquo;{trimmedQuery}&rdquo;</div>
          )}

          {options.map((asset, index) => {
            const isAdded = selectedTickers.includes(asset.ticker)
            const isActive = index === highlightedIndex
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
                tabIndex={-1}
                role="option"
                aria-selected={isActive}
                onMouseDown={(e) => e.preventDefault()}
                // Not onMouseEnter: rows that arrive under a resting pointer are no choice.
                onMouseMove={() => {
                  if (activeIndex !== index) highlight(index)
                }}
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

          {/* Below the rows, so that they stay in place when it goes. */}
          {isWaitingForRemote && (
            <div className="search-hint" role="status">
              {hasRemoteResults ? 'Searching FRED…' : 'Searching…'}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
