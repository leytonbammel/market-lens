import type { Page } from '@playwright/test'

export const SAMPLE_DATES = [
  '2025-07-01',
  '2025-08-01',
  '2025-09-01',
  '2025-10-01',
  '2025-11-01',
  '2025-12-01',
]

/** A walk-forward split; the pairs hold the preset's value, then equal weight's. */
function sampleSplit(start: string, end: string, returns: number[], vols: number[]) {
  const [preset, equal_weight] = returns.map((total_return, i) => ({
    total_return,
    ann_return: null,
    ann_vol: vols[i],
    sharpe: null,
    max_drawdown: -0.01,
  }))
  return {
    fit: { start: '2025-07-01', end: start, observations: 52 },
    test: { start, end, observations: 26 },
    weights: {},
    excluded: [],
    preset,
    equal_weight,
  }
}

export const SAMPLE_HOLDOUT = {
  reason: null,
  needed: null,
  frequency: 'daily',
  fit: { start: '2025-07-01', end: '2025-10-10', observations: 73 },
  test: { start: '2025-10-13', end: '2025-12-01', observations: 32 },
  weights: {},
  excluded: [],
  preset: { total_return: 0.013, ann_return: 0.104, ann_vol: 0.071, sharpe: 1.46, max_drawdown: -0.021 },
  equal_weight: { total_return: 0.017, ann_return: 0.133, ann_vol: 0.112, sharpe: 1.19, max_drawdown: -0.045 },
  walk_forward: {
    reason: null,
    needed: null,
    frequency: 'daily',
    observations: 105,
    splits: [
      sampleSplit('2025-09-12', '2025-10-21', [0.012, 0.009], [0.07, 0.11]),
      sampleSplit('2025-10-22', '2025-12-01', [-0.004, 0.008], [0.072, 0.114]),
    ],
    higher_return: 1,
    return_tests: 2,
    lower_volatility: 2,
    volatility_tests: 2,
  },
}

/** What the API returns beside a Sharpe ratio when `rf=tbill` is asked for. */
function mockRiskFree(url: URL) {
  return url.searchParams.get('rf') === 'tbill'
    ? { ticker: 'FRED:DTB3', currency: 'USD', rate: 0.0431 }
    : null
}

/** Monthly returns of a line on SAMPLE_DATES, whose first month holds only its base value. */
export function sampleCalendarReturns(returns: number[]) {
  return {
    monthly: returns.map((value, i) => ({
      period: SAMPLE_DATES[i + 1].slice(0, 7),
      start: SAMPLE_DATES[i],
      end: SAMPLE_DATES[i + 1],
      return: value,
      partial: i === returns.length - 1,
    })),
    yearly: [
      {
        period: '2025',
        start: SAMPLE_DATES[0],
        end: SAMPLE_DATES[returns.length],
        return: returns.reduce((level, value) => level * (1 + value), 1) - 1,
        partial: true,
      },
    ],
  }
}

type SampleReturns = ReturnType<typeof sampleCalendarReturns>

/** Benchmark rows with the portfolio's return between the same dates. */
function withPortfolioReturns(theirs: SampleReturns, own: SampleReturns) {
  const join = (key: keyof SampleReturns) =>
    theirs[key].map((row, i) => ({ ...row, portfolio_return: own[key][i].return }))
  return { monthly: join('monthly'), yearly: join('yearly') }
}

function isRateTicker(ticker: string): boolean {
  return ticker === 'FRED:DGS10' || ticker === 'FRED:T10Y2Y' || ticker === 'FRED:BAMLH0A0HYM2'
}

function isInvestableTicker(ticker: string): boolean {
  return !isRateTicker(ticker) && ticker !== 'FRED:CPIAUCSL'
}

const MOCK_INDICES: Record<string, { currency: string | null; reason: string }> = {
  '^N225': { currency: 'JPY', reason: 'index' },
  '^STOXX50E': { currency: null, reason: 'index' },
  '^VIX': { currency: null, reason: 'gauge' },
}

