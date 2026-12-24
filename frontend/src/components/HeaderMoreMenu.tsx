import React, { useEffect, useId, useRef, useState } from 'react'
import { useWatchlistsStore } from '../hooks/useWatchlists.ts'
import { useMarketStore } from '../store/useMarketStore.ts'
import {
  MAX_WATCHLIST_NAME_LENGTH,
  normalizeWatchlistName,
  SavedWatchlist,
  watchlistToPresetAssets,
} from '../utils/watchlists.ts'

interface WatchlistFeedback {
  tone: 'good' | 'error'
  message: string
}

interface HeaderMoreMenuProps {
  resolvedTheme: 'dark' | 'light'
  copyFeedback: 'idle' | 'copied' | 'error'
  shortcutsOpen: boolean
  onToggleTheme: () => void
  onCopyLink: () => void
  onOpenShortcuts: () => void
  onImportCsv: () => void
}

export default function HeaderMoreMenu({
  resolvedTheme,
  copyFeedback,
  shortcutsOpen,
  onToggleTheme,
  onCopyLink,
  onOpenShortcuts,
  onImportCsv,
}: HeaderMoreMenuProps) {
  const [open, setOpen] = useState(false)
  const [watchlistsOpen, setWatchlistsOpen] = useState(false)
  const [nameInput, setNameInput] = useState('')
  const [feedback, setFeedback] = useState<WatchlistFeedback | null>(null)

  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const tickerNames = useMarketStore((s) => s.tickerNames)
  const portfolioWeights = useMarketStore((s) => s.portfolioWeights)
  const replaceTickers = useMarketStore((s) => s.replaceTickers)

  const watchlists = useWatchlistsStore((s) => s.watchlists)
  const saveWatchlist = useWatchlistsStore((s) => s.saveWatchlist)
  const removeWatchlist = useWatchlistsStore((s) => s.removeWatchlist)
  const reloadFromStorage = useWatchlistsStore((s) => s.reloadFromStorage)

  const wrapRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const popoverId = useId()
  const watchlistsPanelId = useId()
  const inputId = useId()

  useEffect(() => {
    if (!open) return
    reloadFromStorage()
    const onMouseDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, reloadFromStorage])

  useEffect(() => {
    if (!feedback || feedback.tone === 'error') return
    const timer = window.setTimeout(() => setFeedback(null), 2200)
    return () => window.clearTimeout(timer)
  }, [feedback])

  const focusMenuButton = (index: number) => {
    const popover = popoverRef.current
    if (!popover) return
    const items = Array.from(
      popover.querySelectorAll<HTMLButtonElement>('[data-more-item="true"]')
    )
    if (items.length === 0) return
    const bounded = ((index % items.length) + items.length) % items.length
    items[bounded]?.focus()
  }

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        window.requestAnimationFrame(() => focusMenuButton(0))
      } else {
        focusMenuButton(0)
      }
    }
  }

  const handlePopoverKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null
    if (target && target.tagName === 'INPUT') return

    const popover = popoverRef.current
    if (!popover) return
    const items = Array.from(
      popover.querySelectorAll<HTMLButtonElement>('[data-more-item="true"]')
    )
    const currentIndex = items.indexOf(target as HTMLButtonElement)
    if (currentIndex === -1) return

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      focusMenuButton(currentIndex + 1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      focusMenuButton(currentIndex - 1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      focusMenuButton(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      focusMenuButton(items.length - 1)
    }
  }

  const normalizedName = normalizeWatchlistName(nameInput)
  const canSave = normalizedName.length > 0 && selectedTickers.length > 0

  const handleSave = (event: React.FormEvent) => {
    event.preventDefault()
    if (!canSave) return
    const result = saveWatchlist(normalizedName, selectedTickers, tickerNames, portfolioWeights)
    if (result.ok) {
      setFeedback({ tone: 'good', message: `Saved "${normalizedName}"` })
      setNameInput('')
    } else {
      setFeedback({
        tone: 'error',
        message: result.error ?? 'Failed to save watchlist.',
      })
    }
  }

  const handleDelete = (wl: SavedWatchlist) => {
    const result = removeWatchlist(wl.id)
    if (!result.ok) {
      setFeedback({
        tone: 'error',
        message: result.error ?? 'Failed to delete watchlist.',
      })
    } else if (feedback?.tone === 'error') {
      setFeedback(null)
    }
  }

  const handleLoad = (wl: SavedWatchlist) => {
    replaceTickers(watchlistToPresetAssets(wl), wl.portfolioWeights)
    setOpen(false)
    triggerRef.current?.focus()
  }

  return (
    <div ref={wrapRef} className="menu-wrap">
      <button
        ref={triggerRef}
        type="button"
        className="btn"
        aria-expanded={open}
        aria-controls={popoverId}
        aria-label="More actions"
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
      >
        More
        {watchlists.length > 0 ? (
          <span className="menu-count mono" aria-hidden="true">
            {watchlists.length}
          </span>
        ) : null}
        <span aria-hidden="true">▾</span>
      </button>

      {open && (
        <div
          ref={popoverRef}
          id={popoverId}
          role="group"
          className="menu-popover menu-popover--wide more-menu-popover"
          aria-label="More actions"
          onKeyDown={handlePopoverKeyDown}
        >
          <div className="more-menu-actions">
            <button
              type="button"
              data-more-item="true"
              className="more-menu-btn"
              aria-haspopup="dialog"
              onClick={() => {
                setOpen(false)
                triggerRef.current?.focus()
                onImportCsv()
              }}
            >
              <span>Import CSV</span>
              <span className="more-menu-hint">date,value</span>
            </button>

            <button
              type="button"
              data-more-item="true"
              className="more-menu-btn"
              title="Copy shareable link to current view"
              onClick={onCopyLink}
            >
              <span>
                {copyFeedback === 'copied'
                  ? 'Link copied'
                  : copyFeedback === 'error'
                    ? 'Copy failed'
                    : 'Copy link'}
              </span>
              <span className="more-menu-hint" aria-hidden="true">URL</span>
            </button>

            <button
              type="button"
              data-more-item="true"
              className="more-menu-btn"
              aria-label={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} theme`}
              aria-pressed={resolvedTheme === 'light'}
              onClick={onToggleTheme}
            >
              <span>{resolvedTheme === 'dark' ? 'Light theme' : 'Dark theme'}</span>
              <kbd className="kbd-key" aria-hidden="true">t</kbd>
            </button>

            <button
              type="button"
              data-more-item="true"
              className="more-menu-btn"
              aria-label="Keyboard shortcuts help"
              aria-haspopup="dialog"
              aria-expanded={shortcutsOpen}
              onClick={() => {
                setOpen(false)
                triggerRef.current?.focus()
                onOpenShortcuts()
              }}
            >
              <span>Keyboard shortcuts</span>
              <kbd className="kbd-key" aria-hidden="true">?</kbd>
            </button>
          </div>

          <div className="watchlist-divider" role="separator" />

          <button
            type="button"
            data-more-item="true"
            className="more-menu-btn more-menu-disclosure"
            aria-expanded={watchlistsOpen}
            aria-controls={watchlistsPanelId}
            onClick={() => setWatchlistsOpen((prev) => !prev)}
          >
            <span className="more-menu-disclosure-label">
              Watchlists
              {watchlists.length > 0 ? (
                <span className="menu-count mono" aria-label={`${watchlists.length} saved`}>
                  {watchlists.length}
                </span>
              ) : null}
            </span>
            <span aria-hidden="true">{watchlistsOpen ? '▾' : '▸'}</span>
          </button>

          {watchlistsOpen && (
            <div id={watchlistsPanelId} className="more-menu-watchlists">
              <form className="watchlist-form" onSubmit={handleSave}>
                <label htmlFor={inputId} className="watchlist-form-label">
                  Save current selection ({selectedTickers.length})
                </label>
                <div className="watchlist-form-row">
                  <input
                    id={inputId}
                    type="text"
                    className="text-input"
                    placeholder={
                      selectedTickers.length > 0 ? 'Watchlist name…' : 'Add tickers first…'
                    }
                    maxLength={MAX_WATCHLIST_NAME_LENGTH}
                    value={nameInput}
                    disabled={selectedTickers.length === 0}
                    onChange={(e) => setNameInput(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="btn btn-primary btn-sm"
                    disabled={!canSave}
                  >
                    Save
                  </button>
                </div>
                {feedback ? (
                  <div
                    className={
                      feedback.tone === 'error'
                        ? 'watchlist-feedback watchlist-feedback--error'
                        : 'watchlist-feedback'
                    }
                    role={feedback.tone === 'error' ? 'alert' : 'status'}
                  >
                    {feedback.tone === 'error' ? 'Error: ' : ''}
                    {feedback.message}
                  </div>
                ) : null}
              </form>

              {watchlists.length === 0 ? (
                <div className="watchlist-empty">
                  No saved watchlists yet. Name and save your current selection above.
                </div>
              ) : (
                <div className="watchlist-items">
                  {watchlists.map((wl) => (
                    <div key={wl.id} className="watchlist-item">
                      <button
                        type="button"
                        className="watchlist-load-btn"
                        onClick={() => handleLoad(wl)}
                      >
                        <span className="menu-item-title">{wl.name}</span>
                        <span className="menu-item-tickers">{wl.tickers.join(' · ')}</span>
                      </button>
                      <button
                        type="button"
                        className="watchlist-delete-btn"
                        aria-label={`Delete watchlist ${wl.name}`}
                        onClick={() => handleDelete(wl)}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
