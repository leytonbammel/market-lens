import type { Page } from '@playwright/test'
import { createDefaultBlockStrategy } from '../src/utils/backtest/blocksMeta.ts'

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
      const rawWeights = (url.searchParams.get('weights') ?? '')
        .split(',')
        .map((s) => Number(s))
      const usable = tickers.filter(isInvestableTicker)
      const excluded = tickers
        .filter((t) => !isInvestableTicker(t))
        .map((ticker) => ({ ticker, reason: 'not_investable' }))
      const usableRaw = usable.map((t) => {
        const idx = tickers.indexOf(t)
        const val = idx >= 0 ? rawWeights[idx] : Number.NaN
        return Number.isFinite(val) && val >= 0 ? val : 0
      })
      const rawSum = usableRaw.reduce((acc, v) => acc + v, 0)
      const weights: Record<string, number> = {}
      const riskContribution: Record<string, number> = {}
      usable.forEach((t, i) => {
        const share = rawSum > 0 ? usableRaw[i] / rawSum : usable.length > 0 ? 1 / usable.length : 0
        weights[t] = share
        riskContribution[t] = share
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

    if (path === '/backtest/blocks' && route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { script?: string } | null
      return json(mockBlocksResponse(body?.script ?? ''))
    }

    if (path === '/backtest/check' && route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { script?: string } | null
      const script = body?.script ?? ''
      if (script.includes('SYNTAX_ERR') || script.includes('unknown_fn(')) {
        const lines = script.split('\n')
        const idx = lines.findIndex((l) => l.includes('SYNTAX_ERR') || l.includes('unknown_fn('))
        return json({
          ok: false,
          error: {
            message: 'Unknown function or invalid expression.',
            line: idx >= 0 ? idx + 1 : 1,
            column: 1,
          },
        })
      }
      const series = script.includes('FRED:T10Y2Y') ? ['FRED:T10Y2Y'] : []
      const paramMatches = Array.from(
        script.matchAll(
          /param\(\s*"([^"]+)"\s*,\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*,\s*([-0-9.]+)(?:\s*,\s*([-0-9.]+))?\s*\)/g
        )
      )
      const parsedParams =
        paramMatches.length > 0
          ? paramMatches.map((m) => {
              const defVal = Number(m[2])
              const minVal = Number(m[3])
              const maxVal = Number(m[4])
              const stepVal = m[5] ? Number(m[5]) : 1
              return {
                name: m[1],
                default: defVal,
                min: minVal,
                max: maxVal,
                step: stepVal,
                whole: Number.isInteger(defVal) && Number.isInteger(stepVal),
                value: defVal,
              }
            })
          : [
              {
                name: 'Trend days',
                default: 200,
                min: 20,
                max: 300,
                step: 10,
                whole: true,
                value: 200,
              },
            ]
      return json({
        ok: true,
        error: null,
        params: parsedParams,
        series,
        lookback_days: 200,
        style: script.includes('target(') ? 'target' : 'rules',
        uses_short: script.includes('enter_short('),
      })
    }

    if (path === '/backtest/stress' && route.request().method() === 'POST') {
      return json({
        reason: null,
        base: {
          total_return: 0.118,
          ann_return: 0.285,
          ann_vol: 0.105,
          sharpe: 1.85,
          max_drawdown: -0.028,
          trades: 8,
        },
        groups: [
          {
            id: 'costs',
            rows: [
              { label: 'No costs', total_return: 0.125, ann_return: 0.30, ann_vol: 0.105, sharpe: 1.95, max_drawdown: -0.025, trades: 8 },
              { label: '2× the costs', total_return: 0.11, ann_return: 0.265, ann_vol: 0.105, sharpe: 1.72, max_drawdown: -0.03, trades: 8 },
              { label: '5× the costs', total_return: 0.09, ann_return: 0.215, ann_vol: 0.105, sharpe: 1.4, max_drawdown: -0.038, trades: 8 },
            ],
          },
          {
            id: 'delay',
            rows: [
              { label: '1 day later', total_return: 0.105, ann_return: 0.255, ann_vol: 0.106, sharpe: 1.65, max_drawdown: -0.032, trades: 8 },
              { label: '2 days later', total_return: 0.095, ann_return: 0.23, ann_vol: 0.108, sharpe: 1.5, max_drawdown: -0.035, trades: 8 },
            ],
          },
          {
            id: 'schedule',
            rows: [
              { label: '5 trading days into the period', total_return: 0.112, ann_return: 0.27, ann_vol: 0.105, sharpe: 1.75, max_drawdown: -0.029, trades: 8 },
              { label: '10 trading days into the period', total_return: 0.108, ann_return: 0.26, ann_vol: 0.106, sharpe: 1.68, max_drawdown: -0.031, trades: 8 },
            ],
          },
        ],
      })
    }

    if (path === '/backtest/sweep' && route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as {
        grid?: Record<string, number[]>
      } | null
      const grid = body?.grid ?? { 'Trend days': [50, 100, 200] }
      const keys = Object.keys(grid)
      const combos: Array<Record<string, number>> = []
      if (keys.length === 1) {
        for (const v of grid[keys[0]]) combos.push({ [keys[0]]: v })
      } else if (keys.length >= 2) {
        for (const a of grid[keys[0]]) {
          for (const b of grid[keys[1]]) {
            combos.push({ [keys[0]]: a, [keys[1]]: b })
          }
        }
      }
      const cells = combos.map((params, idx) => ({
        params,
        error: null,
        total_return: 0.08 + (idx % 5) * 0.025,
        ann_return: 0.18 + (idx % 5) * 0.04,
        ann_vol: 0.105,
        sharpe: 1.1 + (idx % 5) * 0.25,
        max_drawdown: -0.045 + (idx % 3) * 0.008,
        trades: 6 + idx,
      }))
      return json({
        reason: null,
        start: SAMPLE_DATES[0],
        end: SAMPLE_DATES[SAMPLE_DATES.length - 1],
        grid,
        cells,
        hold: {
          total_return: 0.084,
          ann_return: 0.2,
          ann_vol: 0.132,
          sharpe: 1.35,
          max_drawdown: -0.045,
          trades: 0,
        },
        overfit_share: 0.28,
        luck_sharpe: 0.42,
        walk_forward: {
          folds: [
            {
              start: SAMPLE_DATES[2],
              end: SAMPLE_DATES[4],
              params: combos[0] ?? {},
              total_return: 0.045,
              sharpe: 1.5,
              hold_return: 0.032,
            },
            {
              start: SAMPLE_DATES[4],
              end: SAMPLE_DATES[5],
              params: combos[combos.length - 1] ?? {},
              total_return: 0.038,
              sharpe: 1.7,
              hold_return: 0.028,
            },
          ],
          dates: SAMPLE_DATES.slice(2),
          values: [100, 101.8, 104.5, 108.4],
          hold_values: [100, 100.9, 103.2, 106.1],
          metrics: {
            start: SAMPLE_DATES[2],
            end: SAMPLE_DATES[5],
            total_return: 0.084,
            ann_return: 0.24,
            ann_vol: 0.1,
            sharpe: 1.6,
            sortino: 2.0,
            calmar: 2.5,
            max_drawdown: -0.02,
            longest_fall_days: 15,
            best_day: 0.02,
            worst_day: -0.01,
          },
          hold_metrics: {
            start: SAMPLE_DATES[2],
            end: SAMPLE_DATES[5],
            total_return: 0.061,
            ann_return: 0.18,
            ann_vol: 0.12,
            sharpe: 1.2,
            sortino: 1.5,
            calmar: 1.8,
            max_drawdown: -0.035,
            longest_fall_days: 22,
            best_day: 0.022,
            worst_day: -0.015,
          },
        },
      })
    }

    if (path === '/backtest' && route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as {
        script?: string
        params?: Record<string, number>
        tickers?: string[]
        start?: string
        end?: string
        settings?: { capital?: number; deposit?: number }
        benchmark?: string | null
      } | null
      const script = body?.script ?? ''
      const isTargetStrategy = /\btarget\s*\(/.test(script) || /\btarget\s*=/.test(script)
      const tickers = (body?.tickers ?? ['SPY', 'GLD']).filter(isInvestableTicker)
      const isBust = Boolean(script.includes('MOCK_BUST'))
      const deposit = body?.settings?.deposit ?? 0
      const capital = body?.settings?.capital ?? 10000
      const weights: Record<string, number[]> = {}
      const w = tickers.length > 0 ? 1 / tickers.length : 0
      tickers.forEach((t) => {
        weights[t] = SAMPLE_DATES.map(() => w)
      })
      const paramMatches = Array.from(
        script.matchAll(
          /param\(\s*"([^"]+)"\s*,\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*,\s*([-0-9.]+)(?:\s*,\s*([-0-9.]+))?\s*\)/g
        )
      )
      const parsedParams =
        paramMatches.length > 0
          ? paramMatches.map((m) => {
              const name = m[1]
              const defVal = Number(m[2])
              const minVal = Number(m[3])
              const maxVal = Number(m[4])
              const stepVal = m[5] ? Number(m[5]) : 1
              return {
                name,
                default: defVal,
                min: minVal,
                max: maxVal,
                step: stepVal,
                whole: Number.isInteger(defVal) && Number.isInteger(stepVal),
                value: body?.params?.[name] ?? defVal,
              }
            })
          : [
              {
                name: 'Trend days',
                default: 200,
                min: 20,
                max: 300,
                step: 10,
                whole: true,
                value: body?.params?.['Trend days'] ?? 200,
              },
            ]
      return json({
        reason: null,
        start: SAMPLE_DATES[0],
        end: SAMPLE_DATES[SAMPLE_DATES.length - 1],
        requested_start: body?.start ?? SAMPLE_DATES[0],
        late_start: false,
        bust: isBust,
        tickers,
        excluded: [],
        params: parsedParams,
        warnings: isBust ? ['The account was wiped out on 2025-11-01. The test stops there.'] : [],
        dates: SAMPLE_DATES,
        equity: isBust
          ? [10000, 6000, 3000, 1000, 0, 0]
          : [10000, 10250, 10420, 10310, 10740, 11180],
        account:
          deposit > 0
            ? {
                values: SAMPLE_DATES.map((_, idx) => capital + idx * deposit + idx * 220),
                hold_values: SAMPLE_DATES.map((_, idx) => capital + idx * deposit + idx * 150),
                paid_in: SAMPLE_DATES.map((_, idx) => capital + idx * deposit),
                final_value: capital + 5 * deposit + 1100,
                hold_final_value: capital + 5 * deposit + 750,
                total_paid_in: capital + 5 * deposit,
                money_weighted_return: 0.24,
              }
            : null,
        gross: [0.5, 1.0, 1.0, 0.5, 1.0, 1.0],
        weights,
        metrics: {
          start: SAMPLE_DATES[0],
          end: SAMPLE_DATES[SAMPLE_DATES.length - 1],
          total_return: isBust ? -1 : 0.118,
          ann_return: isBust ? -1 : 0.285,
          ann_vol: 0.105,
          sharpe: isBust ? null : 1.85,
          sortino: isBust ? null : 2.4,
          calmar: isBust ? null : 3.1,
          max_drawdown: isBust ? -1 : -0.028,
          longest_fall_days: 32,
          best_day: 0.022,
          worst_day: isBust ? -0.5 : -0.014,
          final_value: isBust ? 0 : 11180,
          exposure: 0.83,
          time_in_market: 0.9,
          turnover: 2.1,
          costs: 24.5,
          costs_share: 0.00245,
        },
        trade_summary: {
          closed: 8,
          open: 1,
          win_rate: 0.625,
          profit_factor: 2.1,
          avg_return: 0.016,
          avg_gain: 0.032,
          avg_loss: -0.015,
          avg_days: 22.4,
        },
        trades: [
          {
            ticker: tickers[0] ?? 'SPY',
            side: 'long',
            entry: SAMPLE_DATES[0],
            exit: SAMPLE_DATES[3],
            entry_price: 86.9565,
            exit_price: 94.7826,
            days: 92,
            pnl: 620,
            return: 0.06,
            costs: 8.2,
            worst: -0.021,
            best: 0.075,
            exit_reason: 'rule',
          },
          {
            ticker: tickers[1] ?? tickers[0] ?? 'GLD',
            side: 'long',
            entry: SAMPLE_DATES[4],
            exit: null,
            entry_price: 97.3913,
            exit_price: null,
            days: 30,
            pnl: 140,
            return: 0.028,
            costs: 3.1,
            worst: -0.012,
            best: 0.035,
            exit_reason: null,
          },
        ],
        exits: [
          {
            reason: 'rule',
            count: 5,
            win_rate: 0.8,
            avg_return: 0.031,
            avg_days: 27.6,
            pnl: 980,
            after_count: 5,
            after: 0.014,
            usual: 0.019,
          },
          {
            reason: 'stop_loss',
            count: 3,
            win_rate: 0.3333,
            avg_return: -0.009,
            avg_days: 13.7,
            pnl: -220,
            after_count: 3,
            after: null,
            usual: null,
          },
        ],
        assets: tickers.map((t) => ({
          ticker: t,
          pnl: 590,
          contribution: 0.059,
          trades: 4,
          held: 0.72,
          average_weight: w,
          last_weight: w,
          first: SAMPLE_DATES[0],
        })),
        comparisons: [
          {
            id: 'hold',
            label: 'Hold all, equal weights',
            values: [10000, 10140, 10300, 10180, 10520, 10840],
            metrics: {
              start: SAMPLE_DATES[0],
              end: SAMPLE_DATES[SAMPLE_DATES.length - 1],
              total_return: 0.084,
              ann_return: 0.2,
              ann_vol: 0.132,
              sharpe: 1.35,
              sortino: 1.75,
              calmar: 2.1,
              max_drawdown: -0.045,
              longest_fall_days: 45,
              best_day: 0.026,
              worst_day: -0.02,
            },
            beta: 0.78,
            correlation: 0.84,
            alpha: 0.042,
            alpha_low: -0.018,
            alpha_high: 0.102,
            same_risk_return: 0.162,
            same_risk_share: 0.8,
            up_capture: 0.71,
            down_capture: 0.45,
          },
          ...(body?.benchmark
            ? [
                {
                  id: 'benchmark',
                  label: body.benchmark,
                  values: [10000, 10100, 10220, 10150, 10440, 10700],
                  metrics: {
                    start: SAMPLE_DATES[0],
                    end: SAMPLE_DATES[SAMPLE_DATES.length - 1],
                    total_return: 0.07,
                    ann_return: 0.165,
                    ann_vol: 0.15,
                    sharpe: 1.1,
                    sortino: 1.4,
                    calmar: 1.8,
                    max_drawdown: -0.055,
                    longest_fall_days: 50,
                    best_day: 0.028,
                    worst_day: -0.024,
                  },
                  beta: 0.62,
                  correlation: 0.76,
                  alpha: 0.068,
                  alpha_low: 0.015,
                  alpha_high: 0.121,
                  same_risk_return: 0.118,
                  same_risk_share: 0.7,
                  up_capture: 0.82,
                  down_capture: 0.38,
                },
              ]
            : []),
        ],
        split: {
          date: SAMPLE_DATES[4],
          strategy: {
            before: {
              start: SAMPLE_DATES[0],
              end: SAMPLE_DATES[4],
              total_return: 0.074,
              ann_return: 0.24,
              ann_vol: 0.102,
              sharpe: 1.7,
              sortino: 2.1,
              calmar: 2.6,
              max_drawdown: -0.028,
              longest_fall_days: 32,
              best_day: 0.022,
              worst_day: -0.014,
            },
            after: {
              start: SAMPLE_DATES[4],
              end: SAMPLE_DATES[5],
              total_return: 0.041,
              ann_return: 0.35,
              ann_vol: 0.095,
              sharpe: 2.1,
              sortino: 2.8,
              calmar: 4.0,
              max_drawdown: -0.01,
              longest_fall_days: 8,
              best_day: 0.015,
              worst_day: -0.008,
            },
          },
          hold: {
            before: {
              start: SAMPLE_DATES[0],
              end: SAMPLE_DATES[4],
              total_return: 0.052,
              ann_return: 0.17,
              ann_vol: 0.13,
              sharpe: 1.2,
              sortino: 1.5,
              calmar: 1.8,
              max_drawdown: -0.045,
              longest_fall_days: 45,
              best_day: 0.026,
              worst_day: -0.02,
            },
            after: {
              start: SAMPLE_DATES[4],
              end: SAMPLE_DATES[5],
              total_return: 0.03,
              ann_return: 0.25,
              ann_vol: 0.12,
              sharpe: 1.6,
              sortino: 2.0,
              calmar: 2.8,
              max_drawdown: -0.015,
              longest_fall_days: 10,
              best_day: 0.018,
              worst_day: -0.01,
            },
          },
        },
        calendar: isBust
          ? null
          : sampleCalendarReturns([0.025, 0.0166, -0.0106, 0.0417, 0.041]),
        resampled: isBust
          ? null
          : {
              paths: 1000,
              total_return: { '5': 0.02, '25': 0.07, '50': 0.11, '75': 0.15, '95': 0.22 },
              max_drawdown: { '5': -0.09, '25': -0.06, '50': -0.04, '75': -0.025, '95': -0.015 },
              loss_share: 0.08,
            },
        falls: [
          {
            start: SAMPLE_DATES[2],
            low: SAMPLE_DATES[3],
            end: SAMPLE_DATES[4],
            hold: -0.062,
            strategy: -0.021,
            strategy_worst: -0.028,
          },
        ],
        rolling_year: isBust
          ? null
          : {
              dates: SAMPLE_DATES.slice(2),
              strategy: [0.11, 0.14, 0.12, 0.18],
              hold: [0.08, 0.1, 0.09, 0.13],
              summary: {
                strategy: { worst: 0.05, median: 0.13, best: 0.21, loss_share: 0.0 },
                hold: { worst: -0.02, median: 0.09, best: 0.16, loss_share: 0.05 },
              },
              ahead_share: 0.72,
            },
        conditions: isBust
          ? null
          : [
              { id: 'rising', days: 560, share: 0.68, strategy: 0.15, hold: 0.19 },
              { id: 'falling', days: 260, share: 0.32, strategy: 0.03, hold: -0.14 },
              { id: 'calm', days: 520, share: 0.63, strategy: 0.12, hold: 0.13 },
              { id: 'turbulent', days: 300, share: 0.37, strategy: 0.07, hold: -0.01 },
            ],
        timing: isBust
          ? null
          : {
              tries: 500,
              better_share: 0.12,
              actual: 0.285,
              median: 0.16,
              low: 0.04,
              high: 0.27,
            },
        concentration: isBust
          ? null
          : {
              days: [
                { count: 0, without_best: { strategy: 0.14, hold: 0.11 }, without_worst: { strategy: 0.14, hold: 0.11 } },
                { count: 5, without_best: { strategy: 0.1, hold: 0.07 }, without_worst: { strategy: 0.18, hold: 0.16 } },
                { count: 10, without_best: { strategy: 0.07, hold: 0.04 }, without_worst: { strategy: 0.21, hold: 0.19 } },
                { count: 20, without_best: { strategy: 0.02, hold: -0.01 }, without_worst: { strategy: 0.27, hold: 0.25 } },
              ],
              trades: {
                count: 263,
                profit: 10000,
                best: [
                  { count: 1, profit: 2000 },
                  { count: 3, profit: 5000 },
                  { count: 5, profit: 7900 },
                ],
              },
            },
        rules: isTargetStrategy
          ? []
          : [
              {
                rule: 'enter',
                share: 0.42,
                join: 'and',
                parts: [
                  { text: 'close > sma(close, 200)', share: 0.64 },
                  { text: 'rsi(close, 14) < 35 and sma(close, 20) > sma(close, 50)', share: 0.58 },
                ],
              },
              {
                rule: 'exit',
                share: 0.004,
                join: null,
                parts: [],
              },
            ],
        risk_free: null,
        plots: [
          {
            name: 'Moving average',
            lines: [
              {
                ticker: tickers[0] ?? 'SPY',
                values: [395, 402, 410, 412, 418, 425],
              },
            ],
          },
        ],
      })
    }

    return json({ detail: `Unmocked endpoint: ${path}` }, 404)
  })
}

/**
 * What POST /backtest/blocks answers. A script containing REFUSE gets no blocks, SCRIPT_ERR a script
 * error, DIFFERENT blocks whose mark differs from the script's, PLOTS says it draws lines.
 */
export function mockBlocksResponse(script: string) {
  if (script.includes('SYNTAX_ERR') || script.includes('unknown_fn(')) {
    const idx = script.split('\n').findIndex((l) => l.includes('SYNTAX_ERR') || l.includes('unknown_fn('))
    return {
      ok: false,
      error: { message: 'Unknown function or invalid expression.', line: idx + 1, column: 1 },
    }
  }
  if (script.includes('REFUSE')) {
    return {
      ok: true,
      error: null,
      blocks: null,
      reason: 'Blocks cannot say a custom function.',
      mark: null,
      plots: false,
    }
  }
  const mark = script.includes('DIFFERENT') ? 'mark-script' : 'mark-same'
  return {
    ok: true,
    error: null,
    blocks: createDefaultBlockStrategy(),
    reason: null,
    mark,
    plots: script.includes('PLOTS'),
  }
}