/** Tokyo tickers are in yen, everything else that has a price in dollars. */
function mockCurrencies(tickers: string[], base: string | null) {
  const assets = tickers.map((ticker) => {
    const index = MOCK_INDICES[ticker]
    if (index) return { ticker, unit: index.currency, ...index, fx: [] }
    const money = isInvestableTicker(ticker)
    const currency = money ? (ticker.endsWith('.T') ? 'JPY' : 'USD') : null
    const codes = money && base && currency !== base ? [base, currency] : []
    return {
      ticker,
      unit: currency,
      currency,
      reason: money ? null : 'not_a_price',
      fx: codes.filter((code) => code !== 'USD').map((code) => `${code}USD=X`),
    }
  })
  return {
    base,
    mixed: new Set(assets.map((a) => a.currency).filter(Boolean)).size > 1,
    fx_tickers: [...new Set(assets.flatMap((a) => a.fx))],
    assets,
  }
}

function buildMockMatrix(tickers: string[], windowDays: number) {
  const matrix: Record<string, Record<string, number | null>> = {}
  const changes: Record<string, Record<string, number | null>> = {}
  const observations: Record<string, Record<string, number>> = {}

  for (let i = 0; i < tickers.length; i += 1) {
    const a = tickers[i]
    matrix[a] = {}
    changes[a] = {}
    observations[a] = {}
    for (let j = 0; j < tickers.length; j += 1) {
      const b = tickers[j]
      if (i === j) {
        matrix[a][b] = 1
        changes[a][b] = 0
        observations[a][b] = windowDays
      } else {
        const pairIdx = Math.min(i, j) * 7 + Math.max(i, j)
        const rho = pairIdx % 3 === 0 ? -0.42 : Number((0.25 + ((pairIdx % 5) * 0.14)).toFixed(2))
        const delta = pairIdx % 2 === 0 ? 0.18 : -0.14
        matrix[a][b] = Math.max(-0.95, Math.min(0.95, rho))
        changes[a][b] = delta
        observations[a][b] = windowDays
      }
    }
  }

  return {
    tickers,
    missing: [],
    window: windowDays,
    matrix,
    observations,
    changes,
    order: tickers,
  }
}

/** Matches API calls only, not the dev server's own /src/api/*.ts modules. */
export function isApiUrl(url: URL): boolean {
  return url.pathname.startsWith('/api/')
}

