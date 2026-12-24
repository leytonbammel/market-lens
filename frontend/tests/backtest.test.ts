import { describe, expect, it } from 'vitest'
import {
  DEFAULT_BACKTEST_SETTINGS,
  type BacktestRequest,
  type BacktestSuccessResponse,
} from '../src/api/backtestApi.ts'
import {
  buildLoadedDataFingerprint,
  getBacktestLoadPlan,
  getLoadingTickers,
  subtractCalendarDays,
} from '../src/utils/backtest/loading.ts'
import { BACKTEST_REFERENCE, filterReferenceItems } from '../src/utils/backtest/reference.ts'
import {
  buildMonthlyMatrix,
  buildRequestFingerprint,
  buildTradesCsv,
  computeDrawdownSeries,
  computeHoldYearlyReturns,
  describeBacktestProblem,
  formatAssumptionsSummary,
  formatBacktestMoney,
  formatBacktestNumber,
  formatBacktestPct,
  formatExclusionReason,
  formatExitReason,
  resolveScriptParams,
} from '../src/utils/backtest/results.ts'
import {
  parsePersistedBacktestState,
  sanitizeBacktestSettings,
  sanitizeBenchmark,
  type Strategy,
} from '../src/utils/backtest/storage.ts'
import { buildBacktestVerdict } from '../src/utils/backtest/summary.ts'
import { BACKTEST_TEMPLATES, getDefaultTemplate } from '../src/utils/backtest/templates.ts'

describe('backtest templates & reference', () => {
  it('provides at least 10 templates with param() and plain scripts', () => {
    expect(BACKTEST_TEMPLATES.length).toBeGreaterThanOrEqual(10)
    const ids = new Set(BACKTEST_TEMPLATES.map((t) => t.id))
    expect(ids.size).toBe(BACKTEST_TEMPLATES.length)
    for (const tpl of BACKTEST_TEMPLATES) {
      expect(tpl.script).toContain('param(')
      expect(tpl.script).not.toContain('${')
      expect(tpl.summary.length).toBeGreaterThan(10)
    }
    const shortTpl = BACKTEST_TEMPLATES.find((t) => t.id === 'long-short-momentum')
    expect(shortTpl?.settings?.allow_short).toBe(true)
  })

  it('filters function reference items by name, group, or description', () => {
    expect(BACKTEST_REFERENCE.length).toBeGreaterThan(40)
    const rsi = filterReferenceItems(BACKTEST_REFERENCE, 'rsi')
    expect(rsi.some((i) => i.name === 'rsi')).toBe(true)
    const empty = filterReferenceItems(BACKTEST_REFERENCE, 'zzzznonexistent')
    expect(empty).toEqual([])
  })
})

describe('backtest storage sanitisation', () => {
  const fallback: Strategy = {
    id: getDefaultTemplate().id,
    name: getDefaultTemplate().name,
    kind: 'script',
    script: getDefaultTemplate().script,
    blocks: null,
    params: {},
  }

  it('clamps invalid settings and restores defaults', () => {
    const clean = sanitizeBacktestSettings({
      capital: -50,
      fee: 0.9,
      slippage: Number.NaN,
      fill: 'invalid',
      max_leverage: 100,
      allow_short: 'yes',
      borrow_rate: -1,
      holdout: 0.99,
    })
    expect(clean.capital).toBe(100)
    expect(clean.fee).toBe(0.05)
    expect(clean.slippage).toBe(DEFAULT_BACKTEST_SETTINGS.slippage)
    expect(clean.fill).toBe('next')
    expect(clean.max_leverage).toBe(5)
    expect(clean.allow_short).toBe(false)
    expect(clean.borrow_rate).toBe(0)
    expect(clean.holdout).toBe(0.8)
  })

  it('sanitises benchmark tickers and allows explicit null', () => {
    expect(sanitizeBenchmark(null)).toBeNull()
    expect(sanitizeBenchmark('')).toBeNull()
    expect(sanitizeBenchmark('  qqq ')).toBe('QQQ')
    expect(sanitizeBenchmark('bad ticker!')).toBe('SPY')
  })

  it('parses malformed persisted state safely', () => {
    const parsed = parsePersistedBacktestState('corrupt', fallback)
    expect(parsed.strategy.id).toBe(fallback.id)
    expect(parsed.benchmark).toBe('SPY')
    expect(parsed.settings).toEqual(DEFAULT_BACKTEST_SETTINGS)
  })
})

