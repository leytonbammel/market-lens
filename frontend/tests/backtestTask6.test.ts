import { describe, expect, it } from 'vitest'
import {
  DEFAULT_BACKTEST_SETTINGS,
  type BacktestSuccessResponse,
  type MarketConditionRow,
  type StressResponse,
} from '../src/api/backtestApi.ts'
import { describeHttpError, formatApiValidationError } from '../src/utils/apiErrors.ts'
import {
  buildConditionsSummary,
  canApplySweepParams,
  CONDITIONS_METHOD_LINE,
  effectiveStressAnnReturn,
  evaluateHoldUpChecklist,
  SHORT_CONDITION_SAMPLE_DAYS,
  summarizeStressGroup,
} from '../src/utils/backtest/holdUp.ts'
import { getLoadingTickers } from '../src/utils/backtest/loading.ts'
import { escapePlotlyText } from '../src/utils/backtest/plotlyText.ts'
import {
  decodeSharedStrategy,
  encodeSharedStrategy,
} from '../src/utils/backtest/shareLink.ts'
import {
  BACKTEST_LIMITS,
  parsePersistedBacktestState,
  sanitizeAssetCosts,
  sanitizeBacktestSettings,
  sanitizeParams,
  sanitizeStrategy,
  type Strategy,
} from '../src/utils/backtest/storage.ts'
import { MAX_TICKERS, sanitizeTickers } from '../src/utils/presets.ts'

function makeBaseResult(): BacktestSuccessResponse {
  return {
    reason: null,
    start: '2021-01-04',
    end: '2023-12-29',
    requested_start: '2021-01-04',
    late_start: false,
    late_reason: null,
    bust: false,
    tickers: ['SPY', 'GLD'],
    excluded: [],
    params: [],
    warnings: [],
    dates: ['2021-01-04', '2021-01-05'],
    equity: [10000, 10200],
    account: null,
    gross: [1, 1],
    weights: { SPY: [0.5, 0.5], GLD: [0.5, 0.5] },
    metrics: {
      start: '2021-01-04',
      end: '2023-12-29',
      total_return: 0.28,
      ann_return: 0.086,
      ann_vol: 0.11,
      sharpe: 0.78,
      sortino: 1.1,
      calmar: 0.9,
      max_drawdown: -0.095,
      longest_fall_days: 90,
      best_day: 0.025,
      worst_day: -0.022,
      final_value: 12800,
      exposure: 0.85,
      time_in_market: 0.9,
      turnover: 2.1,
      costs: 80,
      costs_share: 0.008,
    },
    trade_summary: {
      closed: 10,
      open: 0,
      win_rate: 0.6,
      profit_factor: 1.5,
      avg_return: 0.01,
      avg_gain: 0.03,
      avg_loss: -0.015,
      avg_days: 15,
    },
    trades: [],
    assets: [],
    comparisons: [
      {
        id: 'hold',
        label: 'Hold all, equal weights',
        values: [10000, 10100],
        metrics: {
          start: '2021-01-04',
          end: '2023-12-29',
          total_return: 0.22,
          ann_return: 0.068,
          ann_vol: 0.14,
          sharpe: 0.5,
          sortino: 0.7,
          calmar: 0.4,
          max_drawdown: -0.18,
          longest_fall_days: 140,
          best_day: 0.03,
          worst_day: -0.035,
        },
        beta: 0.7,
        correlation: 0.85,
      },
    ],
    split: null,
    calendar: null,
    resampled: null,
    falls: [],
    rolling_year: null,
    conditions: null,
    timing: null,
    risk_free: null,
    plots: [],
  }
}

