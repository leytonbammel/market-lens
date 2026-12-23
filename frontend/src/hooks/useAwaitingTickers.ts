import { createContext, useContext } from 'react'
import { isJobTerminal, tickersAwaitingData, type TickerIngestionStatus } from '../utils/ingestion.ts'

/** The loading state of every ticker, for cards that must tell "no data" from "not yet". */
export const IngestionStatusContext = createContext<Record<string, TickerIngestionStatus>>({})

/** Which of `tickers` may still get data; `isFetching` is the state of the card's own query. */
export function useAwaitingTickers(tickers: readonly string[], isFetching: boolean): string[] {
  const statuses = useContext(IngestionStatusContext)
  // While anything loads, results of finished jobs are refetched with a short delay.
  const isAnyUnfinished = Object.values(statuses).some((entry) => !isJobTerminal(entry.state))
  return tickersAwaitingData(tickers, statuses, isAnyUnfinished || isFetching)
}