describe('backtest data loading plan', () => {
  it('subtracts calendar days and clamps to 1900-01-01', () => {
    expect(subtractCalendarDays('2025-03-10', 10)).toBe('2025-02-28')
    expect(subtractCalendarDays('1900-01-05', 30)).toBe('1900-01-01')
    expect(subtractCalendarDays('2025-03-10', 0)).toBe('2025-03-10')
  })

  it('leaves non-backtest views completely untouched', () => {
    const range = { start: '2024-01-01', end: '2025-01-01' }
    const plan = getBacktestLoadPlan(
      'overview',
      ['SPY', 'GLD'],
      range,
      { series: ['FRED:T10Y2Y'], lookbackDays: 280 },
      'QQQ'
    )
    expect(plan.range).toBe(range)
    expect(plan.extras).toEqual([])
  })

  it('extends range by lookbackDays and includes script series + benchmark + risk-free on backtest view', () => {
    const range = { start: '2024-07-01', end: '2025-07-01' }
    const plan = getBacktestLoadPlan(
      'backtest',
      ['SPY', 'GLD'],
      range,
      { series: ['FRED:T10Y2Y', 'SPY'], lookbackDays: 100 },
      'TLT',
      'tbill'
    )
    expect(plan.range).toEqual({ start: '2024-03-23', end: '2025-07-01' })
    expect(plan.extras).toEqual(['FRED:T10Y2Y', 'TLT'])
    expect(plan.neededTickers).toEqual(['SPY', 'GLD', 'FRED:T10Y2Y', 'TLT', 'FRED:DTB3'])

    const fp1 = buildLoadedDataFingerprint(['SPY'], {
      SPY: { state: 'ok', detail: null, jobId: null, startedAt: 100 },
    })
    const fp2 = buildLoadedDataFingerprint(['SPY'], {
      SPY: { state: 'ok', detail: null, jobId: null, startedAt: 200 },
    })
    expect(fp1).not.toBe(fp2)
  })

  it('detects tickers still loading', () => {
    const blocking = getLoadingTickers(['SPY', 'FRED:T10Y2Y', 'CSV:MyFund'], {
      SPY: { state: 'ok', detail: null, jobId: null, startedAt: 1 },
      'FRED:T10Y2Y': { state: 'running', detail: null, jobId: 'j1', startedAt: 1 },
      'CSV:MyFund': { state: 'pending', detail: null, jobId: null, startedAt: 1 },
    })
    expect(blocking).toEqual(['FRED:T10Y2Y'])
  })
})

