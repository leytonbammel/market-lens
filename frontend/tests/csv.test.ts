import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildAssetStatsCsv,
  buildMatrixCsv,
  escapeCsvCell,
  isNumericString,
} from '../src/utils/csv.ts'

describe('CSV export utilities', () => {
  it('escapes commas, quotes, and newlines per RFC 4180', () => {
    assert.equal(escapeCsvCell('SPY'), 'SPY')
    assert.equal(escapeCsvCell('CL=F'), 'CL=F')
    assert.equal(escapeCsvCell('^GSPC'), '^GSPC')
    assert.equal(escapeCsvCell(null), '')
    assert.equal(escapeCsvCell('A,B'), '"A,B"')
    assert.equal(escapeCsvCell('Say "hi"'), '"Say ""hi"""')
    assert.equal(escapeCsvCell('line1\nline2'), '"line1\nline2"')
  })

  it('guards formula-injection payloads in text/ticker cells without altering numbers or numeric strings', () => {
    assert.equal(isNumericString('-0.2500'), true)
    assert.equal(isNumericString('+0.1800'), true)
    assert.equal(isNumericString('-1.2e-5'), true)
    assert.equal(isNumericString('=1+1'), false)
    assert.equal(isNumericString('-A1'), false)

    // Numbers and numeric strings are never prefixed
    assert.equal(escapeCsvCell(-0.25), '-0.25')
    assert.equal(escapeCsvCell('-0.2500'), '-0.2500')
    assert.equal(escapeCsvCell('+0.1800'), '+0.1800')

    // Formula payloads in text/ticker cells are neutralized with a leading apostrophe
    assert.equal(escapeCsvCell('=CMD|calc'), "'=CMD|calc")
    assert.equal(escapeCsvCell('+HYPERLINK("http://x")'), "\"'+HYPERLINK(\"\"http://x\"\")\"")
    assert.equal(escapeCsvCell('-2+3+cmd'), "'-2+3+cmd")
    assert.equal(escapeCsvCell('@SUM(1,2)'), "\"'@SUM(1,2)\"")
    assert.equal(escapeCsvCell('\t=1+1'), "'\t=1+1")
    assert.equal(escapeCsvCell(' =1+1'), "' =1+1")
  })

  it('serializes correlation and change matrices in exact ticker order', () => {
    const csv = buildMatrixCsv(
      ['TLT', 'SPY'],
      {
        TLT: { TLT: 1, SPY: -0.25 },
        SPY: { TLT: -0.25, SPY: 1 },
      },
      'corr'
    )
    const lines = csv.trim().split('\r\n')
    assert.deepEqual(lines, [
      'Ticker (Correlation),TLT,SPY',
      'TLT,1.0000,-0.2500',
      'SPY,-0.2500,1.0000',
    ])

    const changeCsv = buildMatrixCsv(
      ['TLT', 'SPY'],
      {
        TLT: { TLT: 0, SPY: null },
        SPY: { TLT: null, SPY: 0 },
      },
      'change'
    )
    const changeLines = changeCsv.trim().split('\r\n')
    assert.deepEqual(changeLines, [
      'Ticker (Delta vs Prior),TLT,SPY',
      'TLT,0.0000,',
      'SPY,,0.0000',
    ])
  })

  it('serializes asset stats rows including nullable rate fields', () => {
    const csv = buildAssetStatsCsv([
      {
        ticker: 'SPY',
        kind: 'price',
        observations: 252,
        start: '2025-01-02',
        end: '2025-12-31',
        last: 580.12,
        total_return: 0.145,
        ann_return: 0.146,
        ann_vol: 0.152,
        sharpe: 0.96,
        max_drawdown: -0.084,
        change: 73.4,
      },
      {
        ticker: 'FRED:DGS10',
        kind: 'rate',
        observations: 250,
        start: '2025-01-02',
        end: '2025-12-31',
        last: 4.25,
        total_return: null,
        ann_return: null,
        ann_vol: 0.88,
        sharpe: null,
        max_drawdown: null,
        change: 0.35,
      },
    ])
    const lines = csv.trim().split('\r\n')
    assert.equal(
      lines[0],
      'Ticker,Kind,Start,End,Observations,Last,Change,Total Return,Annualized Return,Annualized Volatility,Sharpe Ratio,Max Drawdown'
    )
    assert.equal(lines[1], 'SPY,price,2025-01-02,2025-12-31,252,580.12,73.4,0.145,0.146,0.152,0.96,-0.084')
    assert.equal(lines[2], 'FRED:DGS10,rate,2025-01-02,2025-12-31,250,4.25,0.35,,,0.88,,')
  })
})