export async function mockAllApiRoutes(page: Page) {
  await page.route(isApiUrl, async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname.replace(/^\/api/, '')
    const json = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
      })

    if (path === '/assets/load' && req.method() === 'POST') {
      const payload = req.postDataJSON() as { tickers?: string[] } | null
      const tickers = payload?.tickers ?? []
      return json({ jobs: [], fresh: tickers })
    }

    if (path === '/assets/jobs') {
      return json([])
    }

    if (path === '/assets/upload' && req.method() === 'GET') {
      return json([])
    }

    if (path === '/assets/coverage') {
      const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
      return json(
        tickers.map((ticker) => ({
          ticker,
          first: '2024-01-02',
          last: '2025-12-01',
          rows: 480,
        }))
      )
    }

    if (path === '/assets/currencies') {
      const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
      return json(mockCurrencies(tickers, url.searchParams.get('base')))
    }

    if (path === '/assets/search') {
      return json([
        { ticker: 'SPY', name: 'SPDR S&P 500 ETF Trust', type: 'ETF' },
        { ticker: 'GLD', name: 'SPDR Gold Shares', type: 'ETF' },
      ])
    }

    if (path === '/correlations/matrix') {
      const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
      const windowDays = Number(url.searchParams.get('window') ?? '90') || 90
      return json(buildMockMatrix(tickers, windowDays))
    }

    if (path === '/correlations/diversification') {
      const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
      const priceCount = tickers.filter(isInvestableTicker).length
      return json({
        avg_corr: priceCount >= 2 ? 0.24 : null,
        effective_bets: priceCount >= 2 ? Number(Math.max(1.5, priceCount * 0.68).toFixed(2)) : null,
        n_assets: priceCount,
        reason: priceCount >= 2 ? null : 'too_few_assets',
      })
    }

    if (path === '/correlations/stress') {
      const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
      const benchmark = url.searchParams.get('benchmark') ?? 'SPY'
      const mock = buildMockMatrix(tickers, 45)
      return json({
        benchmark,
        benchmark_kind: isRateTicker(benchmark) ? 'rate' : 'price',
        benchmark_first: '2025-07-01',
        benchmark_last: '2025-12-01',
        stress_direction: 'fall',
        threshold: -0.015,
        n_stress: 25,
        n_calm: 225,
        tickers,
        excluded: [],
        stress: mock.matrix,
        calm: mock.matrix,
        observations: { stress: mock.observations, calm: mock.observations },
        reason: null,
        note: 'Conditioning on extreme benchmark moves can bias correlations upward.',
      })
    }

    if (path === '/correlations/leadlag') {
      const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
      const pairs =
        tickers.length >= 2
          ? [
              {
                leader: tickers[0],
                follower: tickers[1],
                lag: 2,
                corr: 0.31,
                n: 240,
                significant: true,
              },
            ]
          : []
      return json({
        pairs,
        tested: Math.max(1, (tickers.length * (tickers.length - 1)) / 2),
        significant_total: pairs.length,
      })
    }

    if (path === '/assets/stats') {
      const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
      return json(
        tickers.map((ticker, idx) => {
          const rate = isRateTicker(ticker)
          const investable = isInvestableTicker(ticker)
          const totalReturn = rate ? null : Number((0.24 - idx * 0.07).toFixed(3))
          return {
            ticker,
            kind: rate ? 'rate' : 'price',
            investable,
            observations: 250,
            start: '2025-01-02',
            end: '2025-12-01',
            last: rate ? 4.25 : 100 + idx * 25,
            total_return: totalReturn,
            ann_return: totalReturn,
            ann_vol: rate ? 0.45 : 0.14 + idx * 0.03,
            sharpe: investable ? Number((1.1 - idx * 0.2).toFixed(2)) : null,
            risk_free: investable ? mockRiskFree(url) : null,
            max_drawdown: investable ? Number((-0.05 - idx * 0.02).toFixed(3)) : null,
            change: rate ? 0.35 : 12.5,
          }
        })
      )
    }

    if (path === '/assets/series') {
      const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
      const body: Record<string, unknown> = {}
      tickers.forEach((ticker, idx) => {
        const rate = isRateTicker(ticker)
        body[ticker] = {
          kind: rate ? 'rate' : 'price',
          investable: isInvestableTicker(ticker),
          dates: SAMPLE_DATES,
          index: rate
            ? [4.1, 4.2, 4.15, 4.3, 4.22, 4.25]
            : SAMPLE_DATES.map((_, dIdx) => Number((100 + dIdx * (3 - idx * 0.4)).toFixed(2))),
          drawdown: rate ? null : [0, -0.01, -0.03, -0.02, -0.01, 0],
        }
      })
      return json(body)
    }

    if (path === '/pairs/chart') {
      const a = url.searchParams.get('a') ?? 'SPY'
      const b = url.searchParams.get('b') ?? 'GLD'
      return json({
        dates: SAMPLE_DATES,
        a: [100, 102, 105, 104, 108, 112],
        b: isRateTicker(b) ? [4.1, 4.15, 4.2, 4.18, 4.22, 4.25] : [100, 101, 99, 103, 106, 107],
        a_kind: isRateTicker(a) ? 'rate' : 'price',
        b_kind: isRateTicker(b) ? 'rate' : 'price',
      })
    }

    if (path === '/pairs/rolling') {
      return json({
        dates: SAMPLE_DATES,
        corr: [0.42, 0.48, 0.51, 0.45, 0.55, 0.6],
        beta: [0.85, 0.91, 0.88, 0.94, 0.97, 1.02],
      })
    }

    if (path === '/pairs/scatter') {
      const a = url.searchParams.get('a') ?? 'SPY'
      const b = url.searchParams.get('b') ?? 'GLD'
      return json({
        points: SAMPLE_DATES.map((date, idx) => ({
          date,
          x: Number((-0.02 + idx * 0.008).toFixed(4)),
          y: Number((-0.015 + idx * 0.007).toFixed(4)),
        })),
        beta: 0.88,
        alpha: 0.0004,
        r2: 0.64,
        n: SAMPLE_DATES.length,
        x_label: `${b} return`,
        y_label: `${a} return`,
      })
    }

    if (path === '/pairs/ccf') {
      return json({
        lags: [
          { lag: -2, corr: 0.08 },
          { lag: -1, corr: 0.14 },
          { lag: 0, corr: 0.52 },
          { lag: 1, corr: 0.26 },
          { lag: 2, corr: 0.11 },
        ],
        n: 240,
        bound: 0.126,
        threshold: 0.126,
        best: { lag: 0, corr: 0.52 },
      })
    }

    if (path === '/pairs/cointegration') {
      return json({
        is_cointegrated: false,
        p_value: 0.32,
        interpretation: 'No strong evidence of cointegration in this window.',
        hedge_ratio: 0.92,
        intercept: 0.14,
        half_life: null,
        spread: {
          dates: SAMPLE_DATES,
          z: [-0.8, -0.3, 0.4, 1.1, 0.6, -0.2],
        },
      })
    }

    if (path === '/portfolio/preset') {
      const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
      const usable = tickers.filter(isInvestableTicker)
      return json({
        method: url.searchParams.get('method'),
        weights: Object.fromEntries(
          usable.map((t, i) => [t, i === 0 ? 0.7 : i === 1 ? 0.3 : 0])
        ),
        excluded: tickers
          .filter((t) => !isInvestableTicker(t))
          .map((ticker) => ({ ticker, reason: 'not_investable' })),
        reason: null,
        start: '2025-07-01',
        end: '2025-12-01',
        observations: 105,
        frequency: 'daily',
        limited_by: null,
        note: 'In-sample.',
        data_version: 'mock-v1',
        holdout: { ...SAMPLE_HOLDOUT, risk_free: mockRiskFree(url) },
      })
    }

    if (path === '/portfolio') {
      const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
      const usable = tickers.filter(isInvestableTicker)
      const excluded = tickers
        .filter((t) => !isInvestableTicker(t))
        .map((ticker) => ({ ticker, reason: 'not_investable' }))
      const w = usable.length > 0 ? 1 / usable.length : 0
      const weights: Record<string, number> = {}
      const riskContribution: Record<string, number> = {}
      usable.forEach((t) => {
        weights[t] = w
        riskContribution[t] = w
      })
      return json({
        dates: SAMPLE_DATES,
        index: [100, 102.4, 104.1, 103.5, 107.2, 110.4],
        drawdown: [0, 0, 0, -0.006, 0, 0],
        calendar_returns: sampleCalendarReturns([0.024, 0.0166, -0.0058, 0.0357, 0.0299]),
        ann_return: 0.142,
        ann_vol: 0.118,
        sharpe: mockRiskFree(url) ? 0.84 : 1.2,
        risk_free: mockRiskFree(url),
        max_drawdown: -0.042,
        risk_contribution: riskContribution,
        excluded,
        weights,
        reason: null,
        limited_by: null,
        end_limited_by: null,
        stale_in_last_period: [],
        frequency: 'daily',
        frequency_limited_by: null,
        benchmark: {
          ticker: url.searchParams.get('benchmark') ?? 'SPY',
          reason: null,
          dates: SAMPLE_DATES,
          index: [100, 101, 103, 102, 105, 108],
          drawdown: [0, 0, 0, -0.0097, 0, 0],
          calendar_returns: withPortfolioReturns(
            sampleCalendarReturns([0.01, 0.0198, -0.0097, 0.0294]),
            sampleCalendarReturns([0.024, 0.0166, -0.0058, 0.0357])
          ),
          beta: 0.62,
          ann_return: 0.121,
          portfolio_ann_return: 0.142,
          tracking_difference: 0.021,
          tracking_error: 0.084,
          observations: 5,
          frequency: 'daily',
          stale_in_last_period: [],
        },
        data_version: 'mock-v1',
      })
    }

    return json({ detail: `Unmocked endpoint: ${path}` }, 404)
  })
}
