import { describe, expect, it } from 'vitest'
import type { AssetCurrency, AssetCurrenciesResponse } from '../src/api/marketApi.ts'
import type { JobState, TickerIngestionStatus } from '../src/utils/ingestion.ts'
import {
  buildRiskFreeNotice,
  formatSharpeLabel,
  formatStatsSharpe,
  getRiskFreeTickerToLoad,
} from '../src/utils/riskFree.ts'

const bill = (rate: number | null) => ({ ticker: 'FRED:DTB3', currency: 'USD', rate })
const asset = (ticker: string, currency: string | null, more: Partial<AssetCurrency> = {}) => ({
  ticker,
  unit: currency,
  currency,
  reason: null,
  fx: [],
  ...more,
})
const answer = (
  assets: AssetCurrency[],
  base: string | null = null
): AssetCurrenciesResponse => ({ base, mixed: false, fx_tickers: [], assets })

describe('the label of a Sharpe ratio', () => {
  it('names the rate that the ratio really uses', () => {
    expect(formatSharpeLabel(null)).toBe('Sharpe (rf = 0)')
    expect(formatSharpeLabel(undefined)).toBe('Sharpe (rf = 0)')
    expect(formatSharpeLabel(bill(0.0431))).toBe('Sharpe (rf = 4.3% US T-bill)')
    expect(formatSharpeLabel(bill(0))).toBe('Sharpe (rf = 0.0% US T-bill)')
    expect(formatSharpeLabel(bill(null))).toBe('Sharpe (no US T-bill rate)')
  })

  it('covers all rows of a table, each with the rate of its own dates', () => {
    const row = (risk_free: ReturnType<typeof bill> | null, investable = true) => ({
      investable,
      risk_free,
    })
    expect(formatStatsSharpe([row(null), row(null, false)])).toBe('Sharpe assumes rf = 0')
    expect(formatStatsSharpe([row(bill(0.043)), row(bill(0.0431)), row(null, false)])).toBe(
      'Sharpe over the US T-bill, rf = 4.3%'
    )
    expect(formatStatsSharpe([row(bill(0.051)), row(bill(0.043)), row(bill(null))])).toBe(
      'Sharpe over the US T-bill, rf = 4.3% to 5.1%, not known for some dates'
    )
    expect(formatStatsSharpe([row(bill(null))])).toBe('No Sharpe: the US T-bill rate is not known')
    expect(formatStatsSharpe([row(null, false)])).toBeNull()
  })
})

describe('loading the rate', () => {
  it('only when it is chosen and not in the basket already', () => {
    expect(getRiskFreeTickerToLoad(null, ['SPY'])).toBeNull()
    expect(getRiskFreeTickerToLoad('tbill', [])).toBeNull()
    expect(getRiskFreeTickerToLoad('tbill', ['SPY'])).toBe('FRED:DTB3')
    expect(getRiskFreeTickerToLoad('tbill', ['SPY', 'FRED:DTB3'])).toBeNull()
  })
})

describe('the currency of the rate', () => {
  const job = (state: JobState) => ({ state, detail: null, jobId: null, startedAt: 0 })
  const text = (
    data: AssetCurrenciesResponse | undefined,
    base: string | null,
    tickers: string[],
    statuses: Record<string, TickerIngestionStatus> = {},
    refreshing = false
  ) =>
    buildRiskFreeNotice(data, base, tickers, statuses, refreshing)

  it('needs no warning for returns in dollars', () => {
    const data = answer([asset('SPY', 'USD'), asset('FRED:DGS10', null, { reason: 'not_a_price' })])
    expect(text(data, null, ['SPY', 'FRED:DGS10'])).not.toMatch(/dollar rate/)
    const converted = answer([asset('7203.T', 'JPY', { fx: ['JPYUSD=X'] })], 'USD')
    expect(text(converted, 'USD', ['7203.T'])).not.toMatch(/dollar rate/)
  })

  it('names returns in another currency, as quoted or converted', () => {
    const data = answer([asset('SPY', 'USD'), asset('7203.T', 'JPY'), asset('SAP.DE', 'EUR')])
    expect(text(data, null, ['SPY', '7203.T'])).toMatch(
      /It is a US dollar rate, but these returns are not in dollars: 7203\.T \(JPY\)\./
    )
    const inEuro = answer([asset('SPY', 'USD', { fx: ['EURUSD=X'] })], 'EUR')
    expect(text(inEuro, 'EUR', ['SPY'])).toMatch(/not in dollars: SPY \(EUR\)/)
  })

  it('knows that index points keep their currency, and that some have none known', () => {
    const data = answer(
      [
        asset('^N225', 'JPY', { reason: 'index' }),
        asset('^VIX', null, { reason: 'gauge' }),
        asset('CSV:fund', null, { reason: 'unknown' }),
      ],
      'USD'
    )
    const notice = text(data, 'USD', ['^N225', '^VIX', 'CSV:fund'])
    expect(notice).toMatch(/not in dollars: \^N225 \(JPY\)\./)
    expect(notice).toMatch(/The currency of CSV:fund is not known, so the rate may not match it\./)
    expect(notice).not.toMatch(/VIX/)
    // It may well be in dollars.
    expect(text(data, 'USD', ['CSV:fund'])).not.toMatch(/not in dollars|mix currencies/)
  })

  it('does not call a currency unknown before the first load has stored it', () => {
    const data = answer([asset('SPY', null, { reason: 'unknown' })])
    expect(text(data, null, ['SPY'])).not.toMatch(/SPY/)
    expect(text(data, null, ['SPY'], { SPY: job('running') })).not.toMatch(/SPY/)
    expect(text(data, null, ['SPY'], { SPY: job('ok') }, true)).not.toMatch(/SPY/)
    expect(text(data, null, ['SPY'], { SPY: job('ok') })).toMatch(/currency of SPY is not known/)
  })

  it('warns about a chosen currency before the currencies are known', () => {
    expect(text(undefined, 'EUR', ['SPY'])).toMatch(/US dollar rate, but prices are shown in EUR/)
    expect(text(undefined, null, ['SPY'])).not.toMatch(/dollar rate/)
    expect(text(undefined, 'USD', ['SPY'])).not.toMatch(/dollar rate/)
  })
})
