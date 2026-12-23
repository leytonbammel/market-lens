import type { DatePresetMode, DateRange } from './dates.ts'
import { inferPresetFromRange, isValidIsoDate, todayIso } from './dates.ts'
import { MAX_TICKERS, TICKER_RE } from './presets.ts'

export interface FocusPair {
  a: string
  b: string
}

export interface ParsedUrlState {
  hasParams: boolean
  selectedTickers?: string[]
  datePreset?: DatePresetMode
  customDateRange?: DateRange
  window?: number
  focusPair?: FocusPair | null
}

export interface SerializableUrlState {
  selectedTickers: string[]
  dateRange: DateRange
  window: number
  focusPair: FocusPair | null
}

const VALID_MIN_WINDOW = 10
const VALID_MAX_WINDOW = 365

function parseTickerList(raw: string): string[] {
  const unique: string[] = []
  for (const part of raw.split(',')) {
    const trimmed = part.trim()
    if (!trimmed || !TICKER_RE.test(trimmed)) continue
    if (!unique.includes(trimmed)) {
      unique.push(trimmed)
      if (unique.length >= MAX_TICKERS) break
    }
  }
  return unique
}

export function parseUrlState(search: string, today: string = todayIso()): ParsedUrlState {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const result: ParsedUrlState = { hasParams: false }

  const rawTickers = params.get('t')
  if (rawTickers !== null) {
    result.hasParams = true
    result.selectedTickers = parseTickerList(rawTickers)
  }

  const rawStart = params.get('start')
  const rawEnd = params.get('end')
  if (rawStart && rawEnd && isValidIsoDate(rawStart) && isValidIsoDate(rawEnd) && rawStart <= rawEnd) {
    result.hasParams = true
    const inferred = inferPresetFromRange(rawStart, rawEnd, today)
    result.datePreset = inferred
    result.customDateRange = { start: rawStart, end: rawEnd }
  }

  const rawWindow = params.get('w')
  if (rawWindow !== null && /^\d+$/.test(rawWindow.trim())) {
    const parsedWindow = Number(rawWindow.trim())
    if (parsedWindow >= VALID_MIN_WINDOW && parsedWindow <= VALID_MAX_WINDOW) {
      result.hasParams = true
      result.window = parsedWindow
    }
  }

  const rawPair = params.get('pair')
  if (rawPair !== null) {
    result.hasParams = true
    const parts = rawPair.split(',').map((p) => p.trim()).filter(Boolean)
    if (
      parts.length === 2 &&
      parts[0] !== parts[1] &&
      TICKER_RE.test(parts[0]) &&
      TICKER_RE.test(parts[1])
    ) {
      const allowed = result.selectedTickers
      if (!allowed || (allowed.includes(parts[0]) && allowed.includes(parts[1]))) {
        result.focusPair = { a: parts[0], b: parts[1] }
      } else {
        result.focusPair = null
      }
    } else {
      result.focusPair = null
    }
  } else if (result.selectedTickers !== undefined) {
    // URL explicitly specifies tickers without a pair -> clear stale persisted pair if invalid later
    result.focusPair = null
  }

  return result
}

export function serializeUrlState(state: SerializableUrlState): string {
  const parts: string[] = []
  if (state.selectedTickers.length > 0) {
    parts.push(`t=${state.selectedTickers.map(encodeURIComponent).join(',')}`)
  }
  parts.push(`start=${encodeURIComponent(state.dateRange.start)}`)
  parts.push(`end=${encodeURIComponent(state.dateRange.end)}`)
  parts.push(`w=${encodeURIComponent(String(state.window))}`)
  if (state.focusPair) {
    parts.push(
      `pair=${encodeURIComponent(state.focusPair.a)},${encodeURIComponent(state.focusPair.b)}`
    )
  }
  return `?${parts.join('&')}`
}
