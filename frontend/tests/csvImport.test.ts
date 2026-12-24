import { describe, expect, it } from 'vitest'
import {
  findUploads,
  parseUploadError,
  rangesOverlap,
  resolveSeriesKind,
  suggestSeriesName,
} from '../src/utils/csvImport.ts'
import { inferLagUnit } from '../src/utils/ccf.ts'
import { escapeCsvCell } from '../src/utils/csv.ts'
import { groupLoadBatches, findTickersNeedingLoad } from '../src/utils/ingestion.ts'
import { buildStaticPaletteItems, filterPaletteItems } from '../src/utils/palette.ts'
import { CSV_NAME_RE, isCsvTicker, sanitizeTickers } from '../src/utils/presets.ts'
import { parseUrlState, serializeUrlState } from '../src/utils/urlState.ts'

const UPLOADS = [{ ticker: 'CSV:My_fund', first: '2024-01-02', last: '2024-06-28', rows: 120, kind: 'price' as const }]

describe('imported series tickers', () => {
  it('accepts exactly what the API accepts', () => {
    const good = ['CSV:a', 'CSV:My_fund-2', `CSV:${'a'.repeat(16)}`]
    expect(sanitizeTickers(good)).toEqual(good)
    const bad = ['CSV:', `CSV:${'a'.repeat(17)}`, 'CSV:a.b', 'CSV:^x', 'csv:a', 'FRED:CSV:a', 'xCSV:a', 'CSV:a/b']
    expect(sanitizeTickers(bad)).toEqual([])
    expect(isCsvTicker('CSV:a')).toBe(true)
    expect(isCsvTicker('CSV')).toBe(false)
  })

  it('are never part of a load request', () => {
    const batches = groupLoadBatches(['SPY', 'CSV:fund'], {}, '2024-01-01', '2024-12-31')
    expect(batches.map((b) => b.tickers)).toEqual([['SPY']])
    expect(groupLoadBatches(['CSV:fund'], {}, '2024-01-01', '2024-12-31')).toEqual([])
    expect(findTickersNeedingLoad(['CSV:fund'], {}, '2024-01-01', '2024-12-31')).toEqual([])
  })

  it('survive the shareable URL', () => {
    const search = serializeUrlState({
      selectedTickers: ['SPY', 'CSV:My_fund'],
      datePreset: '1Y',
      dateRange: { start: '2024-01-01', end: '2024-12-31' },
      window: 90,
      focusPair: { a: 'CSV:My_fund', b: 'SPY' },
    })
    const parsed = parseUrlState(search, '2024-12-31')
    expect(parsed.selectedTickers).toEqual(['SPY', 'CSV:My_fund'])
    expect(parsed.focusPair).toEqual({ a: 'CSV:My_fund', b: 'SPY' })
  })

  it('are not mistaken for crypto pairs, and export as inert text', () => {
    expect(inferLagUnit('CSV:FOO-USD', 'BTC-USD')).toBe('trading day')
    expect(escapeCsvCell('CSV:-1')).toBe('CSV:-1')
  })
})

describe('csv import helpers', () => {
  it('suggests a valid name from the file name', () => {
    expect(suggestSeriesName('My fund (2024).csv')).toBe('My_fund_2024')
    expect(suggestSeriesName('a-very-long-file-name-indeed.CSV')).toBe('a-very-long-file')
    expect(suggestSeriesName('=cmd|x.csv')).toBe('cmd_x')
    expect(suggestSeriesName('日本.csv')).toBe('')
    for (const name of ['data.csv', '--x--.csv', '1234567890123456_x.csv']) {
      expect(suggestSeriesName(name)).toMatch(CSV_NAME_RE)
    }
  })

  it('reads every shape of upload error', () => {
    const rows = [{ row: 3, message: 'value is empty' }]
    const body = JSON.stringify({ detail: { message: '1 row has a problem.', errors: rows, error_count: 4 } })
    expect(parseUploadError(422, body)).toEqual({ message: '1 row has a problem.', errors: rows, errorCount: 4 })
    expect(parseUploadError(409, '{"detail":"Too many."}').message).toBe('Too many.')
    expect(parseUploadError(413, '<html>413</html>').message).toMatch(/1 MB/)
    expect(parseUploadError(500, 'Internal Server Error').message).toMatch(/server/i)
    expect(parseUploadError(422, '{"detail":[{"msg":"x"}]}').errors).toEqual([])
    expect(parseUploadError(422, '{"detail":{"message":5,"errors":[{"row":"x"},null]}}').errors).toEqual([])
  })

  it('finds uploads by any part of the ticker', () => {
    expect(findUploads(UPLOADS, '')).toEqual(UPLOADS)
    expect(findUploads(UPLOADS, 'FUND')).toEqual(UPLOADS)
    expect(findUploads(UPLOADS, 'csv')).toEqual(UPLOADS)
    expect(findUploads(UPLOADS, 'spy')).toEqual([])
  })

  it('pre-selects the series type without overriding a choice', () => {
    expect(resolveSeriesKind(null, 'price', undefined)).toBe('price')
    expect(resolveSeriesKind(null, 'rate', undefined)).toBe('rate')
    expect(resolveSeriesKind(null, 'rate', 'price')).toBe('rate')
    // A yield that never touches zero must not turn into a price when its file is updated.
    expect(resolveSeriesKind(null, 'price', 'rate')).toBe('rate')
    expect(resolveSeriesKind('price', 'rate', 'rate')).toBe('price')
    expect(resolveSeriesKind('rate', 'price', 'price')).toBe('rate')
  })

  it('compares ranges', () => {
    expect(rangesOverlap('2024-01-01', '2024-02-01', '2024-02-01', '2024-03-01')).toBe(true)
    expect(rangesOverlap('2024-01-01', '2024-01-31', '2024-02-01', '2024-03-01')).toBe(false)
  })
})

describe('palette', () => {
  it('offers the import action and stored series', () => {
    const items = buildStaticPaletteItems({
      activeView: 'overview',
      resolvedTheme: 'dark',
      selectedTickers: [],
      focusPair: null,
      uploads: UPLOADS,
    })
    expect(filterPaletteItems(items, 'import csv')[0].id).toBe('action:import-csv')
    expect(filterPaletteItems(items, 'my_fund')[0].payload).toEqual({
      kind: 'asset',
      ticker: 'CSV:My_fund',
      name: 'Imported series',
    })
  })
})