describe('backtest verdict & formatting utilities', () => {
  const sampleResult: BacktestSuccessResponse = {
    reason: null,
    start: '2022-01-03',
    end: '2024-12-31',
    requested_start: '2022-01-03',
    late_start: false,
    bust: false,
    tickers: ['SPY', 'GLD'],
    excluded: [],
    params: [],
    warnings: [],
    dates: ['2022-01-03', '2023-06-01', '2024-12-31'],
    equity: [10000, 11200, 12800],
    gross: [1, 1, 0.5],
    weights: { SPY: [0.5, 0.5, 0.5], GLD: [0.5, 0.5, 0] },
    metrics: {
      start: '2022-01-03',
      end: '2024-12-31',
      total_return: 0.28,
      ann_return: 0.086,
      ann_vol: 0.11,
      sharpe: 0.78,
      sortino: 1.1,
      calmar: 0.95,
      max_drawdown: -0.09,
      longest_fall_days: 120,
      best_day: 0.025,
      worst_day: -0.021,
      final_value: 12800,
      exposure: 0.75,
      time_in_market: 0.82,
      turnover: 2.4,
      costs: 45,
      costs_share: 0.0045,
    },
    trade_summary: {
      closed: 12,
      open: 1,
      win_rate: 0.58,
      profit_factor: 1.6,
      avg_return: 0.02,
      avg_gain: 0.05,
      avg_loss: -0.02,
      avg_days: 45,
    },
    trades: [
      {
        ticker: 'SPY',
        side: 'long',
        entry: '2022-01-04',
        exit: '2022-06-01',
        entry_price: 400,
        exit_price: 420,
        days: 148,
        pnl: 250,
        return: 0.05,
        costs: 5,
        worst: -0.025,
        best: 0.072,
        exit_reason: 'rule',
      },
      {
        ticker: 'GLD',
        side: 'long',
        entry: '2024-11-01',
        exit: null,
        entry_price: 200,
        exit_price: null,
        days: 60,
        pnl: 40,
        return: 0.01,
        costs: 2,
        worst: -0.01,
        best: 0.02,
        exit_reason: null,
      },
    ],
    assets: [],
    comparisons: [
      {
        id: 'hold',
        label: 'Hold all, equal weights',
        values: [10000, 10500, 11800],
        metrics: {
          start: '2022-01-03',
          end: '2024-12-31',
          total_return: 0.18,
          ann_return: 0.057,
          ann_vol: 0.15,
          sharpe: 0.38,
          sortino: 0.52,
          calmar: 0.32,
          max_drawdown: -0.18,
          longest_fall_days: 220,
          best_day: 0.03,
          worst_day: -0.035,
        },
        beta: 0.65,
        correlation: 0.72,
      },
    ],
    split: {
      date: '2024-02-01',
      strategy: {
        before: {
          start: '2022-01-03',
          end: '2024-02-01',
          total_return: 0.16,
          ann_return: 0.075,
          ann_vol: 0.11,
          sharpe: 0.68,
          sortino: 0.9,
          calmar: 0.8,
          max_drawdown: -0.09,
          longest_fall_days: 120,
          best_day: 0.025,
          worst_day: -0.021,
        },
        after: {
          start: '2024-02-01',
          end: '2024-12-31',
          total_return: 0.103,
          ann_return: 0.112,
          ann_vol: 0.1,
          sharpe: 1.12,
          sortino: 1.4,
          calmar: 1.8,
          max_drawdown: -0.06,
          longest_fall_days: 40,
          best_day: 0.018,
          worst_day: -0.015,
        },
      },
      hold: {
        before: {
          start: '2022-01-03',
          end: '2024-02-01',
          total_return: 0.1,
          ann_return: 0.048,
          ann_vol: 0.15,
          sharpe: 0.32,
          sortino: 0.44,
          calmar: 0.26,
          max_drawdown: -0.18,
          longest_fall_days: 220,
          best_day: 0.03,
          worst_day: -0.035,
        },
        after: {
          start: '2024-02-01',
          end: '2024-12-31',
          total_return: 0.072,
          ann_return: 0.08,
          ann_vol: 0.13,
          sharpe: 0.61,
          sortino: 0.85,
          calmar: 0.9,
          max_drawdown: -0.08,
          longest_fall_days: 55,
          best_day: 0.02,
          worst_day: -0.02,
        },
      },
    },
    calendar: {
      monthly: [
        { period: '2024-01', start: '2024-01-02', end: '2024-01-31', return: 0.02, partial: false },
        { period: '2024-02', start: '2024-01-31', end: '2024-02-15', return: -0.01, partial: true },
      ],
      yearly: [
        { period: '2024', start: '2024-01-02', end: '2024-02-15', return: 0.0098, partial: true },
      ],
    },
    resampled: null,
    risk_free: null,
    plots: [],
  }

  it('builds a neutral plain-language verdict comparing yearly before/after and Sharpe divergence', () => {
    const verdict = buildBacktestVerdict(sampleResult)
    expect(verdict).toContain('ahead of holding all assets equally')
    expect(verdict).toContain('smaller than holding')
    expect(verdict).toContain('After 2024-02-01 it returned +11.2% a year, against +7.5% before; holding returned +8.0% a year.')
    expect(verdict).toContain('Only 12 closed trades')
    expect(verdict.toLowerCase()).not.toContain('buy')
    expect(verdict.toLowerCase()).not.toContain('sell')

    const none = (open: number) =>
      buildBacktestVerdict({ ...sampleResult, trade_summary: { ...sampleResult.trade_summary, closed: 0, open } })
    expect(none(4)).toContain('Every position it opened was still held at the end')
    expect(none(0)).toContain('It held nothing in this period.')

    // Lower return but higher Sharpe than holding
    const lowerRetHigherSharpe: BacktestSuccessResponse = {
      ...sampleResult,
      metrics: { ...sampleResult.metrics, total_return: 0.12, sharpe: 1.2 },
    }
    expect(buildBacktestVerdict(lowerRetHigherSharpe)).toContain(
      'Even with the lower return, its return per unit of risk (Sharpe 1.20) was higher than holding (0.38).'
    )

    // Higher return but lower Sharpe than holding
    const higherRetLowerSharpe: BacktestSuccessResponse = {
      ...sampleResult,
      metrics: { ...sampleResult.metrics, total_return: 0.3, sharpe: 0.2 },
    }
    expect(buildBacktestVerdict(higherRetLowerSharpe)).toContain(
      'Despite the higher return, its return per unit of risk (Sharpe 0.20) was lower than holding (0.38).'
    )
  })

  it('never formats null/NaN as NaN or undefined', () => {
    expect(formatBacktestPct(null)).toBe('–')
    expect(formatBacktestPct(Number.NaN)).toBe('–')
    expect(formatBacktestNumber(undefined)).toBe('–')
    expect(formatBacktestMoney(null)).toBe('–')
    expect(formatBacktestPct(0.1234, 1, true)).toBe('+12.3%')
  })

  it('computes drawdown including wipe-out, exit/exclusion reasons, hold yearly returns, and param clamping', () => {
    expect(computeDrawdownSeries([100, 120, 90, 0])).toEqual([0, 0, -0.25, -1])

    expect(formatExitReason(null)).toBe('Still open')
    expect(formatExitReason('rule')).toBe('Exit rule')
    expect(formatExitReason('target')).toBe('Target weight')
    expect(formatExitReason('data_ended')).toBe('No more prices')
    expect(formatExclusionReason('not_investable')).toContain('usable in rules with series()')
    expect(formatExclusionReason('non_positive_price')).toContain('zero or negative')

    const holdYearly = computeHoldYearlyReturns(
      ['2023-06-01', '2023-12-29', '2024-06-01', '2024-12-31'],
      [100, 110, 115, 121]
    )
    expect(holdYearly['2023']).toBeCloseTo(0.1, 6)
    expect(holdYearly['2024']).toBeCloseTo(0.1, 6)

    const matrix = buildMonthlyMatrix(
      sampleResult.calendar!.monthly,
      sampleResult.calendar!.yearly,
      { '2024': 0.05 }
    )
    expect(matrix).toHaveLength(1)
    expect(matrix[0].year).toBe('2024')
    expect(matrix[0].months[0]?.return).toBe(0.02)
    expect(matrix[0].months[1]?.partial).toBe(true)
    expect(matrix[0].yearly?.return).toBe(0.0098)
    expect(matrix[0].holdYearly).toBe(0.05)

    const csv = buildTradesCsv(sampleResult.trades)
    expect(csv).toContain('Worst Move,Best Move')
    expect(csv).toContain('Exit rule')
    expect(csv).toContain('Still open')

    const reconciled = resolveScriptParams(
      [{ name: 'Days', default: 50, min: 10, max: 200, step: 5, whole: true, value: 50 }],
      { Days: 500, RemovedParam: 12 }
    )
    expect(reconciled.adjusted).toBe(true)
    expect(reconciled.resolved).toEqual({ Days: 200 })

    const prob = describeBacktestProblem({
      reason: 'warm_up',
      excluded: [],
      lookback_days: 280,
    })
    expect(prob.detail).toContain('280 days')

    expect(formatAssumptionsSummary(DEFAULT_BACKTEST_SETTINGS, 'SPY')).toContain('vs SPY')
  })

  it('detects input changes via request fingerprint', () => {
    const req: BacktestRequest = {
      script: 'enter(close > sma(close, 50))',
      params: { a: 1, b: 2 },
      tickers: ['SPY'],
      start: '2024-01-01',
      end: '2025-01-01',
      settings: DEFAULT_BACKTEST_SETTINGS,
      benchmark: 'SPY',
      base: null,
      rf: null,
    }
    const fp1 = buildRequestFingerprint(req)
    const fp2 = buildRequestFingerprint({ ...req, params: { b: 2, a: 1 } })
    const fp3 = buildRequestFingerprint({ ...req, benchmark: null })
    expect(fp1).toBe(fp2)
    expect(fp1).not.toBe(fp3)
  })
})
