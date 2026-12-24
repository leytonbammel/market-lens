import type { AssetCurrenciesResponse, AssetCurrency } from '../api/marketApi.ts'
import { isJobTerminal, isJobUnsatisfied, type TickerIngestionStatus } from './ingestion.ts'
import { isCsvTicker } from './presets.ts'

/** Currencies that prices can be converted to; null in the store means "as quoted". */
export const BASE_CURRENCIES = [
  'USD',
  'EUR',
  'GBP',
  'JPY',
  'CHF',
  'CAD',
  'AUD',
  'CNY',
  'HKD',
  'INR',
  'SEK',
  'ZAR',
] as const

const MAX_LISTED = 4

type Statuses = Record<string, TickerIngestionStatus>

export interface CurrencyNotice {
  tag: string
  text: string
  /** Exchange rates whose load failed. */
  failedRates: string[]
}

export function isBaseCurrency(raw: unknown): raw is string {
  return (BASE_CURRENCIES as readonly unknown[]).includes(raw)
}

export function listShort(items: string[]): string {
  if (items.length <= MAX_LISTED + 1) return items.join(', ')
  return `${items.slice(0, MAX_LISTED).join(', ')} and ${items.length - MAX_LISTED} more`
}

/** The rates for `base`; an answer for an earlier base does not count. */
export function getRatesToLoad(
  data: AssetCurrenciesResponse | undefined,
  base: string | null
): string[] {
  return base && data?.base === base ? data.fx_tickers : []
}

/**
 * Statuses in which a loaded asset is pending while its exchange rate is not there yet: the API
 * leaves the asset out until then, which is not the same as having no data.
 */
export function withRateStatuses(
  statuses: Statuses,
  data: AssetCurrenciesResponse | undefined,
  base: string | null
): Statuses {
  if (!base) return statuses
  const next = { ...statuses }
  const known = data?.base === base ? new Map(data.assets.map((a) => [a.ticker, a.fx])) : null
  for (const [ticker, status] of Object.entries(statuses)) {
    if (status.state !== 'ok') continue
    const waiting: TickerIngestionStatus = { ...status, state: 'pending', jobId: null }
    const rates = known?.get(ticker)
    if (!known) {
      next[ticker] = waiting
      continue
    }
    for (const rate of rates ?? []) {
      const own = statuses[rate]
      if (!own) next[ticker] = waiting
      else if (!isJobTerminal(own.state)) next[ticker] = own
    }
  }
  return next
}

/** Can be held, in a currency nobody told us. Gauges and exchange rates have none to know. */
export function isCurrencyUnknown(asset: AssetCurrency): boolean {
  return !asset.currency && (asset.reason === 'unknown' || asset.reason === 'index')
}

/** The first load of a ticker is what stores its currency; until then it is only not known yet. */
export function isCurrencySettled(
  { ticker, reason }: AssetCurrency,
  statuses: Statuses,
  refreshing: boolean
): boolean {
  return (
    reason !== 'unknown' ||
    isCsvTicker(ticker) ||
    (!refreshing && statuses[ticker] !== undefined && isJobTerminal(statuses[ticker].state))
  )
}

/** Can be held, and has returns that are not in `base`. */
function isLeftOut(asset: AssetCurrency, base: string): boolean {
  if (!asset.reason || asset.reason === 'not_a_price') return false
  return !(asset.reason === 'index' && asset.currency === base)
}

function describeUnconverted({ ticker, reason, currency }: AssetCurrency): string {
  if (reason === 'exchange_rate') return `${ticker} (exchange rate)`
  if (reason === 'gauge') return `${ticker} (no currency)`
  if (reason !== 'index') return `${ticker} (currency not known)`
  return `${ticker} (index points, ${currency ? `returns stay in ${currency}` : 'currency not known'})`
}

/** The currency line of the printed report on `tickers`. */
export function formatPrintCurrency(
  data: AssetCurrenciesResponse | undefined,
  base: string | null,
  tickers: readonly string[]
): string {
  if (!base) return 'As quoted'
  if (data?.base !== base) {
    return `Prices converted to ${base} where possible (the currencies were not loaded)`
  }
  const left = data.assets.filter((a) => tickers.includes(a.ticker) && isLeftOut(a, base))
  const except = left.length > 0 ? `, except ${left.map(describeUnconverted).join(', ')}` : ''
  return `Prices converted to ${base}${except}`
}

/** What to tell about currencies, or null when there is nothing to: one currency, as quoted. */
export function buildCurrencyNotice(
  data: AssetCurrenciesResponse | undefined,
  base: string | null,
  statuses: Statuses,
  /** Of the request for `data`: it failed, or a newer answer is on its way. */
  { failed = false, refreshing = false } = {}
): CurrencyNotice | null {
  if (!base) {
    if (!data) return null
    const byCurrency = new Map<string, string[]>()
    for (const { ticker, currency } of data.assets) {
      if (currency) byCurrency.set(currency, [...(byCurrency.get(currency) ?? []), ticker])
    }
    const groups = Array.from(byCurrency, ([code, tickers]) => `${code} (${listShort(tickers)})`)
    const unknown = data.assets
      .filter((a) => isCurrencyUnknown(a) && isCurrencySettled(a, statuses, refreshing))
      .map((a) => a.ticker)
    if (!data.mixed) {
      if (unknown.length === 0 || groups.length === 0) return null
      return {
        tag: 'Currency not known',
        text:
          `The currency of ${listShort(unknown)} is not known; the other prices are in ` +
          `${groups.join(', ')}. If they differ, exchange-rate moves are missing from the ` +
          'comparison, including portfolio returns, beta and weight presets.',
        failedRates: [],
      }
    }
    return {
      tag: 'Mixed currencies',
      text:
        `Prices are in ${groups.join(', ')}. Every return is measured in its own currency, so ` +
        'exchange-rate moves are missing from the comparison, including portfolio returns, beta ' +
        'and weight presets.' +
        (unknown.length > 0 ? ` The currency of ${listShort(unknown)} is not known.` : ''),
      failedRates: [],
    }
  }

  const tag = `In ${base}`
  if (data?.base !== base) {
    const text = failed
      ? 'Assets whose exchange rates are not stored yet are left out.'
      : 'Loading the currencies of these assets…'
    return { tag, text, failedRates: [] }
  }
  const converted = data.assets.filter((a) => a.fx.length > 0)
  const left = data.assets.filter((a) => isLeftOut(a, base))
  const parts = [
    converted.length > 0
      ? `Converted with Yahoo's daily exchange rates: ${listShort(converted.map((a) => `${a.ticker} (${a.currency})`))}. ` +
        'Exchanges and currency markets close at different hours, so converted daily moves can be off by part of a day.'
      : left.length === 0
        ? `Every price is already in ${base}.`
        : '',
    left.length > 0 ? `Not converted: ${listShort(left.map(describeUnconverted))}.` : '',
  ]
  return {
    tag,
    text: parts.filter(Boolean).join(' '),
    failedRates: data.fx_tickers.filter((t) => statuses[t] && isJobUnsatisfied(statuses[t].state)),
  }
}
