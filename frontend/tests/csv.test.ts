import { describe, expect, it } from 'vitest'
import {
  buildAssetStatsCsv,
  buildMatrixCsv,
  escapeCsvCell,
  isNumericString,
} from '../src/utils/csv.ts'

describe('CSV export utilities', () => {
  it('says which risk-free rate each Sharpe ratio uses', () => {
    const row = {
      ticker: 'SPY',
      kind: 'price' as const,
      investable: true,
      observations: 2,
      start: '2025-01-02',
      end: '2025-12-31',
      last: 1,
      total_return: 0,
      ann_return: 0,
      ann_vol: 0.1,
      sharpe: 0,
      max_drawdown: 0,
      change: 0,
      currency: 'USD',
      risk_free: null,
    }
    const missing = { ticker: 'FRED:DTB3', currency: 'USD', rate: null }
    const lines = buildAssetStatsCsv([row, { ...row, sharpe: null, risk_free: missing }]).split('\r\n')
    expect(lines[1]).toMatch(/,USD,0,$/)
    expect(lines[2]).toMatch(/,USD,,FRED:DTB3$/)
  })

  it('escapes commas, quotes, and newlines per RFC 4180', () => {
    expect(escapeCsvCell('SPY')).toBe('SPY')
    expect(escapeCsvCell('CL=F')).toBe('CL=F')
    expect(escapeCsvCell('^GSPC')).toBe('^GSPC')
    expect(escapeCsvCell(null)).toBe('')
    expect(escapeCsvCell('A,B')).toBe('"A,B"')
    expect(escapeCsvCell('Say "hi"')).toBe('"Say ""hi"""')
    expect(escapeCsvCell('line1\nline2')).toBe('"line1\nline2"')
  })

  it('guards formula-injection payloads in text/ticker cells without altering numbers or numeric strings', () => {
    expect(isNumericString('-0.2500')).toBe(true)
    expect(isNumericString('+0.1800')).toBe(true)
    expect(isNumericString('-1.2e-5')).toBe(true)
    expect(isNumericString('=1+1')).toBe(false)
    expect(isNumericString('-A1')).toBe(false)

    // Numbers and numeric strings are never prefixed
    expect(escapeCsvCell(-0.25)).toBe('-0.25')
    expect(escapeCsvCell('-0.2500')).toBe('-0.2500')
    expect(escapeCsvCell('+0.1800')).toBe('+0.1800')

    // Formula payloads in text/ticker cells are neutralized with a leading apostrophe
    expect(escapeCsvCell('=CMD|calc')).toBe("'=CMD|calc")
    expect(escapeCsvCell('+HYPERLINK("http://x")')).toBe("\"\'+HYPERLINK(\"\"http://x\"\")\"")
    expect(escapeCsvCell('-2+3+cmd')).toBe("'-2+3+cmd")
    expect(escapeCsvCell('@SUM(1,2)')).toBe("\"'@SUM(1,2)\"")
    expect(escapeCsvCell('\t=1+1')).toBe("'\t=1+1")
    expect(escapeCsvCell(' =1+1')).toBe("' =1+1")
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
    expect(lines).toEqual([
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
    expect(changeLines).toEqual([
      'Ticker (Delta vs Prior),TLT,SPY',
      'TLT,0.0000,',
      'SPY,,0.0000',
    ])
  })

  it('names the base currency of a matrix', () => {
    const corner = (...args: [('corr' | 'change')?, string?, (string | null)?]) =>
      buildMatrixCsv(['A', 'B'], {}, ...args).split(/,A,B\r\n/)[0]
    expect(corner('corr', undefined, 'USD')).toBe('"Ticker (Correlation, base currency USD)"')
    expect(corner('change', undefined, 'EUR')).toContain('(Delta vs Prior, base currency EUR)')
    expect(corner('corr', 'Ticker (Calm Correlation vs SPY)', 'USD')).toContain(
      'vs SPY, base currency USD)'
    )
    expect(corner('corr', undefined, null)).toBe('Ticker (Correlation)')
  })

  it('serializes asset stats rows including nullable rate fields', () => {
    const csv = buildAssetStatsCsv([
      {
        ticker: 'SPY',
        kind: 'price',
        investable: true,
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
        currency: 'USD',
        risk_free: { ticker: 'FRED:DTB3', currency: 'USD', rate: 0.0431 },
      },
      {
        ticker: 'FRED:DGS10',
        kind: 'rate',
        investable: false,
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
    expect(lines[0]).toBe(
      'Ticker,Kind,Start,End,Observations,Last,Change,Total Return,Annualized Return,Annualized Volatility,Sharpe Ratio,Max Drawdown,Currency,Sharpe Risk-Free Rate,Risk-Free Series'
    )
    expect(lines[1]).toBe(
      'SPY,price,2025-01-02,2025-12-31,252,580.12,73.4,0.145,0.146,0.152,0.96,-0.084,USD,0.0431,FRED:DTB3'
    )
    expect(lines[2]).toBe('FRED:DGS10,rate,2025-01-02,2025-12-31,250,4.25,0.35,,,0.88,,,,,')
  })
})
