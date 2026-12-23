import { create } from 'zustand'
import {
  deleteWatchlist,
  loadWatchlistsFromStorage,
  SavedWatchlist,
  saveWatchlistsToStorage,
  upsertWatchlist,
} from '../utils/watchlists.ts'

export interface WatchlistsStore {
  watchlists: SavedWatchlist[]
  saveWatchlist: (name: string, tickers: string[], tickerNames: Record<string, string>) => boolean
  removeWatchlist: (id: string) => void
  reloadFromStorage: () => void
}

export const useWatchlistsStore = create<WatchlistsStore>((set, get) => ({
  watchlists: loadWatchlistsFromStorage(),

  saveWatchlist: (name, tickers, tickerNames) => {
    const prev = get().watchlists
    const next = upsertWatchlist(prev, name, tickers, tickerNames)
    if (next === prev) return false
    saveWatchlistsToStorage(next)
    set({ watchlists: next })
    return true
  },

  removeWatchlist: (id) => {
    const next = deleteWatchlist(get().watchlists, id)
    saveWatchlistsToStorage(next)
    set({ watchlists: next })
  },

  reloadFromStorage: () => {
    set({ watchlists: loadWatchlistsFromStorage() })
  },
}))
