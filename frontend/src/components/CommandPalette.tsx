import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { hostHintFrom } from '../utils/apiErrors.ts'
import { useAssetSearch, useUploadedSeries } from '../api/marketApi.ts'
import { useWatchlistsStore } from '../hooks/useWatchlists.ts'
import { useMarketStore } from '../store/useMarketStore.ts'
import {
  buildStaticPaletteItems,
  filterPaletteItems,
  groupPaletteItems,
  mergeRemoteAssetItems,
  PaletteItem,
} from '../utils/palette.ts'
import { MAX_TICKERS, THEMED_PRESETS } from '../utils/presets.ts'
import { MAX_SEARCH_LENGTH } from '../utils/search.ts'
import type { DashboardView } from '../utils/views.ts'
import { watchlistToPresetAssets } from '../utils/watchlists.ts'

function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delay)
    return () => window.clearTimeout(id)
  }, [value, delay])
  return debounced
}

export interface CommandPaletteProps {
  open: boolean
  resolvedTheme: 'dark' | 'light'
  onClose: () => void
  onToggleTheme: () => void
  onCopyLink: () => void
  onOpenShortcuts: () => void
  onImportCsv: () => void
}

export default function CommandPalette({
  open,
  resolvedTheme,
  onClose,
  onToggleTheme,
  onCopyLink,
  onOpenShortcuts,
  onImportCsv,
}: CommandPaletteProps) {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const focusPair = useMarketStore((s) => s.focusPair)
  const activeView = useMarketStore((s) => s.activeView)
  const addTicker = useMarketStore((s) => s.addTicker)
  const replaceTickers = useMarketStore((s) => s.replaceTickers)
  const setActiveView = useMarketStore((s) => s.setActiveView)
  const swapFocusPair = useMarketStore((s) => s.swapFocusPair)
  const watchlists = useWatchlistsStore((s) => s.watchlists)
  const reloadWatchlists = useWatchlistsStore((s) => s.reloadFromStorage)

  const { data: uploads } = useUploadedSeries()

  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)

  const dialogRef = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const skipFocusRestoreRef = useRef(false)

  const titleId = useId()
  const listboxId = useId()

  const trimmedQuery = query.trim()
  const debouncedQuery = useDebounce(trimmedQuery, 200)
  const { data: remoteResults = [], isFetching, error } = useAssetSearch(open ? debouncedQuery : '')

  const isAtLimit = selectedTickers.length >= MAX_TICKERS
  const isWaitingForRemote =
    open && trimmedQuery.length > 0 && (debouncedQuery !== trimmedQuery || isFetching)

  const staticItems = useMemo(
    () =>
      buildStaticPaletteItems({
        activeView,
        resolvedTheme,
        selectedTickers,
        focusPair,
        watchlists,
        uploads,
      }),
    [activeView, resolvedTheme, selectedTickers, focusPair, watchlists, uploads]
  )

  const allItems = useMemo(() => {
    if (!trimmedQuery || debouncedQuery !== trimmedQuery) {
      return staticItems
    }
    return mergeRemoteAssetItems(
      staticItems,
      remoteResults,
      selectedTickers,
      isAtLimit,
      trimmedQuery
    )
  }, [staticItems, remoteResults, selectedTickers, isAtLimit, trimmedQuery, debouncedQuery])

  const filteredItems = useMemo(
    () => filterPaletteItems(allItems, query),
    [allItems, query]
  )

  const sections = useMemo(
    () => groupPaletteItems(filteredItems, query),
    [filteredItems, query]
  )

  // Flatten items in rendered section order so arrow keys match visual order
  const orderedItems = useMemo(
    () => sections.flatMap((section) => section.items),
    [sections]
  )
  const topItemId = orderedItems[0]?.id ?? null

  // Open / close native dialog and manage focus
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (open) {
      previousFocusRef.current = document.activeElement as HTMLElement | null
      skipFocusRestoreRef.current = false
      reloadWatchlists()
      setQuery('')
      setActiveIndex(0)
      if (!dialog.open) {
        dialog.showModal()
      }
      inputRef.current?.focus()
    } else if (dialog.open) {
      dialog.close()
      if (!skipFocusRestoreRef.current) {
        const prev = previousFocusRef.current
        if (prev && prev.isConnected) {
          prev.focus()
        }
      }
    }
  }, [open, reloadWatchlists])

  // Default-select the top-scored item when query or top match changes (e.g. remote search settles)
  useEffect(() => {
    setActiveIndex(orderedItems.length > 0 ? 0 : -1)
  }, [query, topItemId, orderedItems.length])

  // Keep active option visible in the scroll area
  useEffect(() => {
    if (open && activeIndex >= 0 && optionRefs.current[activeIndex]) {
      optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' })
    }
  }, [open, activeIndex])

  const executeItem = (item: PaletteItem) => {
    if (item.disabled) return
    const { payload } = item

    if (payload.kind === 'view') {
      const nextView: DashboardView = payload.view
      setActiveView(nextView)
      onClose()
      return
    }

    if (payload.kind === 'preset') {
      const preset = THEMED_PRESETS.find((p) => p.id === payload.presetId)
      if (preset) {
        replaceTickers(preset.assets)
      }
      onClose()
      return
    }

    if (payload.kind === 'watchlist') {
      const wl = watchlists.find((w) => w.id === payload.watchlistId)
      if (wl) {
        replaceTickers(watchlistToPresetAssets(wl), wl.portfolioWeights)
      }
      onClose()
      return
    }

    if (payload.kind === 'asset') {
      addTicker(payload.ticker, payload.name)
      onClose()
      return
    }

    if (payload.kind === 'action') {
      if (payload.action === 'toggle-theme') {
        onToggleTheme()
        onClose()
        return
      }
      if (payload.action === 'copy-link') {
        onCopyLink()
        onClose()
        return
      }
      if (payload.action === 'swap-pair') {
        swapFocusPair()
        onClose()
        return
      }
      if (payload.action === 'import-csv') {
        skipFocusRestoreRef.current = true
        onClose()
        onImportCsv()
        return
      }
      if (payload.action === 'open-shortcuts') {
        skipFocusRestoreRef.current = true
        onClose()
        onOpenShortcuts()
      }
    }
  }

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (orderedItems.length === 0) return
      setActiveIndex((prev) => (prev + 1) % orderedItems.length)
      return
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (orderedItems.length === 0) return
      setActiveIndex((prev) => (prev <= 0 ? orderedItems.length - 1 : prev - 1))
      return
    }

    if (event.key === 'Enter') {
      if (activeIndex >= 0 && orderedItems[activeIndex]) {
        event.preventDefault()
        executeItem(orderedItems[activeIndex])
      }
      return
    }

    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    }
  }

  const activeOptionId =
    open && activeIndex >= 0 && activeIndex < orderedItems.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined

  let runningIndex = 0

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog command-palette"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onMouseDown={(e) => {
        if (e.target === dialogRef.current) {
          onClose()
        }
      }}
    >
      <div className="palette-shell">
        <h2 id={titleId} className="sr-only">
          Command Palette
        </h2>

        <div className="palette-search-row">
          <input
            maxLength={MAX_SEARCH_LENGTH}
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="Type a command, preset, view, or ticker to add"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={listboxId}
            aria-activedescendant={activeOptionId}
            className="palette-input"
            placeholder="Search commands, presets, or tickers…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActiveIndex(0)
            }}
            onKeyDown={handleInputKeyDown}
          />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="Close command palette"
          >
            Esc
          </button>
        </div>

        <div
          id={listboxId}
          role="listbox"
          aria-label="Command palette results"
          className="palette-list"
        >
          {isWaitingForRemote ? (
            <div className="palette-status" role="status">
              Searching tickers…
            </div>
          ) : null}

          {orderedItems.length === 0 ? (
            <div className="palette-empty">
              {isWaitingForRemote
                ? `Looking up "${trimmedQuery}"…`
                : hostHintFrom(error) ?? `No commands or tickers matching "${trimmedQuery}".`}
            </div>
          ) : (
            sections.map((section) => (
              <div key={section.group} className="palette-group" role="group" aria-label={section.label}>
                <div className="palette-group-label" aria-hidden="true">
                  {section.label}
                </div>
                {section.items.map((item) => {
                  const itemIndex = runningIndex
                  runningIndex += 1
                  const isActive = itemIndex === activeIndex
                  const optionClasses = [
                    'palette-option',
                    isActive ? 'is-active' : '',
                    item.disabled ? 'is-disabled' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')

                  return (
                    <button
                      key={item.id}
                      ref={(el) => {
                        optionRefs.current[itemIndex] = el
                      }}
                      id={`${listboxId}-opt-${itemIndex}`}
                      type="button"
                      tabIndex={-1}
                      role="option"
                      aria-selected={isActive}
                      aria-disabled={item.disabled || undefined}
                      disabled={item.disabled}
                      className={optionClasses}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setActiveIndex(itemIndex)}
                      onClick={() => executeItem(item)}
                    >
                      <span className="palette-option-main">
                        <span
                          className={
                            item.payload.kind === 'asset'
                              ? 'palette-option-title mono'
                              : 'palette-option-title'
                          }
                        >
                          {item.title}
                        </span>
                        {item.subtitle ? (
                          <span className="palette-option-subtitle">{item.subtitle}</span>
                        ) : null}
                      </span>

                      <span className="palette-option-meta">
                        {item.badge ? (
                          <span
                            className={
                              item.badge === 'Active' || item.badge === 'Added'
                                ? 'palette-badge palette-badge--accent'
                                : 'palette-badge'
                            }
                          >
                            {item.badge}
                          </span>
                        ) : null}
                        {item.shortcut ? (
                          <kbd className="kbd-key">{item.shortcut}</kbd>
                        ) : null}
                      </span>
                    </button>
                  )
                })}
              </div>
            ))
          )}
        </div>

        <div className="palette-footer" aria-hidden="true">
          <span>
            <kbd className="kbd-key">↑</kbd> <kbd className="kbd-key">↓</kbd> navigate
          </span>
          <span>
            <kbd className="kbd-key">↵</kbd> run
          </span>
          <span>
            <kbd className="kbd-key">Esc</kbd> close
          </span>
        </div>
      </div>
    </dialog>
  )
}
