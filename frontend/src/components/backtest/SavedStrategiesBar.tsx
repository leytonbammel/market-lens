import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useBacktestStore } from '../../store/useBacktestStore.ts'
import type { BacktestSettings } from '../../api/backtestApi.ts'
import { useSavedStrategiesStore } from '../../hooks/useSavedStrategies.ts'
import {
  exportStrategiesJson,
  isStrategyDirty,
  MAX_IMPORT_BYTES,
  savedStrategyToDraft,
  toSavedStrategy,
  type SavedStrategy,
} from '../../utils/backtest/savedStrategies.ts'
import { buildStrategyShareUrl } from '../../utils/backtest/shareLink.ts'
import type { Strategy } from '../../utils/backtest/storage.ts'

export interface SavedStrategiesBarProps {
  strategy: Strategy
  settings: BacktestSettings
  benchmark: string | null
  isDirty: boolean
  onLoadDraft: (
    strategy: Strategy,
    settings: BacktestSettings,
    benchmark: string | null,
    undoLabel?: string
  ) => void
  onStrategyIdChanged: (id: string, name: string) => void
}

function downloadJsonFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'strategy'
  )
}

export default function SavedStrategiesBar({
  strategy,
  settings,
  benchmark,
  isDirty,
  onLoadDraft,
  onStrategyIdChanged,
}: SavedStrategiesBarProps) {
  const strategies = useSavedStrategiesStore((s) => s.strategies)
  const unreadableCount = useSavedStrategiesStore((s) => s.unreadableCount)
  const corruptStorageBackedUp = useSavedStrategiesStore((s) => s.corruptStorageBackedUp)
  const saveStrategy = useSavedStrategiesStore((s) => s.saveStrategy)
  const renameStrategy = useSavedStrategiesStore((s) => s.renameStrategy)
  const duplicateStrategy = useSavedStrategiesStore((s) => s.duplicateStrategy)
  const deleteStrategy = useSavedStrategiesStore((s) => s.deleteStrategy)
  const restoreDeletedStrategy = useSavedStrategiesStore((s) => s.restoreDeletedStrategy)
  const importJson = useSavedStrategiesStore((s) => s.importJson)

  const [libraryOpen, setLibraryOpen] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [statusMessage, setStatusMessage] = useState<{
    tone: 'info' | 'error'
    text: string
  } | null>(null)
  const [undoDeleted, setUndoDeleted] = useState<SavedStrategy | null>(null)
  const [shareUrlDisplay, setShareUrlDisplay] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)

  const matchedSaved = useMemo(
    () => strategies.find((s) => s.id === strategy.id) ?? null,
    [strategies, strategy.id]
  )

  const dirty = useMemo(() => {
    if (matchedSaved) {
      return isStrategyDirty({ strategy, settings, benchmark }, matchedSaved)
    }
    return isDirty
  }, [strategy, settings, benchmark, matchedSaved, isDirty])

  useEffect(() => {
    if (!statusMessage) return
    const timer = window.setTimeout(() => setStatusMessage(null), 5000)
    return () => window.clearTimeout(timer)
  }, [statusMessage])

  useEffect(() => {
    if (!undoDeleted) return
    const timer = window.setTimeout(() => setUndoDeleted(null), 8000)
    return () => window.clearTimeout(timer)
  }, [undoDeleted])

  const handleSave = (mode: 'overwrite' | 'new', isSaveAsNew = false) => {
    const res = saveStrategy(strategy, settings, benchmark, mode)
    if (!res.ok) {
      setStatusMessage({ tone: 'error', text: res.error ?? 'Could not save strategy.' })
      return
    }
    if (res.saved) {
      onStrategyIdChanged(res.saved.id, res.saved.name)
      setStatusMessage({
        tone: 'info',
        text: isSaveAsNew ? `Saved copy "${res.saved.name}".` : `Saved "${res.saved.name}".`,
      })
    }
  }

  const handleOpen = (saved: SavedStrategy) => {
    const draft = savedStrategyToDraft(saved)
    onLoadDraft(draft.strategy, draft.settings, draft.benchmark, `Opened "${saved.name}"`)
    setLibraryOpen(false)
    setStatusMessage({ tone: 'info', text: `Opened "${saved.name}".` })
  }

  const handleDuplicate = (id: string) => {
    const res = duplicateStrategy(id)
    if (!res.ok) {
      setStatusMessage({ tone: 'error', text: res.error ?? 'Could not duplicate strategy.' })
      return
    }
    if (res.saved) {
      setStatusMessage({ tone: 'info', text: `Duplicated as "${res.saved.name}".` })
    }
  }

  const handleDelete = (id: string) => {
    const res = deleteStrategy(id)
    if (!res.ok) {
      setStatusMessage({ tone: 'error', text: res.error ?? 'Could not delete strategy.' })
      return
    }
    if (res.deleted) {
      setUndoDeleted(res.deleted)
    }
  }

  const handleUndoDelete = () => {
    if (!undoDeleted) return
    const res = restoreDeletedStrategy(undoDeleted)
    if (res.ok) {
      setStatusMessage({ tone: 'info', text: `Restored "${undoDeleted.name}".` })
    }
    setUndoDeleted(null)
  }

  const handleCommitRename = (id: string) => {
    const clean = renameDraft.trim()
    if (clean) {
      const res = renameStrategy(id, clean)
      if (res.ok && strategy.id === id) {
        const updated = res.strategies.find((s) => s.id === id)
        // Only the name: other unsaved changes stay unsaved.
        if (updated) {
          useBacktestStore.setState((s) => ({ strategy: { ...s.strategy, name: updated.name } }))
        }
      }
    }
    setRenamingId(null)
  }

  const handleExportCurrent = () => {
    const entry = toSavedStrategy(strategy, settings, benchmark)
    downloadJsonFile(`${slugify(entry.name)}.json`, exportStrategiesJson([entry]))
    setStatusMessage({ tone: 'info', text: `Exported "${entry.name}" as JSON.` })
  }

  const handleExportAll = () => {
    if (strategies.length === 0) {
      setStatusMessage({ tone: 'error', text: 'No saved strategies to export yet.' })
      return
    }
    downloadJsonFile('marketlens-strategies.json', exportStrategiesJson(strategies))
    setStatusMessage({
      tone: 'info',
      text: `Exported ${strategies.length} saved ${strategies.length === 1 ? 'strategy' : 'strategies'}.`,
    })
  }

  const handleImportFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (file.size > MAX_IMPORT_BYTES) {
      setStatusMessage({
        tone: 'error',
        text: 'File is larger than 1 MB. Split it into smaller files before importing.',
      })
      return
    }
    try {
      const text = await file.text()
      const res = importJson(text)
      if (!res.ok) {
        setStatusMessage({ tone: 'error', text: res.error ?? 'Import failed.' })
        return
      }
      const first = res.imported[0]
      setStatusMessage({
        tone: 'info',
        text: `Imported ${res.imported.length} ${res.imported.length === 1 ? 'strategy' : 'strategies'}${res.skipped > 0 ? ` (${res.skipped} skipped)` : ''}.`,
      })
      if (res.imported.length === 1 && first) {
        const draft = savedStrategyToDraft(first)
        onLoadDraft(draft.strategy, draft.settings, draft.benchmark, `Imported "${first.name}"`)
      } else {
        setLibraryOpen(true)
      }
    } catch {
      setStatusMessage({ tone: 'error', text: 'Could not read the selected file.' })
    }
  }

  const handleShareLink = async () => {
    const base = `${window.location.origin}${window.location.pathname}${window.location.search}`
    const res = await buildStrategyShareUrl(base, { strategy, settings, benchmark })
    if (!res.ok) {
      setShareUrlDisplay(null)
      setStatusMessage({ tone: 'error', text: res.error })
      return
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(res.url)
        setShareUrlDisplay(res.url)
        setStatusMessage({
          tone: 'info',
          text: 'Share link copied. Opening it previews the strategy without overwriting anyone’s draft.',
        })
        return
      }
    } catch {
      // Fall through to read-only URL box
    }
    setShareUrlDisplay(res.url)
    setStatusMessage({
      tone: 'info',
      text: 'Clipboard unavailable — copy the share link below.',
    })
  }

  return (
    <div className="bt-saved-bar">
      <div className="bt-saved-actions">
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => handleSave(matchedSaved ? 'overwrite' : 'new', false)}
        >
          Save
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => handleSave('new', true)}
        >
          Save as new
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          aria-expanded={libraryOpen}
          onClick={() => setLibraryOpen((o) => !o)}
        >
          Saved ({strategies.length})
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void handleShareLink()}>
          Share link
        </button>
        {dirty ? (
          <span className="bt-unsaved-mark" title="Changes not yet saved to your library">
            <span className="status-dot status-dot--warning" aria-hidden="true" />
            <span>Unsaved changes</span>
          </span>
        ) : matchedSaved ? (
          <span className="bt-saved-mark">Saved</span>
        ) : null}
      </div>

      {statusMessage ? (
        <div
          className={`bt-saved-status${statusMessage.tone === 'error' ? ' is-error' : ''}`}
          role={statusMessage.tone === 'error' ? 'alert' : 'status'}
        >
          <span>{statusMessage.text}</span>
        </div>
      ) : null}

      {shareUrlDisplay ? (
        <div className="bt-share-url-row">
          <input
            type="text"
            readOnly
            aria-label="Shareable strategy link"
            className="bt-input bt-input--compact mono"
            value={shareUrlDisplay}
            onFocus={(e) => e.currentTarget.select()}
          />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label="Hide share link"
            onClick={() => setShareUrlDisplay(null)}
          >
            ×
          </button>
        </div>
      ) : null}

      {undoDeleted ? (
        <div className="bt-undo-toast" role="status">
          <span>Deleted &ldquo;{undoDeleted.name}&rdquo;.</span>
          <button type="button" className="btn btn-sm" onClick={handleUndoDelete}>
            Undo
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label="Dismiss delete notice"
            onClick={() => setUndoDeleted(null)}
          >
            ×
          </button>
        </div>
      ) : null}

      {libraryOpen ? (
        <div className="bt-saved-drawer" aria-label="Saved strategies library">
          <div className="bt-saved-drawer-head">
            <span className="bt-label">Saved strategies ({strategies.length})</span>
            <div className="bt-saved-io-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleExportCurrent}>
                Export current
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleExportAll}>
                Export all
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => fileInputRef.current?.click()}
              >
                Import JSON
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                className="sr-only"
                aria-label="Import strategy JSON file"
                onChange={(e) => void handleImportFile(e)}
              />
            </div>
          </div>

          {corruptStorageBackedUp ? (
            <p className="bt-inline-warn" role="status">
              Previous saved strategies data could not be read and was backed up under{' '}
              <code className="mono">marketlens-strategies-v1:backup</code>.
            </p>
          ) : null}

          {unreadableCount > 0 ? (
            <p className="bt-inline-warn" role="status">
              {unreadableCount === 1
                ? '1 saved entry could not be read and was kept aside without being deleted.'
                : `${unreadableCount} saved entries could not be read and were kept aside without being deleted.`}
            </p>
          ) : null}

          {strategies.length === 0 ? (
            <p className="bt-empty-note">
              No saved strategies yet. Click <strong>Save</strong> to store the current strategy in
              this browser.
            </p>
          ) : (
            <ul className="bt-saved-list">
              {strategies.map((item) => (
                <li
                  key={item.id}
                  className={`bt-saved-item${item.id === strategy.id ? ' is-current' : ''}`}
                >
                  {renamingId === item.id ? (
                    <div className="bt-inline-rename">
                      <input
                        type="text"
                        className="bt-input bt-input--compact"
                        aria-label="New strategy name"
                        value={renameDraft}
                        autoFocus
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleCommitRename(item.id)
                          if (e.key === 'Escape') setRenamingId(null)
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => handleCommitRename(item.id)}
                      >
                        Save
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="bt-saved-open-btn"
                        onClick={() => handleOpen(item)}
                      >
                        <span className="bt-saved-item-name">{item.name}</span>
                        <span className="bt-saved-item-meta mono">
                          {item.kind === 'blocks' ? 'Blocks' : 'Script'}
                        </span>
                      </button>
                      <div className="bt-saved-item-actions">
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            setRenamingId(item.id)
                            setRenameDraft(item.name)
                          }}
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => handleDuplicate(item.id)}
                        >
                          Duplicate
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => handleDelete(item.id)}
                        >
                          Delete
                        </button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  )
}
