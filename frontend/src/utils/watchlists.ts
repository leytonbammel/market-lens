import { getKnownTickerName, MAX_TICKERS } from './presets.ts'
import type { PresetAsset } from './presets.ts'

export const WATCHLISTS_STORAGE_KEY = 'marketlens-watchlists-v1'
export const MAX_WATCHLIST_NAME_LENGTH = 48

export interface StorageLike {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
}

export interface SavedWatchlist {
  id: string
  name: string
  tickers: string[]
  tickerNames: Record<string, string>
  savedAt: string
}

export interface WatchlistMutationResult {
  ok: boolean
  watchlists: SavedWatchlist[]
  error: string | null
}

export function normalizeWatchlistName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, MAX_WATCHLIST_NAME_LENGTH)
}

export function parseWatchlists(raw: string | null | undefined): SavedWatchlist[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const valid: SavedWatchlist[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Record<string, unknown>
      const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : null
      const name = typeof rec.name === 'string' ? normalizeWatchlistName(rec.name) : ''
      if (!id || !name || !Array.isArray(rec.tickers)) continue

      const tickers: string[] = []
      for (const t of rec.tickers) {
        if (typeof t !== 'string') continue
        const clean = t.trim()
        if (clean && !tickers.includes(clean)) {
          tickers.push(clean)
        }
        if (tickers.length >= MAX_TICKERS) break
      }
      if (tickers.length === 0) continue

      const rawNames =
        rec.tickerNames && typeof rec.tickerNames === 'object'
          ? (rec.tickerNames as Record<string, unknown>)
          : {}
      const tickerNames: Record<string, string> = {}
      for (const ticker of tickers) {
        const candidate = rawNames[ticker]
        if (typeof candidate === 'string' && candidate.trim()) {
          tickerNames[ticker] = candidate.trim()
        } else {
          const known = getKnownTickerName(ticker)
          if (known) tickerNames[ticker] = known
        }
      }

      const savedAt =
        typeof rec.savedAt === 'string' && rec.savedAt ? rec.savedAt : new Date(0).toISOString()

      valid.push({ id, name, tickers, tickerNames, savedAt })
    }
    return valid
  } catch {
    return []
  }
}

export function upsertWatchlist(
  existing: SavedWatchlist[],
  rawName: string,
  tickers: string[],
  tickerNames: Record<string, string>,
  nowIso = new Date().toISOString()
): SavedWatchlist[] {
  const name = normalizeWatchlistName(rawName)
  const cleanTickers = Array.from(
    new Set(tickers.map((t) => t.trim()).filter(Boolean))
  ).slice(0, MAX_TICKERS)
  if (!name || cleanTickers.length === 0) return existing

  const cleanNames: Record<string, string> = {}
  for (const t of cleanTickers) {
    const resolved = tickerNames[t] ?? getKnownTickerName(t)
    if (resolved) cleanNames[t] = resolved
  }

  const lower = name.toLowerCase()
  const matchIdx = existing.findIndex((item) => item.name.toLowerCase() === lower)
  const id =
    matchIdx >= 0
      ? existing[matchIdx].id
      : `wl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

  const nextEntry: SavedWatchlist = {
    id,
    name,
    tickers: cleanTickers,
    tickerNames: cleanNames,
    savedAt: nowIso,
  }

  if (matchIdx >= 0) {
    const rest = existing.filter((_, idx) => idx !== matchIdx)
    return [nextEntry, ...rest]
  }
  return [nextEntry, ...existing]
}

export function deleteWatchlist(existing: SavedWatchlist[], id: string): SavedWatchlist[] {
  return existing.filter((item) => item.id !== id)
}

export function watchlistToPresetAssets(watchlist: SavedWatchlist): PresetAsset[] {
  return watchlist.tickers.map((ticker) => ({
    ticker,
    name: watchlist.tickerNames[ticker] ?? getKnownTickerName(ticker) ?? ticker,
  }))
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function loadWatchlistsFromStorage(storage: StorageLike | null = getDefaultStorage()): SavedWatchlist[] {
  if (!storage) return []
  try {
    return parseWatchlists(storage.getItem(WATCHLISTS_STORAGE_KEY))
  } catch {
    return []
  }
}

export function saveWatchlistsToStorage(
  watchlists: SavedWatchlist[],
  storage: StorageLike | null = getDefaultStorage()
): boolean {
  if (!storage) return false
  try {
    storage.setItem(WATCHLISTS_STORAGE_KEY, JSON.stringify(watchlists))
    return true
  } catch {
    return false
  }
}

export function persistUpsertWatchlist(
  rawName: string,
  tickers: string[],
  tickerNames: Record<string, string>,
  storage: StorageLike | null = getDefaultStorage(),
  nowIso = new Date().toISOString()
): WatchlistMutationResult {
  const latest = loadWatchlistsFromStorage(storage)
  const next = upsertWatchlist(latest, rawName, tickers, tickerNames, nowIso)
  if (next === latest) {
    return {
      ok: false,
      watchlists: latest,
      error: 'Enter a watchlist name and select at least one ticker.',
    }
  }
  if (!saveWatchlistsToStorage(next, storage)) {
    return {
      ok: false,
      watchlists: latest,
      error: 'Failed to save watchlist — browser storage is full or unavailable.',
    }
  }
  return { ok: true, watchlists: next, error: null }
}

export function persistDeleteWatchlist(
  id: string,
  storage: StorageLike | null = getDefaultStorage()
): WatchlistMutationResult {
  const latest = loadWatchlistsFromStorage(storage)
  const next = deleteWatchlist(latest, id)
  if (!saveWatchlistsToStorage(next, storage)) {
    return {
      ok: false,
      watchlists: latest,
      error: 'Failed to update saved watchlists — browser storage is unavailable.',
    }
  }
  return { ok: true, watchlists: next, error: null }
}
