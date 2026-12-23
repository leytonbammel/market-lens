import { invalidHostHint } from './apiErrors.ts'
import type { SeriesKind } from './pairChart.ts'

export const MAX_UPLOAD_BYTES = 1024 * 1024
export const MAX_SERIES_NAME_LENGTH = 16

export interface UploadedSeries {
  ticker: string
  first: string
  last: string
  rows: number
  kind: SeriesKind
}

export interface UploadRowError {
  row: number
  message: string
}

export interface UploadProblem {
  message: string
  errors: UploadRowError[]
  /** All bad rows; `errors` lists only the first of them. */
  errorCount: number
}

/** A name the API accepts, taken from the file name, or '' when nothing usable is left. */
export function suggestSeriesName(fileName: string): string {
  return fileName
    .replace(/\.[^.]*$/, '')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^[_-]+/, '')
    .slice(0, MAX_SERIES_NAME_LENGTH)
    .replace(/[_-]+$/, '')
}

/** The user's choice, else a rate if the file looks like one or replaces a stored rate. */
export function resolveSeriesKind(
  chosen: SeriesKind | null,
  suggested: SeriesKind,
  stored: SeriesKind | undefined
): SeriesKind {
  return chosen ?? (suggested === 'rate' || stored === 'rate' ? 'rate' : 'price')
}

function isRowError(value: unknown): value is UploadRowError {
  const item = value as Partial<UploadRowError> | null
  return typeof item?.row === 'number' && typeof item.message === 'string'
}

/** Proxies answer with HTML and the API with JSON, so the body can be anything. */
export function parseUploadError(status: number, body: string): UploadProblem {
  let detail: unknown
  try {
    detail = (JSON.parse(body) as { detail?: unknown } | null)?.detail
  } catch {
    detail = undefined
  }

  if (typeof detail === 'string') return { message: detail, errors: [], errorCount: 0 }
  if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
    const { message, errors, error_count: count } = detail as Record<string, unknown>
    const rows = Array.isArray(errors) ? errors.filter(isRowError) : []
    return {
      message: typeof message === 'string' ? message : 'The file was rejected.',
      errors: rows,
      errorCount: typeof count === 'number' ? count : rows.length,
    }
  }

  let message = invalidHostHint(status, body) ?? 'The request was rejected.'
  if (status === 413) message = 'The file is larger than 1 MB.'
  else if (status >= 500) message = 'The server could not process the request. Try again.'
  return { message, errors: [], errorCount: 0 }
}

export function findUploads(
  uploads: readonly UploadedSeries[],
  query: string
): UploadedSeries[] {
  const needle = query.trim().toLowerCase()
  return uploads.filter((item) => item.ticker.toLowerCase().includes(needle))
}

/** ISO dates compare as strings. */
export function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && bStart <= aEnd
}
