/** The longest query `GET /assets/search` accepts. */
export const MAX_SEARCH_LENGTH = 100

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

function isExactMatch(ticker: string, query: string): boolean {
  // Yahoo writes the share class BRK.B as BRK-B.
  const wanted = query.trim().toUpperCase().replace(/^([A-Z]{1,5})\.([AB])$/, '$1-$2')
  return ticker.toUpperCase() === wanted
}

/**
 * Whether Enter, pressed before the results arrived, may add the first option. A FRED match
 * must be typed in full, prefix included: the server also returns loose FRED matches, and
 * nothing else while Yahoo is down.
 */
export function canAutoAdd(
  option: { ticker: string } | undefined,
  query: string,
  remoteResults: readonly { ticker: string }[],
  isError: boolean
): boolean {
  if (!option || isError) return false
  if (isExactMatch(option.ticker, query)) return true
  return (
    !option.ticker.startsWith('FRED:') &&
    remoteResults.some((result) => result.ticker === option.ticker)
  )
}

/** The same options, but a ticker typed in full comes first, so Enter adds that one. */
export function promoteExactMatch<T extends { ticker: string }>(options: T[], query: string): T[] {
  const index = options.findIndex((option) => isExactMatch(option.ticker, query))
  if (index <= 0) return options
  return [options[index], ...options.slice(0, index), ...options.slice(index + 1)]
}
