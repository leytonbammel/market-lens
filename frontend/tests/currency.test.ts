import { describe, expect, it } from 'vitest'
import type { AssetCurrenciesResponse, AssetCurrency } from '../src/api/marketApi.ts'
import {
  BASE_CURRENCIES,
  buildCurrencyNotice,
  formatPrintCurrency,
  getRatesToLoad,
  isBaseCurrency,
  withRateStatuses,
} from '../src/utils/currency.ts'
import type { JobState, TickerIngestionStatus } from '../src/utils/ingestion.ts'

const asset = (ticker: string, unit: string | null, more: Partial<AssetCurrency> = {}) => ({
  ticker,
  unit,
  currency: unit === 'GBp' ? 'GBP' : unit,
  reason: null,
  fx: [],
  ...more,
})

const answer = (
  assets: AssetCurrency[],
  more: Partial<AssetCurrenciesResponse> = {}
): AssetCurrenciesResponse => ({ base: null, mixed: false, fx_tickers: [], assets, ...more })

const status = (state: JobState): TickerIngestionStatus => ({
  state,
  detail: null,
  jobId: null,
  startedAt: 1,
})

const TOYOTA = asset('7203.T', 'JPY')
const SPY = asset('SPY', 'USD')
const NIKKEI = asset('^N225', 'JPY', { reason: 'index' })
const STOXX = asset('^STOXX50E', null, { reason: 'index' })
const VIX = asset('^VIX', 'USD', { currency: null, reason: 'gauge' })
const CSV = asset('CSV:x', null, { reason: 'unknown' })
const YIELD = asset('FRED:DGS10', null, { reason: 'not_a_price' })

describe('buildCurrencyNotice', () => {
  it('says nothing about a basket in one currency', () => {
    expect(buildCurrencyNotice(answer([SPY, YIELD, VIX]), null, {})).toBeNull()
    expect(buildCurrencyNotice(answer([CSV, YIELD, VIX]), null, {})).toBeNull()
    expect(buildCurrencyNotice(undefined, null, {})).toBeNull()
  })

  it('names the currencies that are mixed', () => {
    const notice = buildCurrencyNotice(
      answer([TOYOTA, SPY, asset('VOD.L', 'GBp'), YIELD, CSV], { mixed: true }),
      null,
      {}
    )!
    expect(notice.tag).toBe('Mixed currencies')
    expect(notice.text).toContain('JPY (7203.T), USD (SPY), GBP (VOD.L)')
    expect(notice.text).toContain('exchange-rate moves')
    expect(notice.text).toContain('The currency of CSV:x is not known')
    expect(notice.text).not.toContain('FRED:DGS10')
  })

  it('names a series of unknown currency beside a known one', () => {
    const notice = buildCurrencyNotice(answer([SPY, STOXX, CSV, VIX, YIELD]), null, {})!
    expect(notice.tag).toBe('Currency not known')
    expect(notice.text).toContain('The currency of ^STOXX50E, CSV:x is not known')
    expect(notice.text).toContain('USD (SPY)')
    expect(notice.text).not.toMatch(/VIX|DGS10/)
  })

  it('waits for the first load of a ticker before calling its currency unknown', () => {
    const data = answer([SPY, asset('NEW', null, { reason: 'unknown' })])
    expect(buildCurrencyNotice(data, null, {})).toBeNull()
    expect(buildCurrencyNotice(data, null, { NEW: status('running') })).toBeNull()
    const loaded = { NEW: status('ok') }
    expect(buildCurrencyNotice(data, null, loaded)!.text).toContain('NEW')
    // Its load has stored the currency, but this answer is from before that.
    expect(buildCurrencyNotice(data, null, loaded, { refreshing: true })).toBeNull()
  })

  it('says what is converted and what is not', () => {
    const data = answer(
      [{ ...TOYOTA, fx: ['JPYUSD=X'] }, SPY, asset('KC=F', 'USX', { currency: 'USD' }), NIKKEI, CSV],
      { base: 'USD', mixed: true, fx_tickers: ['JPYUSD=X'] }
    )
    const notice = buildCurrencyNotice(data, 'USD', { 'JPYUSD=X': status('ok') })!
    expect(notice.tag).toBe('In USD')
    expect(notice.text).toContain('7203.T (JPY)')
    expect(notice.text).toContain(
      'Not converted: ^N225 (index points, returns stay in JPY), CSV:x (currency not known)'
    )
    expect(notice.text).not.toMatch(/SPY|KC=F/)
    expect(notice.failedRates).toEqual([])
    expect(buildCurrencyNotice(data, 'USD', { 'JPYUSD=X': status('error') })!.failedRates).toEqual([
      'JPYUSD=X',
    ])
  })

  it('does not describe an answer for another base', () => {
    const old = answer([TOYOTA, SPY], { mixed: true })
    expect(buildCurrencyNotice(old, 'USD', {})).toMatchObject({ tag: 'In USD', failedRates: [] })
    expect(buildCurrencyNotice(old, 'USD', {})!.text).toContain('Loading')
  })

  it('does not claim to be loading after a failure', () => {
    const notice = buildCurrencyNotice(undefined, 'USD', {}, { failed: true })!
    expect(notice.tag).toBe('In USD')
    expect(notice.text).not.toContain('Loading')
    expect(notice.text).toContain('left out')
    expect(buildCurrencyNotice(undefined, null, {}, { failed: true })).toBeNull()
  })

  it('has nothing to say about an index that is quoted in the base', () => {
    const data = answer([SPY, asset('^GSPC', 'USD', { reason: 'index' })], { base: 'USD' })
    expect(buildCurrencyNotice(data, 'USD', {})!.text).toBe('Every price is already in USD.')
  })

  it('confirms a base that needs no conversion', () => {
    const notice = buildCurrencyNotice(answer([SPY], { base: 'USD' }), 'USD', {})!
    expect(notice.text).toBe('Every price is already in USD.')
  })

  it('shortens long lists', () => {
    const many = Array.from({ length: 9 }, (_, i) => asset(`A${i}`, 'EUR'))
    const { text } = buildCurrencyNotice(answer([...many, SPY], { mixed: true }), null, {})!
    expect(text).toContain('EUR (A0, A1, A2, A3 and 5 more)')
  })
})

