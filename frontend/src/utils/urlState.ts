import type { DatePreset, DatePresetMode, DateRange } from './dates.ts'
import {
  DATE_PRESETS,
  normalizeCustomRange,
  resolvePresetRange,
  todayIso,
} from './dates.ts'
import { sanitizeTickers, TICKER_RE } from './presets.ts'
import type { DashboardView } from './views.ts'
import { parseViewParam } from './views.ts'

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
  activeView?: DashboardView
}

export interface SerializableUrlState {
  selectedTickers: string[]
  datePreset: DatePresetMode
  dateRange: DateRange
  window: number
  focusPair: FocusPair | null
  activeView?: DashboardView
}

const VALID_MIN_WINDOW = 10
const VALID_MAX_WINDOW = 365

function isDatePreset(value: string): value is DatePreset {
  return (DATE_PRESETS as readonly string[]).includes(value)
}

export function parseUrlState(search: string, today: string = todayIso()): ParsedUrlState {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const result: ParsedUrlState = { hasParams: false }

  const rawTickers = params.get('t')
  if (rawTickers !== null) {
    result.hasParams = true
    result.selectedTickers = sanitizeTickers(rawTickers.split(','))
  }

  // Prefer relative `range=1Y` preset over absolute `start`/`end` when present and valid.
  const rawRange = params.get('range')?.trim().toUpperCase()
  const rawStart = params.get('start')
  const rawEnd = params.get('end')
  if (rawRange && isDatePreset(rawRange)) {
    result.hasParams = true
    result.datePreset = rawRange
    result.customDateRange = resolvePresetRange(rawRange, today)
  } else if (rawStart && rawEnd) {
    const custom = normalizeCustomRange(rawStart, rawEnd, today)
    if (custom) {
      result.hasParams = true
      result.datePreset = 'custom'
      result.customDateRange = custom
    }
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
    const parts = rawPair
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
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
    result.focusPair = null
  }

  const parsedView = parseViewParam(params.get('view'))
  if (parsedView !== undefined) {
    result.hasParams = true
    result.activeView = parsedView
  }

  return result
}

export function serializeUrlState(state: SerializableUrlState): string {
  const parts: string[] = []
  if (state.selectedTickers.length > 0) {
    parts.push(`t=${state.selectedTickers.map(encodeURIComponent).join(',')}`)
  }
  if (state.datePreset !== 'custom') {
    parts.push(`range=${encodeURIComponent(state.datePreset)}`)
  } else {
    parts.push(`start=${encodeURIComponent(state.dateRange.start)}`)
    parts.push(`end=${encodeURIComponent(state.dateRange.end)}`)
  }
  parts.push(`w=${encodeURIComponent(String(state.window))}`)
  if (state.focusPair) {
    parts.push(
      `pair=${encodeURIComponent(state.focusPair.a)},${encodeURIComponent(state.focusPair.b)}`
    )
  }
  if (state.activeView !== undefined) {
    parts.push(`view=${encodeURIComponent(state.activeView)}`)
  }
  return `?${parts.join('&')}`
}
