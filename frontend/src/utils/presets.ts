export interface PresetAsset {
  ticker: string
  name: string
  type?: string
}

export interface ThemedPreset {
  id: string
  label: string
  description: string
  assets: PresetAsset[]
}

// Keep in sync with TICKER_RE in backend/routers/params.py.
export const TICKER_RE = /^(?:(?:FRED:)?[A-Za-z0-9.\-=^&_]{1,20}|CSV:[A-Za-z0-9_-]{1,16})$/
export const CSV_NAME_RE = /^[A-Za-z0-9_-]{1,16}$/
export const CSV_SERIES_NAME = 'Imported series'
export const MAX_TICKERS = 25

/** A series the user imported; it is stored by the API and has no data provider. */
export function isCsvTicker(ticker: string): boolean {
  return ticker.startsWith('CSV:')
}

/** One spelling per asset: Yahoo and FRED symbols ignore case, names of imported series do not. */
export function canonicalTicker(raw: string): string {
  const clean = raw.trim()
  return /^csv:/i.test(clean) ? clean : clean.toUpperCase()
}

/** Valid, trimmed, unique tickers up to the limit; the API rejects a whole batch otherwise. */
export function sanitizeTickers(raw: readonly unknown[]): string[] {
  const out: string[] = []
  for (const item of raw) {
    const clean = typeof item === 'string' ? canonicalTicker(item) : ''
    if (!TICKER_RE.test(clean) || out.includes(clean)) continue
    out.push(clean)
    if (out.length >= MAX_TICKERS) break
  }
  return out
}

export const FRED_SERIES: PresetAsset[] = [
  { ticker: 'FRED:DGS10', name: '10-Year Treasury Yield', type: 'macro' },
  { ticker: 'FRED:T10Y2Y', name: 'Yield Curve (10Y-2Y Spread)', type: 'macro' },
  { ticker: 'FRED:CPIAUCSL', name: 'CPI (Inflation)', type: 'macro' },
  { ticker: 'FRED:DEXUSEU', name: 'USD/EUR Exchange Rate', type: 'macro' },
  { ticker: 'FRED:DCOILWTICO', name: 'WTI Crude Oil', type: 'macro' },
  { ticker: 'FRED:BAMLH0A0HYM2', name: 'High Yield Credit Spread', type: 'macro' },
]

export const THEMED_PRESETS: ThemedPreset[] = [
  {
    id: 'cross-asset',
    label: 'Cross-asset',
    description: 'Equities, gold, long Treasuries, Bitcoin, US dollar, and crude oil.',
    assets: [
      { ticker: 'SPY', name: 'SPDR S&P 500 ETF Trust', type: 'etf' },
      { ticker: 'GLD', name: 'SPDR Gold Shares', type: 'etf' },
      { ticker: 'TLT', name: 'iShares 20+ Year Treasury Bond ETF', type: 'etf' },
      { ticker: 'BTC-USD', name: 'Bitcoin USD', type: 'crypto' },
      { ticker: 'DX-Y.NYB', name: 'US Dollar Index', type: 'stock' },
      { ticker: 'CL=F', name: 'Crude Oil Futures', type: 'stock' },
    ],
  },
  {
    id: 'us-sectors',
    label: 'US sectors',
    description: 'Major S&P 500 sector ETFs across tech, financials, energy, and defensives.',
    assets: [
      { ticker: 'XLK', name: 'Technology Select Sector SPDR', type: 'etf' },
      { ticker: 'XLF', name: 'Financial Select Sector SPDR', type: 'etf' },
      { ticker: 'XLE', name: 'Energy Select Sector SPDR', type: 'etf' },
      { ticker: 'XLV', name: 'Health Care Select Sector SPDR', type: 'etf' },
      { ticker: 'XLY', name: 'Consumer Discretionary Select Sector SPDR', type: 'etf' },
      { ticker: 'XLP', name: 'Consumer Staples Select Sector SPDR', type: 'etf' },
      { ticker: 'XLI', name: 'Industrial Select Sector SPDR', type: 'etf' },
      { ticker: 'XLU', name: 'Utilities Select Sector SPDR', type: 'etf' },
    ],
  },
  {
    id: 'crypto',
    label: 'Crypto',
    description: 'Major crypto assets alongside S&P 500 as an equity benchmark.',
    assets: [
      { ticker: 'BTC-USD', name: 'Bitcoin USD', type: 'crypto' },
      { ticker: 'ETH-USD', name: 'Ethereum USD', type: 'crypto' },
      { ticker: 'SOL-USD', name: 'Solana USD', type: 'crypto' },
      { ticker: 'SPY', name: 'SPDR S&P 500 ETF Trust', type: 'etf' },
    ],
  },
  {
    id: 'macro',
    label: 'Macro',
    description: 'Core asset classes paired with 10Y Treasury yields and the 10Y-2Y curve.',
    assets: [
      { ticker: 'SPY', name: 'SPDR S&P 500 ETF Trust', type: 'etf' },
      { ticker: 'TLT', name: 'iShares 20+ Year Treasury Bond ETF', type: 'etf' },
      { ticker: 'GLD', name: 'SPDR Gold Shares', type: 'etf' },
      { ticker: 'FRED:DGS10', name: '10-Year Treasury Yield', type: 'macro' },
      { ticker: 'FRED:T10Y2Y', name: 'Yield Curve (10Y-2Y Spread)', type: 'macro' },
    ],
  },
  {
    id: 'global-equities',
    label: 'Global equities',
    description: 'US, developed ex-US, emerging markets, Japan, and Europe equity indices.',
    assets: [
      { ticker: 'SPY', name: 'SPDR S&P 500 ETF Trust', type: 'etf' },
      { ticker: 'EFA', name: 'iShares MSCI EAFE ETF', type: 'etf' },
      { ticker: 'EEM', name: 'iShares MSCI Emerging Markets ETF', type: 'etf' },
      { ticker: 'EWJ', name: 'iShares MSCI Japan ETF', type: 'etf' },
      { ticker: 'VGK', name: 'Vanguard FTSE Europe ETF', type: 'etf' },
    ],
  },
]

export const KNOWN_TICKER_NAMES: Record<string, string> = Object.fromEntries([
  ...FRED_SERIES.map((item) => [item.ticker, item.name]),
  ...THEMED_PRESETS.flatMap((preset) => preset.assets.map((item) => [item.ticker, item.name])),
])

export function getKnownTickerName(ticker: string): string | undefined {
  return isCsvTicker(ticker) ? CSV_SERIES_NAME : KNOWN_TICKER_NAMES[ticker]
}
