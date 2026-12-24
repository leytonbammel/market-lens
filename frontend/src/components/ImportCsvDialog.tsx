import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { hostHintFrom } from '../utils/apiErrors.ts'
import {
  deleteUpload,
  previewUpload,
  UPLOADS_QUERY_KEY,
  UploadError,
  UploadPoint,
  UploadPreview,
  UploadResult,
  uploadSeries,
  useUploadedSeries,
} from '../api/marketApi.ts'
import { invalidateMarketData } from '../hooks/useIngestion.ts'
import { useMarketStore, useResolvedDateRange } from '../store/useMarketStore.ts'
import {
  MAX_SERIES_NAME_LENGTH,
  MAX_UPLOAD_BYTES,
  rangesOverlap,
  resolveSeriesKind,
  suggestSeriesName,
  UploadProblem,
} from '../utils/csvImport.ts'
import { todayIso } from '../utils/dates.ts'
import type { SeriesKind } from '../utils/pairChart.ts'
import { CSV_NAME_RE, CSV_SERIES_NAME, MAX_TICKERS } from '../utils/presets.ts'

const KIND_OPTIONS: { value: SeriesKind; label: string; note: string }[] = [
  {
    value: 'price',
    label: 'Price',
    note: 'For prices, fund values and index levels. Measured by percentage returns.',
  },
  {
    value: 'rate',
    label: 'Rate or spread',
    note: 'For yields, rates and spreads, which can reach zero. Measured by changes in level, and left out of Performance and Portfolio.',
  },
]

export interface ImportCsvDialogProps {
  open: boolean
  onClose: () => void
}

function toProblem(err: unknown): UploadProblem {
  if (err instanceof UploadError) return err.problem
  return {
    message: 'The request failed. Check the connection, and choose the file again if it changed.',
    errors: [],
    errorCount: 0,
  }
}

function PreviewRows({ points }: { points: UploadPoint[] }) {
  return (
    <>
      {points.map((point) => (
        <tr key={point.date}>
          <td className="mono">{point.date}</td>
          <td className="mono is-num">{point.value}</td>
        </tr>
      ))}
    </>
  )
}

