import type { AssetCoverage } from '../api/marketApi.ts'

export function formatCoverageSummary(coverage: AssetCoverage | null | undefined): string | null {
  if (!coverage || coverage.rows <= 0) return null
  const obsLabel = coverage.rows === 1 ? '1 row' : `${coverage.rows.toLocaleString('en-US')} rows`
  return `Data as of ${coverage.last} (${coverage.first} to ${coverage.last}, ${obsLabel})`
}

/** Newest stored date across assets; assets that end earlier say so on their own chip. */
export function latestCoverageDate(rows: readonly AssetCoverage[] | null | undefined): string | null {
  let latest: string | null = null
  for (const row of rows ?? []) {
    if (row.rows > 0 && (latest === null || row.last > latest)) latest = row.last
  }
  return latest
}

export function formatChipTooltip(
  ticker: string,
  name: string | undefined,
  coverage: AssetCoverage | null | undefined,
  statusDetail: string | null | undefined
): string {
  const parts = [name, formatCoverageSummary(coverage), statusDetail].filter(Boolean)
  return parts.length > 0 ? parts.join(' — ') : ticker
}
