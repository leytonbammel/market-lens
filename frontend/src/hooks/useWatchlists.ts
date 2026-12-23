import { create } from 'zustand'
import {
  loadWatchlistsFromStorage,
  persistDeleteWatchlist,
  persistUpsertWatchlist,
  SavedWatchlist,
  WatchlistMutationResult,
  WATCHLISTS_STORAGE_KEY,
} from '../utils/watchlists.ts'

export interface WatchlistsStore {
  watchlists: SavedWatchlist[]
  saveWatchlist: (
    name: string,
    tickers: string[],
    tickerNames: Record<string, string>
  ) => WatchlistMutationResult
  removeWatchlist: (id: string) => WatchlistMutationResult
  reloadFromStorage: () => void
}

export const useWatchlistsStore = create<WatchlistsStore>((set) => ({
  watchlists: loadWatchlistsFromStorage(),

  saveWatchlist: (name, tickers, tickerNames) => {
    const result = persistUpsertWatchlist(name, tickers, tickerNames)
    set({ watchlists: result.watchlists })
    return result
  },

  removeWatchlist: (id) => {
    const result = persistDeleteWatchlist(id)
    set({ watchlists: result.watchlists })
    return result
  },

  reloadFromStorage: () => {
    set({ watchlists: loadWatchlistsFromStorage() })
  },
}))

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key === null || event.key === WATCHLISTS_STORAGE_KEY) {
      useWatchlistsStore.getState().reloadFromStorage()
    }
  })
}
