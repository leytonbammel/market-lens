export function getHighlightedOptionIndex(
  activeIndex: number,
  optionsLength: number,
  hasQuery: boolean,
  isRemoteSettled: boolean
): number {
  if (optionsLength <= 0) return -1
  if (activeIndex >= 0 && activeIndex < optionsLength) return activeIndex
  return hasQuery && isRemoteSettled ? 0 : -1
}

/** The same options, but a ticker typed in full comes first, so Enter adds that one. */
export function promoteExactMatch<T extends { ticker: string }>(options: T[], query: string): T[] {
  // Yahoo writes the share class BRK.B as BRK-B.
  const wanted = query.trim().toUpperCase().replace(/^([A-Z]{1,5})\.([AB])$/, '$1-$2')
  const index = options.findIndex((option) => option.ticker.toUpperCase() === wanted)
  if (index <= 0) return options
  return [options[index], ...options.slice(0, index), ...options.slice(index + 1)]
}
