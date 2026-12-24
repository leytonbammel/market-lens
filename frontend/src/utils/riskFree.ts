import type { AssetCurrenciesResponse, AssetCurrency, RiskFreeRate } from '../api/marketApi.ts'
import { formatPercent } from './assetStats.ts'
import { isCurrencySettled, isCurrencyUnknown, listShort } from './currency.ts'
import type { TickerIngestionStatus } from './ingestion.ts'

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

/** The currency of the returns, or null if they have none or nobody told us. */
function currencyOfReturns({ reason, currency }: AssetCurrency, base: string | null): string | null {
  if (reason) return reason === 'index' ? currency : null
  return base ?? currency
}

/** What the T-bill rate is, and which returns it does not really fit. */
export function buildRiskFreeNotice(
  data: AssetCurrenciesResponse | undefined,
  base: string | null,
  tickers: readonly string[],
  statuses: Record<string, TickerIngestionStatus>,
  /** A newer answer than `data` is on its way. */
  refreshing: boolean
): string {
  const text =
    `Sharpe ratios are over the 3-month US Treasury bill (${RISK_FREE_TICKER}), as a yearly ` +
    'yield over the same dates. They are blank where that rate is not known.'
  if (data?.base !== base || !data) {
    if (!base || base === 'USD') return text
    return `${text} It is a US dollar rate, but prices are shown in ${base}.`
  }
  const held = data.assets.filter((asset) => tickers.includes(asset.ticker))
  const foreign = held.flatMap((asset) => {
    const currency = currencyOfReturns(asset, base)
    return currency && currency !== 'USD' ? [`${asset.ticker} (${currency})`] : []
  })
  const unknown = held
    .filter((a) => isCurrencyUnknown(a) && isCurrencySettled(a, statuses, refreshing))
    .map((a) => a.ticker)
  return [
    text,
    foreign.length > 0
      ? `It is a US dollar rate, but these returns are not in dollars: ${listShort(foreign)}. ` +
        'Their ratios mix currencies.'
      : '',
    unknown.length > 0
      ? `The currency of ${listShort(unknown)} is not known, so the rate may not match it.`
      : '',
  ]
    .filter(Boolean)
    .join(' ')
}
