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

export default function WatchlistsMenu() {
  const [open, setOpen] = useState(false)
  const [nameInput, setNameInput] = useState('')
  const [feedback, setFeedback] = useState<WatchlistFeedback | null>(null)

  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const tickerNames = useMarketStore((s) => s.tickerNames)
  const replaceTickers = useMarketStore((s) => s.replaceTickers)

  const watchlists = useWatchlistsStore((s) => s.watchlists)
  const saveWatchlist = useWatchlistsStore((s) => s.saveWatchlist)
  const removeWatchlist = useWatchlistsStore((s) => s.removeWatchlist)
  const reloadFromStorage = useWatchlistsStore((s) => s.reloadFromStorage)

  const wrapRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const popoverId = useId()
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

  const normalizedName = normalizeWatchlistName(nameInput)
  const canSave = normalizedName.length > 0 && selectedTickers.length > 0

  const handleSave = (event: React.FormEvent) => {
    event.preventDefault()
    if (!canSave) return
    const result = saveWatchlist(normalizedName, selectedTickers, tickerNames)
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
    replaceTickers(watchlistToPresetAssets(wl))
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
        onClick={() => setOpen((prev) => !prev)}
      >
        Watchlists
        {watchlists.length > 0 ? (
          <span className="menu-count mono" aria-label={`${watchlists.length} saved`}>
            {watchlists.length}
          </span>
        ) : null}
        <span aria-hidden="true">▾</span>
      </button>

      {open && (
        <div
          id={popoverId}
          className="menu-popover menu-popover--wide"
          aria-label="Saved watchlists"
        >
          <form className="watchlist-form" onSubmit={handleSave}>
            <label htmlFor={inputId} className="watchlist-form-label">
              Save current selection ({selectedTickers.length})
            </label>
            <div className="watchlist-form-row">
              <input
                ref={inputRef}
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

          <div className="watchlist-divider" role="separator" />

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
  )
}