describe('formatPrintCurrency', () => {
  const all = [SPY, NIKKEI, STOXX, VIX, YIELD]
  const data = answer(all, { base: 'USD' })
  const names = all.map((a) => a.ticker)

  it('does not claim that everything is converted', () => {
    expect(formatPrintCurrency(data, null, names)).toBe('As quoted')
    expect(formatPrintCurrency(data, 'USD', ['SPY', 'FRED:DGS10'])).toBe('Prices converted to USD')
    expect(formatPrintCurrency(data, 'USD', names)).toBe(
      'Prices converted to USD, except ^N225 (index points, returns stay in JPY), ' +
        '^STOXX50E (index points, currency not known), ^VIX (no currency)'
    )
  })

  it('says when it does not know', () => {
    for (const unknown of [undefined, data]) {
      expect(formatPrintCurrency(unknown, 'EUR', names)).toContain('EUR where possible')
    }
  })
})

describe('exchange rates', () => {
  const data = answer([{ ...TOYOTA, fx: ['JPYUSD=X'] }, SPY], {
    base: 'USD',
    fx_tickers: ['JPYUSD=X'],
  })

  it('are loaded only for the chosen base', () => {
    expect(getRatesToLoad(data, 'USD')).toEqual(['JPYUSD=X'])
    expect(getRatesToLoad(data, 'EUR')).toEqual([])
    expect(getRatesToLoad(undefined, 'USD')).toEqual([])
    expect(getRatesToLoad(data, null)).toEqual([])
  })

  it('keep their assets pending until they are loaded', () => {
    const loaded = { '7203.T': status('ok'), SPY: status('ok') }
    const state = (statuses: Record<string, TickerIngestionStatus>, base: string | null = 'USD') =>
      withRateStatuses(statuses, data, base)['7203.T'].state
    expect(state(loaded)).toBe('pending') // not requested yet
    expect(state({ ...loaded, 'JPYUSD=X': status('running') })).toBe('running')
    expect(state({ ...loaded, 'JPYUSD=X': status('ok') })).toBe('ok')
    expect(state({ ...loaded, 'JPYUSD=X': status('error') })).toBe('ok') // the notice says so
    expect(state({ ...loaded, '7203.T': status('error') })).toBe('error')
    expect(withRateStatuses(loaded, data, 'USD').SPY.state).toBe('ok')
    // The needed rates are not known yet for another base.
    expect(state(loaded, 'EUR')).toBe('pending')
    expect(withRateStatuses(loaded, data, null)).toBe(loaded)
  })
})

it('accepts major currency codes only', () => {
  expect(BASE_CURRENCIES.every(isBaseCurrency)).toBe(true)
  for (const bad of ['usd', 'GBp', 'GBX', '', null, 5, 'XXX']) expect(isBaseCurrency(bad)).toBe(false)
})