describe('Item 2: backtest request limits match backend/routers/backtest.py', () => {
  // Exact table of limits from backend/routers/backtest.py, params.py, and backtest_lang.py
  const BACKEND_LIMITS = {
    capital: { min: 100, max: 1e12 },
    fee: { min: 0, max: 0.05 },
    slippage: { min: 0, max: 0.05 },
    fixed_fee: { min: 0, max: 1e6 },
    max_leverage: { min: 0.1, max: 5 },
    borrow_rate: { min: 0, max: 1 },
    deposit: { min: 0, max: 1e9 },
    holdout: { min: 0, max: 0.8 },
    asset_costs: { min: 0, max: 0.1, maxEntries: 25 },
    params: { maxEntries: 20 },
    tickers: { min: 1, max: 25 },
    script: { maxLength: 20_000 },
  } as const

  it('matches every limit in BACKTEST_LIMITS and MAX_TICKERS', () => {
    expect(BACKTEST_LIMITS).toEqual(BACKEND_LIMITS)
    expect(MAX_TICKERS).toBe(BACKEND_LIMITS.tickers.max)
  })

  it('clamps settings, asset_costs, params, tickers, and script length in storage & share links', async () => {
    const low = sanitizeBacktestSettings({
      capital: 1,
      fee: -0.1,
      slippage: -0.1,
      fixed_fee: -10,
      max_leverage: 0.01,
      borrow_rate: -0.5,
      deposit: -100,
      holdout: -0.2,
    })
    expect(low.capital).toBe(100)
    expect(low.fee).toBe(0)
    expect(low.slippage).toBe(0)
    expect(low.fixed_fee).toBe(0)
    expect(low.max_leverage).toBe(0.1)
    expect(low.borrow_rate).toBe(0)
    expect(low.deposit).toBe(0)
    expect(low.holdout).toBe(0)

    const high = sanitizeBacktestSettings({
      capital: 1e15,
      fee: 0.5,
      slippage: 0.5,
      fixed_fee: 1e9,
      max_leverage: 20,
      borrow_rate: 5,
      deposit: 1e12,
      holdout: 0.95,
    })
    expect(high.capital).toBe(1e12)
    expect(high.fee).toBe(0.05)
    expect(high.slippage).toBe(0.05)
    expect(high.fixed_fee).toBe(1e6)
    expect(high.max_leverage).toBe(5)
    expect(high.borrow_rate).toBe(1)
    expect(high.deposit).toBe(1e9)
    expect(high.holdout).toBe(0.8)

    const manyCosts: Record<string, number> = {}
    for (let i = 0; i < 40; i += 1) manyCosts[`T${i}`] = 0.01
    expect(Object.keys(sanitizeAssetCosts(manyCosts)).length).toBe(25)
    expect(sanitizeAssetCosts({ SPY: 0.11, QQQ: -0.01, GLD: 0.1 })).toEqual({ GLD: 0.1 })

    const manyParams: Record<string, number> = {}
    for (let i = 0; i < 30; i += 1) manyParams[`p${i}`] = i
    expect(Object.keys(sanitizeParams(manyParams)).length).toBe(20)

    const manyTickers = Array.from({ length: 40 }, (_, i) => `T${i}`)
    expect(sanitizeTickers(manyTickers).length).toBe(25)

    const fallback: Strategy = {
      id: 'x',
      name: 'X',
      kind: 'script',
      script: 'target = 1',
      blocks: null,
      params: {},
    }
    const longScript = 'a'.repeat(25_000)
    expect(sanitizeStrategy({ ...fallback, script: longScript }, fallback).script.length).toBe(20_000)

    // Share link round-trip clamps out-of-range capital (1 -> 100)
    const token = await encodeSharedStrategy({
      strategy: fallback,
      settings: { ...DEFAULT_BACKTEST_SETTINGS, capital: 1 },
      benchmark: 'SPY',
    })
    const decoded = await decodeSharedStrategy(token)
    expect(decoded?.settings.capital).toBe(100)
  })

  it('persists dirty flag in parsePersistedBacktestState', () => {
    const fallback: Strategy = {
      id: 'x',
      name: 'X',
      kind: 'script',
      script: 'target = 1',
      blocks: null,
      params: {},
    }
    expect(parsePersistedBacktestState({ dirty: true }, fallback).dirty).toBe(true)
    expect(parsePersistedBacktestState({ dirty: false }, fallback).dirty).toBe(false)
    expect(parsePersistedBacktestState({}, fallback).dirty).toBe(false)
  })

  it('formats Pydantic 422 JSON validation errors as plain sentences naming the field', () => {
    const body = JSON.stringify({
      detail: [
        {
          type: 'greater_than_equal',
          loc: ['body', 'settings', 'capital'],
          msg: 'Input should be greater than or equal to 100',
          input: 1,
        },
      ],
    })
    const msg = describeHttpError(422, body)
    expect(msg).toBe('Starting money must be greater than or equal to 100.')
    expect(msg).not.toContain('{')
    expect(msg).not.toContain('detail')

    const stringDetail = describeHttpError(
      422,
      JSON.stringify({ detail: 'The end must be after the start.' })
    )
    expect(stringDetail).toBe('The end must be after the start.')

    const assetCostErr = formatApiValidationError(
      422,
      JSON.stringify({
        detail: [
          {
            loc: ['body', 'settings', 'asset_costs', 'SPY'],
            msg: 'Input should be less than or equal to 0.1',
          },
        ],
      })
    )
    expect(assetCostErr).toBe('Costs per asset (SPY) must be less than or equal to 0.1.')
  })
})