export default function ImportCsvDialog({ open, onClose }: ImportCsvDialogProps) {
  const queryClient = useQueryClient()
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const addTicker = useMarketStore((s) => s.addTicker)
  const removeTicker = useMarketStore((s) => s.removeTicker)
  const stressBenchmark = useMarketStore((s) => s.stressBenchmark)
  const setStressBenchmark = useMarketStore((s) => s.setStressBenchmark)
  const setCustomDateRange = useMarketStore((s) => s.setCustomDateRange)
  const dateRange = useResolvedDateRange()
  const uploadsQuery = useUploadedSeries()
  const uploads = uploadsQuery.data ?? []

  const [file, setFile] = useState<File | null>(null)
  const [name, setName] = useState('')
  const [chosenKind, setChosenKind] = useState<SeriesKind | null>(null)
  const [preview, setPreview] = useState<UploadPreview | null>(null)
  const [problem, setProblem] = useState<UploadProblem | null>(null)
  const [result, setResult] = useState<UploadResult | null>(null)
  const [isChecking, setIsChecking] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [listError, setListError] = useState<string | null>(null)

  const titleId = useId()
  const nameId = useId()
  const nameHintId = useId()
  const kindName = useId()
  const kindHintId = useId()
  const fileId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const previewControllerRef = useRef<AbortController | null>(null)

  const forgetFile = useCallback(() => {
    previewControllerRef.current?.abort()
    previewControllerRef.current = null
    setFile(null)
    setPreview(null)
    setChosenKind(null)
    setIsChecking(false)
  }, [])

  const clearFile = useCallback(() => {
    if (fileInputRef.current) fileInputRef.current.value = ''
    forgetFile()
  }, [forgetFile])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      previousFocusRef.current = document.activeElement as HTMLElement | null
      clearFile()
      setName('')
      setProblem(null)
      setResult(null)
      setConfirmDelete(null)
      setListError(null)
      if (!dialog.open) dialog.showModal()
      fileInputRef.current?.focus()
    } else if (dialog.open) {
      dialog.close()
      previousFocusRef.current?.focus()
    }
  }, [open, clearFile])

  useEffect(() => () => previewControllerRef.current?.abort(), [])

  const chooseFile = async (next: File) => {
    forgetFile()
    setProblem(null)
    setResult(null)
    if (next.size > MAX_UPLOAD_BYTES) {
      setProblem({
        message: `${next.name} is larger than the 1 MB limit.`,
        errors: [],
        errorCount: 0,
      })
      return
    }

    setFile(next)
    setName(suggestSeriesName(next.name))
    setIsChecking(true)
    const controller = new AbortController()
    previewControllerRef.current = controller
    try {
      const checked = await previewUpload(next, controller.signal)
      if (!controller.signal.aborted) setPreview(checked)
    } catch (err) {
      if (!controller.signal.aborted) setProblem(toProblem(err))
    } finally {
      if (!controller.signal.aborted) setIsChecking(false)
    }
  }

  const refreshData = () => {
    void queryClient.invalidateQueries({ queryKey: UPLOADS_QUERY_KEY })
    invalidateMarketData(queryClient)
  }

  const isNameValid = CSV_NAME_RE.test(name)
  const existing = uploads.find((item) => item.ticker === `CSV:${name}`)
  const kind = resolveSeriesKind(chosenKind, preview?.suggested_kind ?? 'price', existing?.kind)
  const kindNote = KIND_OPTIONS.find((option) => option.value === kind)?.note
  const warnings = preview
    ? [...(kind === 'price' ? preview.price_warnings : preview.rate_warnings), ...preview.warnings]
    : []
  const canSave = Boolean(file && preview && isNameValid && !isSaving)

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!canSave || !file) return
    setIsSaving(true)
    setProblem(null)
    try {
      const saved = await uploadSeries(file, name, kind)
      refreshData()
      addTicker(saved.ticker, CSV_SERIES_NAME)
      setResult(saved)
      setName('')
      clearFile()
    } catch (err) {
      setProblem(toProblem(err))
    } finally {
      setIsSaving(false)
    }
  }

  const handleDelete = async (ticker: string) => {
    if (confirmDelete !== ticker) {
      setConfirmDelete(ticker)
      return
    }
    setDeleting(ticker)
    setListError(null)
    try {
      await deleteUpload(ticker.slice('CSV:'.length))
    } catch (err) {
      // Already gone, for instance deleted in another tab: carry on and forget it here.
      if (!(err instanceof UploadError && err.status === 404)) {
        setListError(`${ticker} was not deleted. ${toProblem(err).message}`)
        setDeleting(null)
        return
      }
    }
    removeTicker(ticker)
    if (stressBenchmark === ticker) setStressBenchmark('SPY')
    if (result?.ticker === ticker) setResult(null)
    setConfirmDelete(null)
    setDeleting(null)
    refreshData()
  }

  const isResultSelected = result !== null && selectedTickers.includes(result.ticker)
  const isResultOutOfRange =
    result !== null && !rangesOverlap(result.first, result.last, dateRange.start, dateRange.end)

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog import-dialog"
      aria-labelledby={titleId}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return // the file picker was dismissed, not the dialog
        e.preventDefault()
        onClose()
      }}
      onMouseDown={(e) => {
        if (e.target === dialogRef.current) onClose()
      }}
    >
      <div className="modal-dialog-content">
        <div className="modal-header">
          <h2 id={titleId} className="modal-title">
            Import CSV Series
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="Close CSV import"
          >
            Close
          </button>
        </div>

        <div className="modal-body import-body">
          <form className="import-form" onSubmit={(e) => void handleSubmit(e)}>
            <div
              className={isDragging ? 'import-drop is-dragging' : 'import-drop'}
              onDragOver={(e) => {
                e.preventDefault()
                setIsDragging(true)
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setIsDragging(false)
                const dropped = e.dataTransfer.files[0]
                if (!dropped || isSaving) return
                if (fileInputRef.current) fileInputRef.current.files = e.dataTransfer.files
                void chooseFile(dropped)
              }}
            >
              <label htmlFor={fileId} className="import-label">
                CSV file
              </label>
              <input
                ref={fileInputRef}
                id={fileId}
                type="file"
                accept=".csv,text/csv"
                className="import-file"
                disabled={isSaving}
                onClick={(e) => {
                  e.currentTarget.value = '' // so an edited file can be chosen again
                }}
                onChange={(e) => {
                  const chosen = e.target.files?.[0]
                  if (chosen) void chooseFile(chosen)
                }}
              />
              <p className="descriptive-note">
                Choose or drop a file with the header <span className="mono">date,value</span> and
                one row per date, such as <span className="mono">2024-01-31,102.5</span>. At most 1
                MB and 10,000 rows.
              </p>
            </div>

            {isChecking ? (
              <div className="import-status" role="status">
                <span className="spinner" aria-hidden="true" /> Checking {file?.name}…
              </div>
            ) : null}

            {problem ? (
              <div className="notice-banner notice-banner--error import-problem" role="alert">
                <span className="notice-banner-tag notice-banner-tag--critical">Error</span>
                <div className="notice-banner-text">
                  {problem.message}
                  {problem.errors.length > 0 ? (
                    <ul className="import-errors">
                      {problem.errors.map((item) => (
                        <li key={item.row}>
                          <span className="mono">Row {item.row}</span>: {item.message}
                        </li>
                      ))}
                      {problem.errorCount > problem.errors.length ? (
                        <li>
                          {(problem.errorCount - problem.errors.length).toLocaleString('en-US')} more
                          not shown
                        </li>
                      ) : null}
                    </ul>
                  ) : null}
                </div>
              </div>
            ) : null}

            {preview ? (
              <>
                <div className="import-preview">
                  <div className="import-preview-summary">
                    <span className="mono">{preview.rows.toLocaleString('en-US')}</span> rows,{' '}
                    <span className="mono">{preview.first}</span> to{' '}
                    <span className="mono">{preview.last}</span>
                  </div>
                  <table className="stats-table import-table">
                    <caption className="sr-only">First and last rows of the file</caption>
                    <thead>
                      <tr>
                        <th scope="col">Date</th>
                        <th scope="col" className="is-num">
                          Value
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <PreviewRows points={preview.head} />
                      {preview.rows > preview.head.length + preview.tail.length ? (
                        <tr>
                          <td colSpan={2} className="import-gap">
                            {(
                              preview.rows -
                              preview.head.length -
                              preview.tail.length
                            ).toLocaleString('en-US')}{' '}
                            more rows
                          </td>
                        </tr>
                      ) : null}
                      <PreviewRows points={preview.tail} />
                    </tbody>
                  </table>
                </div>

                <fieldset className="import-kind" aria-describedby={kindHintId} disabled={isSaving}>
                  <legend className="import-label">Series type</legend>
                  <div className="import-kind-options">
                    {KIND_OPTIONS.map((option) => (
                      <label key={option.value} className="import-kind-option">
                        <input
                          type="radio"
                          name={kindName}
                          value={option.value}
                          checked={kind === option.value}
                          onChange={() => setChosenKind(option.value)}
                        />
                        {option.label}
                      </label>
                    ))}
                  </div>
                  <p id={kindHintId} className="descriptive-note">
                    {kindNote}
                  </p>
                </fieldset>

                {warnings.map((warning) => (
                  <div key={warning} className="notice-banner" role="status">
                    <span className="notice-banner-tag">Note</span>
                    <span className="notice-banner-text">{warning}</span>
                  </div>
                ))}

                <div className="import-name">
                  <label htmlFor={nameId} className="import-label">
                    Name
                  </label>
                  <div className="import-name-row">
                    <span className="mono import-prefix" aria-hidden="true">
                      CSV:
                    </span>
                    <input
                      id={nameId}
                      type="text"
                      className="text-input mono"
                      value={name}
                      maxLength={MAX_SERIES_NAME_LENGTH}
                      autoComplete="off"
                      spellCheck={false}
                      aria-invalid={!isNameValid || undefined}
                      aria-describedby={nameHintId}
                      disabled={isSaving}
                      onChange={(e) => setName(e.target.value)}
                    />
                    <button type="submit" className="btn btn-primary" disabled={!canSave}>
                      {isSaving ? 'Importing…' : existing ? 'Replace' : 'Import'}
                    </button>
                  </div>
                  <p id={nameHintId} className="descriptive-note">
                    {existing
                      ? `Replaces the stored ${existing.ticker} (${existing.kind}, ${existing.rows.toLocaleString('en-US')} rows, ${existing.first} to ${existing.last}).`
                      : '1 to 16 letters, digits, hyphens or underscores.'}
                  </p>
                </div>
              </>
            ) : null}

            {result ? (
              <div className="notice-banner import-result" role="status">
                <span className="notice-banner-tag import-tag--good">
                  {result.replaced ? 'Replaced' : 'Imported'}
                </span>
                <div className="notice-banner-text">
                  <span className="mono">{result.ticker}</span>, a {result.kind} series with{' '}
                  {result.rows.toLocaleString('en-US')} rows from{' '}
                  <span className="mono">{result.first}</span> to{' '}
                  <span className="mono">{result.last}</span>.
                  {!isResultSelected
                    ? ` It is stored but not selected: the limit is ${MAX_TICKERS} assets.`
                    : null}
                  {isResultOutOfRange ? (
                    <>
                      {' '}
                      It has no data in the current date range.{' '}
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => {
                          const today = todayIso()
                          setCustomDateRange({
                            start: result.first,
                            end: result.last < today ? result.last : today,
                          })
                        }}
                      >
                        Show its dates
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            ) : null}
          </form>

          <section className="import-stored" aria-label="Stored imported series">
            <h3 className="import-label">Stored series</h3>
            {listError ? (
              <div className="notice-banner notice-banner--error" role="alert">
                <span className="notice-banner-tag notice-banner-tag--critical">Error</span>
                <span className="notice-banner-text">{listError}</span>
              </div>
            ) : null}
            {uploadsQuery.isLoading ? (
              <p className="descriptive-note">Loading…</p>
            ) : uploadsQuery.isError ? (
              <p className="descriptive-note" role="alert">
                {hostHintFrom(uploadsQuery.error) ?? 'The list could not be loaded.'}{' '}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => void uploadsQuery.refetch()}
                >
                  Retry
                </button>
              </p>
            ) : uploads.length === 0 ? (
              <p className="descriptive-note">Nothing imported yet.</p>
            ) : (
              <ul className="import-list">
                {uploads.map((item) => {
                  const isAdded = selectedTickers.includes(item.ticker)
                  const isConfirming = confirmDelete === item.ticker
                  return (
                    <li key={item.ticker} className="import-list-row">
                      <div className="import-list-meta">
                        <span className="mono">{item.ticker}</span>
                        {item.kind === 'rate' ? <span className="kind-badge">rate</span> : null}
                        <span className="import-list-range">
                          {item.first} to {item.last}, {item.rows.toLocaleString('en-US')} rows
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={isAdded || selectedTickers.length >= MAX_TICKERS}
                        aria-label={isAdded ? `${item.ticker} is added` : `Add ${item.ticker}`}
                        onClick={() => addTicker(item.ticker, CSV_SERIES_NAME)}
                      >
                        {isAdded ? 'Added' : 'Add'}
                      </button>
                      <button
                        type="button"
                        className={isConfirming ? 'btn btn-sm btn-danger' : 'btn btn-sm'}
                        disabled={deleting !== null}
                        aria-label={
                          isConfirming ? `Confirm deleting ${item.ticker}` : `Delete ${item.ticker}`
                        }
                        onBlur={() => setConfirmDelete(null)}
                        onClick={() => void handleDelete(item.ticker)}
                      >
                        {deleting === item.ticker
                          ? 'Deleting…'
                          : isConfirming
                            ? 'Confirm'
                            : 'Delete'}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </dialog>
  )
}
