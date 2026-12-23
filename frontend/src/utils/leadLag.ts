import type { LeadLagRow } from '../api/marketApi.ts'
import type { FocusPair } from './urlState.ts'

export function countSignificantPairs(pairs: readonly LeadLagRow[]): number {
  let count = 0
  for (const row of pairs) {
    if (row.significant) count += 1
  }
  return count
}

export function filterLeadLagPairs(
  pairs: readonly LeadLagRow[],
  showNonSignificant: boolean
): LeadLagRow[] {
  if (showNonSignificant) return [...pairs]
  return pairs.filter((row) => row.significant)
}

export function formatLagObs(lag: number): string {
  const absLag = Math.abs(Math.round(lag))
  return `${absLag} obs`
}

export function isLeadLagPairSelected(
  row: Pick<LeadLagRow, 'leader' | 'follower'>,
  focusPair: FocusPair | null
): boolean {
  if (!focusPair) return false
  return (
    (focusPair.a === row.leader && focusPair.b === row.follower) ||
    (focusPair.a === row.follower && focusPair.b === row.leader)
  )
}
