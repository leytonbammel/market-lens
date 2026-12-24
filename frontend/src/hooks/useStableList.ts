import { useState, type MutableRefObject } from 'react'

/**
 * `items`, but when they change for the same query, `keep` merges them into the rows on
 * screen. `keepIndexRef` is the last row that must stay in place, or -1: set it in a layout
 * effect, so that it always describes the rows the user sees.
 */
export function useStableList<T>(
  query: string,
  items: T[],
  keepIndexRef: MutableRefObject<number>,
  keep: (shown: T[], next: T[], keepIndex: number) => T[]
): T[] {
  const [list, setList] = useState({ query, items, shown: items })
  if (list.query === query && list.items === items) return list.shown
  const shown = list.query === query ? keep(list.shown, items, keepIndexRef.current) : items
  setList({ query, items, shown })
  return shown
}