describe('Item 3: stress checklist handles wipe-outs and reports unjudged rows', () => {
  it('treats total_return <= -1 as a full loss (-1) even when ann_return is null', () => {
    expect(
      effectiveStressAnnReturn({
        total_return: -1,
        ann_return: null,
        ann_vol: null,
        sharpe: null,
        max_drawdown: -1,
        trades: 5,
      })
    ).toBe(-1)

    const stress: StressResponse = {
      reason: null,
      base: {
        total_return: 0.4,
        ann_return: 0.12,
        ann_vol: 0.15,
        sharpe: 0.8,
        max_drawdown: -0.1,
        trades: 10,
      },
      groups: [
        {
          id: 'period',
          rows: [
            {
              label: '2021–2022',
              total_return: 0.15,
              ann_return: 0.11,
              ann_vol: 0.12,
              sharpe: 0.9,
              max_drawdown: -0.08,
              trades: 4,
            },
            {
              label: '2022–2023',
              total_return: -1,
              ann_return: null,
              ann_vol: null,
              sharpe: null,
              max_drawdown: -1,
              trades: 6,
            },
          ],
        },
      ],
    }

    const items = evaluateHoldUpChecklist({ result: makeBaseResult(), stress, sweep: null })
    const stressItem = items.find((i) => i.id === 'stress')!
    expect(stressItem.status).toBe('did_not')
    expect(stressItem.detail).toContain('-100.0%/yr')
    expect(stressItem.detail).toContain('2022–2023')

    const groupSummary = summarizeStressGroup(stress.groups[0], stress.base)
    expect(groupSummary).toContain('-100.0%')
  })

  it('reports how many stress rows could not be judged', () => {
    const stress: StressResponse = {
      reason: null,
      base: {
        total_return: 0.4,
        ann_return: 0.12,
        ann_vol: 0.15,
        sharpe: 0.8,
        max_drawdown: -0.1,
        trades: 10,
      },
      groups: [
        {
          id: 'period',
          rows: [
            {
              label: 'First half',
              total_return: 0.2,
              ann_return: 0.1,
              ann_vol: 0.12,
              sharpe: 0.8,
              max_drawdown: -0.05,
              trades: 5,
            },
            {
              label: 'Too short',
              total_return: null,
              ann_return: null,
              ann_vol: null,
              sharpe: null,
              max_drawdown: null,
              trades: 0,
            },
            {
              label: 'Also short',
              total_return: 0.02,
              ann_return: null,
              ann_vol: null,
              sharpe: null,
              max_drawdown: null,
              trades: 1,
            },
          ],
        },
      ],
    }

    const items = evaluateHoldUpChecklist({ result: makeBaseResult(), stress, sweep: null })
    const stressItem = items.find((i) => i.id === 'stress')!
    expect(stressItem.status).toBe('held_up')
    expect(stressItem.detail).toContain('2 rows could not be judged')
  })
})

