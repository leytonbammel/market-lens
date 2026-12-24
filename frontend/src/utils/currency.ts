import type { AssetCurrenciesResponse, AssetCurrency } from '../api/marketApi.ts'
import { isJobTerminal, isJobUnsatisfied, type TickerIngestionStatus } from './ingestion.ts'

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

function list(items: string[]): string {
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

function describeUnconverted(asset: AssetCurrency): string {
  if (asset.reason === 'index') return `${asset.ticker} (index points)`
  if (asset.reason === 'exchange_rate') return `${asset.ticker} (exchange rate)`
  return `${asset.ticker} (currency not known)`
}

/** What to tell about currencies, or null when there is nothing to: one currency, as quoted. */
export function buildCurrencyNotice(
  data: AssetCurrenciesResponse | undefined,
  base: string | null,
  statuses: Statuses
): CurrencyNotice | null {
  if (!base) {
    if (!data?.mixed) return null
    const byCurrency = new Map<string, string[]>()
    for (const { ticker, currency } of data.assets) {
      if (currency) byCurrency.set(currency, [...(byCurrency.get(currency) ?? []), ticker])
    }
    const groups = Array.from(byCurrency, ([code, tickers]) => `${code} (${list(tickers)})`)
    const unknown = data.assets.filter((a) => a.reason === 'unknown').map((a) => a.ticker)
    return {
      tag: 'Mixed currencies',
      text:
        `Prices are in ${groups.join(', ')}. Every return is measured in its own currency, so ` +
        'exchange-rate moves are missing from the comparison, including portfolio returns, beta ' +
        'and weight presets.' +
        (unknown.length > 0 ? ` The currency of ${list(unknown)} is not known.` : ''),
      failedRates: [],
    }
  }

  const tag = `In ${base}`
  if (data?.base !== base) {
    return { tag, text: 'Loading the currencies of these assets…', failedRates: [] }
  }
  const converted = data.assets.filter((a) => a.fx.length > 0)
  const left = data.assets.filter((a) => a.reason && a.reason !== 'not_a_price')
  const parts = [
    converted.length > 0
      ? `Converted with Yahoo's daily exchange rates: ${list(converted.map((a) => `${a.ticker} (${a.currency})`))}. ` +
        'Exchanges and currency markets close at different hours, so converted daily moves can be off by part of a day.'
      : left.length === 0
        ? `Every price is already in ${base}.`
        : '',
    left.length > 0 ? `Not converted: ${list(left.map(describeUnconverted))}.` : '',
  ]
  return {
    tag,
    text: parts.filter(Boolean).join(' '),
    failedRates: data.fx_tickers.filter((t) => statuses[t] && isJobUnsatisfied(statuses[t].state)),
  }
}
