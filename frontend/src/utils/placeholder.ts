interface PreviousQuery {
  queryKey: readonly unknown[]
}

type Placeholder<T> = (
  previous: T | undefined,
  previousQuery: PreviousQuery | undefined
) => T | undefined

/**
 * Keep showing the last result while a new range or window loads, but only for the same
 * ordered pair: cards take their labels from the current pair, so another pair's data
 * would be mislabelled. Expects query keys of the form [name, a, b, ...].
 */
export function keepForSamePair<T>(a: string | null, b: string | null): Placeholder<T> {
  return (previous, previousQuery) =>
    previousQuery && previousQuery.queryKey[1] === a && previousQuery.queryKey[2] === b
      ? previous
      : undefined
}

/**
 * As above for a list of tickers, when assets were only added or only removed. Expects
 * query keys of the form [name, tickers, ...].
 */
export function keepForSameBasket<T>(tickers: string[]): Placeholder<T> {
  return (previous, previousQuery) => {
    const before = previousQuery?.queryKey[1]
    if (!Array.isArray(before) || before.length === 0) return undefined
    const related =
      before.every((t) => tickers.includes(t)) || tickers.every((t) => before.includes(t))
    return related ? previous : undefined
  }
}