describe('Item 4: getLoadingTickers treats unknown tickers as loading (except CSV)', () => {
  it('blocks when a needed ticker has no status entry yet, but skips CSV tickers', () => {
    const blocking = getLoadingTickers(['SPY', 'FRED:VIXCLS', 'CSV:Custom1'], {
      SPY: { state: 'ok', detail: null, jobId: null, startedAt: 1 },
    })
    expect(blocking).toEqual(['FRED:VIXCLS'])
  })

  it('does not block when a ticker is in a terminal state (ok or error)', () => {
    const blocking = getLoadingTickers(['SPY', 'BAD'], {
      SPY: { state: 'ok', detail: null, jobId: null, startedAt: 1 },
      BAD: { state: 'error', detail: 'Not found', jobId: 'j1', startedAt: 1 },
    })
    expect(blocking).toEqual([])
  })
})

describe('Item 7: escapePlotlyText neutralises HTML and Plotly template syntax', () => {
  it('escapes &, <, > and neutralises %{', () => {
    expect(escapePlotlyText('<a href="https://evil.example">Click</a>')).toBe(
      '&lt;a href="https://evil.example"&gt;Click&lt;/a&gt;'
    )
    expect(escapePlotlyText('A & B %{x} <script>')).toBe(
      'A &amp; B &#37;{x} &lt;script&gt;'
    )
    expect(escapePlotlyText(null)).toBe('')
    expect(escapePlotlyText(undefined)).toBe('')
  })
})

describe('Item 9: canApplySweepParams disables applying values when draft script changed', () => {
  it('allows when scripts match and blocks with a reason when they differ', () => {
    expect(canApplySweepParams('target = 1', 'target = 1')).toEqual({
      allowed: true,
      reason: null,
    })
    const res = canApplySweepParams('target = 1', 'target = 0.5')
    expect(res.allowed).toBe(false)
    expect(res.reason).toMatch(/script changed/i)
  })
})

describe('Item 13: buildConditionsSummary ("When it worked")', () => {
  it('groups the 4 rows into two pairs, flags short samples under 2 years, and avoids advice wording', () => {
    const rows: MarketConditionRow[] = [
      { id: 'rising', days: 620, share: 0.72, strategy: 0.14, hold: 0.18 },
      { id: 'falling', days: 240, share: 0.28, strategy: 0.04, hold: -0.15 },
      { id: 'calm', days: 510, share: 0.59, strategy: 0.11, hold: 0.12 },
      { id: 'turbulent', days: 350, share: 0.41, strategy: 0.06, hold: -0.02 },
    ]
    const pairs = buildConditionsSummary(rows)
    expect(pairs).not.toBeNull()
    expect(pairs).toHaveLength(2)
    expect(pairs![0].id).toBe('trend')
    expect(pairs![0].rows[0].isShortSample).toBe(false)
    expect(pairs![0].rows[1].isShortSample).toBe(true)
    expect(pairs![1].id).toBe('volatility')
    expect(pairs![1].rows[0].isShortSample).toBe(false)
    expect(pairs![1].rows[1].isShortSample).toBe(true)
    expect(SHORT_CONDITION_SAMPLE_DAYS).toBe(504)
    expect(CONDITIONS_METHOD_LINE).toContain('200-day average')
    expect(CONDITIONS_METHOD_LINE).toContain('21 days')
    for (const pair of pairs!) {
      expect(pair.sentence.length).toBeGreaterThan(20)
      expect(pair.sentence).not.toMatch(/\b(buy|sell|should|recommend|best to)\b/i)
    }
  })

  it('handles groups with fewer than 60 days (null returns) and null conditions', () => {
    expect(buildConditionsSummary(null)).toBeNull()
    expect(buildConditionsSummary([])).toBeNull()

    const rows: MarketConditionRow[] = [
      { id: 'rising', days: 300, share: 0.88, strategy: 0.12, hold: 0.15 },
      { id: 'falling', days: 40, share: 0.12, strategy: null, hold: null },
      { id: 'calm', days: 50, share: 0.5, strategy: null, hold: null },
      { id: 'turbulent', days: 50, share: 0.5, strategy: null, hold: null },
    ]
    const pairs = buildConditionsSummary(rows)!
    expect(pairs[0].sentence).toContain('fewer than 60 days')
    expect(pairs[1].sentence).toContain('60-day minimum')
  })
})
