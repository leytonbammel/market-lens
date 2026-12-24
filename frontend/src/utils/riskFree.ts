import type { AssetCurrenciesResponse, AssetCurrency, RiskFreeRate } from '../api/marketApi.ts'
import { formatPercent } from './assetStats.ts'
import { listShort } from './currency.ts'

/** What Sharpe ratios are measured against; null is a rate of 0. */
export type RiskFreeChoice = 'tbill'

export const RISK_FREE_TICKER = 'FRED:DTB3'
const BILL = 'US T-bill'

export function isRiskFreeChoice(raw: unknown): raw is RiskFreeChoice {
  return raw === 'tbill'
}

/** The rate has to be loaded like a price, but has no chip. */
export function getRiskFreeTickerToLoad(
  choice: RiskFreeChoice | null,
  selectedTickers: readonly string[]
): string | null {
  if (!choice || selectedTickers.length === 0) return null
  return selectedTickers.includes(RISK_FREE_TICKER) ? null : RISK_FREE_TICKER
}

/** From the answer, not the setting: it may still be about the previous one. */
export function formatSharpeLabel(used: RiskFreeRate | null | undefined): string {
  if (!used) return 'Sharpe (rf = 0)'
  if (used.rate === null) return `Sharpe (no ${BILL} rate)`
  return `Sharpe (rf = ${formatPercent(used.rate)} ${BILL})`
}

/** The same for a table, where every row has the rate of its own dates. */
export function formatStatsSharpe(
  rows: readonly { investable: boolean; risk_free?: RiskFreeRate | null }[]
): string | null {
  const held = rows.filter((row) => row.investable)
  if (held.length === 0) return null
  const used = held.flatMap((row) => (row.risk_free ? [row.risk_free.rate] : []))
  if (used.length === 0) return 'Sharpe assumes rf = 0'
  const known = used.filter((rate): rate is number => rate !== null)
  if (known.length === 0) return `No Sharpe: the ${BILL} rate is not known`
  const [low, high] = [Math.min(...known), Math.max(...known)].map((rate) => formatPercent(rate))
  const range = low === high ? low : `${low} to ${high}`
  const missing = known.length < used.length ? ', not known for some dates' : ''
  return `Sharpe over the ${BILL}, rf = ${range}${missing}`
}

/** "7203.T (JPY)" if the returns are not in dollars, as far as anyone can tell. */
function describeForeign(asset: AssetCurrency, base: string | null): string | null {
  const { ticker, reason, currency } = asset
  // Rates have no Sharpe ratio; gauges and exchange rates have no currency.
  if (reason === 'not_a_price' || reason === 'gauge' || reason === 'exchange_rate') return null
  const shown = reason ? currency : (base ?? currency)
  if (shown === 'USD') return null
  return `${ticker} (${shown ?? 'currency not known'})`
}

/** What the T-bill rate is, and which returns it does not really fit. */
export function buildRiskFreeNotice(
  data: AssetCurrenciesResponse | undefined,
  base: string | null,
  tickers: readonly string[]
): string {
  const text =
    `Sharpe ratios are over the 3-month US Treasury bill (${RISK_FREE_TICKER}), as a yearly ` +
    'yield over the same dates. They are blank where that rate is not known.'
  if (data?.base !== base || !data) {
    if (!base || base === 'USD') return text
    return `${text} It is a US dollar rate, but prices are shown in ${base}.`
  }
  const foreign = data.assets
    .filter((asset) => tickers.includes(asset.ticker))
    .map((asset) => describeForeign(asset, base))
    .filter((item): item is string => item !== null)
  if (foreign.length === 0) return text
  return (
    `${text} It is a US dollar rate, but these returns are not in dollars: ` +
    `${listShort(foreign)}. Their ratios mix currencies.`
  )
}
