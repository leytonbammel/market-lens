import { describe, expect, it } from 'vitest'
import { formatChipTooltip, formatCoverageSummary, latestCoverageDate } from '../src/utils/coverage.ts'

describe('asset coverage tooltip formatting', () => {
  it('formats coverage with a "Data as of" date, range, and row count', () => {
    const summary = formatCoverageSummary({
      ticker: 'SPY',
      first: '2020-01-02',
      last: '2026-12-22',
      rows: 1752,
    })
    expect(summary).toBe('Data as of 2026-12-22 (2020-01-02 to 2026-12-22, 1,752 rows)')
  })

  it('returns null when coverage is absent or has zero rows', () => {
    expect(formatCoverageSummary(null)).toBeNull()
    expect(formatCoverageSummary(undefined)).toBeNull()
    expect(
      formatCoverageSummary({ ticker: 'SPY', first: '2020-01-02', last: '2020-01-02', rows: 0 })
    ).toBeNull()
  })

  it('combines name, coverage, and status detail in chip tooltip', () => {
    const tooltip = formatChipTooltip(
      'SPY',
      'SPDR S&P 500 ETF',
      { ticker: 'SPY', first: '2020-01-02', last: '2026-12-22', rows: 1752 },
      null
    )
    expect(tooltip).toBe(
      'SPDR S&P 500 ETF — Data as of 2026-12-22 (2020-01-02 to 2026-12-22, 1,752 rows)'
    )
  })

  it('falls back to ticker when no metadata is available', () => {
    expect(formatChipTooltip('SPY', undefined, undefined, null)).toBe('SPY')
  })

  it('finds the newest stored date, ignoring empty rows', () => {
    const row = (last: string, rows = 5) => ({ ticker: 'X', first: '2020-01-01', last, rows })
    expect(latestCoverageDate([row('2026-11-01'), row('2026-12-22'), row('2027-01-01', 0)])).toBe(
      '2026-12-22'
    )
    expect(latestCoverageDate(undefined)).toBeNull()
  })
})
