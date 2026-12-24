import { describe, expect, it } from 'vitest'
import {
  DEFAULT_BACKTEST_SETTINGS,
  type BacktestSuccessResponse,
  type CheckParam,
  type StressResponse,
  type SweepResponse,
} from '../src/api/backtestApi.ts'
import {
  compileBlocksWithMap,
  describeBlocks,
  sanitizeBlocks,
  validateBlocks,
} from '../src/utils/backtest/blocks.ts'
import { createDefaultBlockStrategy } from '../src/utils/backtest/blocksMeta.ts'
import {
  appendRunHistory,
  describeRunDiff,
  MAX_RUN_HISTORY,
  numberRunName,
  type BacktestRunHistoryItem,
} from '../src/store/useBacktestRunStore.ts'
import { rebaseRunsToCommonDate } from '../src/utils/backtest/compare.ts'
import {
  computeRangeBarGeometry,
  countSweepCombinations,
  describeOverfitShare,
  evaluateHoldUpChecklist,
  findBestSweepCell,
  parseSweepValuesInput,
  suggestSweepValues,
  summarizeStressGroup,
} from '../src/utils/backtest/holdUp.ts'
import {
  buildDailyValuesCsv,
  formatAssumptionsSummary,
  getComparisonLabel,
  HOLDING_LABEL,
} from '../src/utils/backtest/results.ts'
import {
  deleteSavedStrategy,
  duplicateSavedStrategy,
  exportStrategiesJson,
  importStrategiesJson,
  isStrategyDirty,
  MAX_IMPORT_BYTES,
  parseSavedStrategies,
  renameSavedStrategy,
  toSavedStrategy,
  upsertSavedStrategy,
} from '../src/utils/backtest/savedStrategies.ts'
import {
  buildStrategyShareUrl,
  decodeSharedStrategy,
  encodeSharedStrategy,
} from '../src/utils/backtest/shareLink.ts'
import { getTemplateById, resolveTemplateForTickers } from '../src/utils/backtest/templates.ts'
import { buildStaticPaletteItems } from '../src/utils/palette.ts'

function makeSampleResult(): BacktestSuccessResponse {
  return {
    reason: null,
    start: '2021-01-04',
    end: '2023-12-29',
    requested_start: '2021-01-04',
    late_start: false,
    bust: false,
    tickers: ['SPY', 'GLD'],
    excluded: [],
    params: [
      { name: 'Trend days', default: 50, min: 10, max: 200, step: 10, whole: true, value: 50 },
    ],
    warnings: [],
    dates: ['2021-01-04', '2021-01-05', '2021-01-06'],
    equity: [10000, 10200, 10100],
    account: null,
    gross: [1, 1, 0.5],
    weights: { SPY: [0.5, 0.5, 0.5], GLD: [0.5, 0.5, 0] },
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
      closed: 40,
      open: 1,
      win_rate: 0.55,
      profit_factor: 1.4,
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
        values: [10000, 10100, 10050],
        metrics: {
          start: '2021-01-04',
          end: '2023-12-29',
          total_return: 0.22,
          ann_return: 0.068,
          ann_vol: 0.14,
          sharpe: 0.48,
          sortino: 0.65,
          calmar: 0.45,
          max_drawdown: -0.15,
          longest_fall_days: 140,
          best_day: 0.03,
          worst_day: -0.03,
        },
        beta: 0.7,
        correlation: 0.8,
      },
    ],
    split: {
      date: '2023-01-03',
      strategy: {
        before: {
          start: '2021-01-04',
          end: '2023-01-03',
          total_return: 0.18,
          ann_return: 0.086,
          ann_vol: 0.11,
          sharpe: 0.78,
          sortino: 1,
          calmar: 0.8,
          max_drawdown: -0.09,
          longest_fall_days: 80,
          best_day: 0.02,
          worst_day: -0.02,
        },
        after: {
          start: '2023-01-03',
          end: '2023-12-29',
          total_return: 0.085,
          ann_return: 0.085,
          ann_vol: 0.1,
          sharpe: 0.85,
          sortino: 1.1,
          calmar: 1.2,
          max_drawdown: -0.07,
          longest_fall_days: 40,
          best_day: 0.018,
          worst_day: -0.015,
        },
      },
      hold: {
        before: {
          start: '2021-01-04',
          end: '2023-01-03',
          total_return: 0.15,
          ann_return: 0.072,
          ann_vol: 0.14,
          sharpe: 0.5,
          sortino: 0.6,
          calmar: 0.5,
          max_drawdown: -0.15,
          longest_fall_days: 120,
          best_day: 0.03,
          worst_day: -0.03,
        },
        after: {
          start: '2023-01-03',
          end: '2023-12-29',
          total_return: 0.06,
          ann_return: 0.06,
          ann_vol: 0.12,
          sharpe: 0.5,
          sortino: 0.6,
          calmar: 0.7,
          max_drawdown: -0.08,
          longest_fall_days: 60,
          best_day: 0.02,
          worst_day: -0.02,
        },
      },
    },
    calendar: null,
    resampled: {
      paths: 1000,
      total_return: { '5': 0.05, '25': 0.15, '50': 0.25, '75': 0.35, '95': 0.45 },
      max_drawdown: { '5': -0.18, '25': -0.13, '50': -0.1, '75': -0.07, '95': -0.05 },
      loss_share: 0.12,
    },
    falls: [],
    rolling_year: {
      dates: ['2022-01-04', '2023-01-04'],
      strategy: [0.12, 0.09],
      hold: [0.08, 0.06],
      summary: {
        strategy: { worst: 0.02, median: 0.1, best: 0.18, loss_share: 0 },
        hold: { worst: -0.05, median: 0.07, best: 0.15, loss_share: 0.1 },
      },
      ahead_share: 0.68,
    },
    timing: {
      tries: 500,
      better_share: 0.08,
      actual: 0.086,
      median: 0.04,
      low: -0.01,
      high: 0.08,
    },
    risk_free: null,
    plots: [],
  }
}

describe('holdUp pure logic', () => {
  it('evaluates checklist statuses with documented thresholds', () => {
    const result = makeSampleResult()
    const stress: StressResponse = {
      reason: null,
      base: { total_return: 0.28, ann_return: 0.086, ann_vol: 0.11, sharpe: 0.78, max_drawdown: -0.095, trades: 40 },
      groups: [
        {
          id: 'costs',
          rows: [
            { label: 'No costs', total_return: 0.3, ann_return: 0.092, ann_vol: 0.11, sharpe: 0.83, max_drawdown: -0.09, trades: 40 },
            { label: '2× the costs', total_return: 0.25, ann_return: 0.078, ann_vol: 0.11, sharpe: 0.71, max_drawdown: -0.1, trades: 40 },
            { label: '5× the costs', total_return: 0.18, ann_return: 0.056, ann_vol: 0.11, sharpe: 0.51, max_drawdown: -0.12, trades: 40 },
          ],
        },
        {
          id: 'delay',
          rows: [
            { label: '1 day later', total_return: 0.24, ann_return: 0.075, ann_vol: 0.11, sharpe: 0.68, max_drawdown: -0.1, trades: 40 },
          ],
        },
      ],
    }
    const sweep: SweepResponse = {
      reason: null,
      start: '2021-01-04',
      end: '2023-12-29',
      grid: { 'Trend days': [20, 50, 100] },
      cells: [
        { params: { 'Trend days': 20 }, error: null, total_return: 0.2, ann_return: 0.06, ann_vol: 0.11, sharpe: 0.55, max_drawdown: -0.11, trades: 55 },
        { params: { 'Trend days': 50 }, error: null, total_return: 0.28, ann_return: 0.086, ann_vol: 0.11, sharpe: 0.78, max_drawdown: -0.095, trades: 40 },
        { params: { 'Trend days': 100 }, error: null, total_return: 0.22, ann_return: 0.07, ann_vol: 0.1, sharpe: 0.7, max_drawdown: -0.09, trades: 25 },
      ],
      hold: { total_return: 0.22, ann_return: 0.068, ann_vol: 0.14, sharpe: 0.48, max_drawdown: -0.15, trades: 0 },
      overfit_share: 0.22,
      luck_sharpe: 0.35,
      walk_forward: null,
    }

    const checks = evaluateHoldUpChecklist({ result, stress, sweep })
    const byId = Object.fromEntries(checks.map((c) => [c.id, c.status]))
    expect(byId.split).toBe('held_up')
    expect(byId.stress).toBe('held_up')
    expect(byId.sweep).toBe('held_up')
    expect(byId.walk_forward).toBe('not_run')
    expect(byId.resampled).toBe('held_up')
    expect(byId.timing).toBe('held_up')
    expect(byId.rolling_year).toBe('held_up')
    expect(checks.every((c) => c.rule.length > 10)).toBe(true)

    // Verify new thresholds: negative stress row in schedule/assets -> did_not; < half base -> mixed
    const stressMixed = evaluateHoldUpChecklist({
      result,
      stress: {
        ...stress,
        groups: [
          ...stress.groups,
          {
            id: 'schedule',
            rows: [
              { label: '5 trading days into the period', total_return: 0.09, ann_return: 0.03, ann_vol: 0.1, sharpe: 0.3, max_drawdown: -0.1, trades: 40 },
            ],
          },
        ],
      },
      sweep: null,
    })
    expect(stressMixed.find((c) => c.id === 'stress')?.status).toBe('mixed')

    const stressFail = evaluateHoldUpChecklist({
      result,
      stress: {
        ...stress,
        groups: [
          {
            id: 'assets',
            rows: [
              { label: 'Without GLD', total_return: -0.05, ann_return: -0.02, ann_vol: 0.1, sharpe: -0.2, max_drawdown: -0.2, trades: 20 },
            ],
          },
        ],
      },
      sweep: null,
    })
    expect(stressFail.find((c) => c.id === 'stress')?.status).toBe('did_not')
  })

  it('produces neutral stress summaries per group including schedule', () => {
    const base = { total_return: 0.2, ann_return: 0.064, ann_vol: 0.1, sharpe: 0.6, max_drawdown: -0.1, trades: 30 }
    const costMsg = summarizeStressGroup(
      {
        id: 'costs',
        rows: [
          { label: '5× the costs', total_return: 0.1, ann_return: 0.036, ann_vol: 0.1, sharpe: 0.36, max_drawdown: -0.12, trades: 30 },
        ],
      },
      base
    )
    expect(costMsg).toContain('5× the costs')
    expect(costMsg).toContain('6.4%')
    expect(costMsg).toContain('3.6%')

    const schedMsg = summarizeStressGroup(
      {
        id: 'schedule',
        rows: [
          { label: '5 trading days into the period', total_return: 0.18, ann_return: 0.055, ann_vol: 0.1, sharpe: 0.55, max_drawdown: -0.1, trades: 30 },
          { label: '10 trading days into the period', total_return: 0.21, ann_return: 0.068, ann_vol: 0.1, sharpe: 0.68, max_drawdown: -0.1, trades: 30 },
        ],
      },
      base
    )
    expect(schedMsg).toContain('rebalances')
    expect(schedMsg).toContain('+5.5%')
    expect(schedMsg).toContain('+6.8%')

    const assetMsg = summarizeStressGroup(
      {
        id: 'assets',
        rows: [
          { label: 'Without SPY', total_return: 0.18, ann_return: 0.055, ann_vol: 0.1, sharpe: 0.55, max_drawdown: -0.1, trades: 20 },
          { label: 'Without GLD', total_return: 0.08, ann_return: 0.025, ann_vol: 0.12, sharpe: 0.2, max_drawdown: -0.15, trades: 20 },
        ],
      },
      base
    )
    expect(assetMsg).toContain('Without GLD')
  })

  it('suggests round sweep values around current value and 1..N for asset counts', () => {
    const param126: CheckParam = {
      name: 'Lookback days',
      default: 126,
      min: 21,
      max: 252,
      step: 21,
      whole: true,
      value: 126,
    }
    const vals126 = suggestSweepValues(param126, 10)
    expect(vals126).toContain(126)
    expect(vals126[0]).toBeGreaterThanOrEqual(42)
    expect(vals126[vals126.length - 1]).toBeLessThanOrEqual(252)

    const assetParam: CheckParam = {
      name: 'Top assets',
      default: 2,
      min: 1,
      max: 10,
      step: 1,
      whole: true,
      value: 2,
    }
    expect(suggestSweepValues(assetParam, 10, 4)).toEqual([1, 2, 3, 4])

    expect(parseSweepValuesInput('20, 50, 100, 50, abc', true)).toEqual([20, 50, 100])
    expect(countSweepCombinations([[1, 2, 3], [4, 5]])).toBe(6)
    expect(describeOverfitShare(0.52)).toContain('50%')

    const best = findBestSweepCell(
      [
        { params: { a: 1 }, error: null, total_return: 0.1, ann_return: 0.05, ann_vol: 0.1, sharpe: 0.5, max_drawdown: -0.1, trades: 10 },
        { params: { a: 2 }, error: null, total_return: 0.2, ann_return: 0.09, ann_vol: 0.1, sharpe: 0.9, max_drawdown: -0.08, trades: 12 },
      ],
      'sharpe'
    )
    expect(best?.params.a).toBe(2)

    const geom = computeRangeBarGeometry({ p5: -0.1, p25: 0, p50: 0.1, p75: 0.2, p95: 0.3, actual: 0.15 })
    expect(geom).not.toBeNull()
    expect(geom!.p5Pct).toBeLessThan(geom!.p50Pct)
    expect(geom!.p50Pct).toBeLessThan(geom!.p95Pct)
  })
})

describe('savedStrategies & shareLink', () => {
  it('supports save, rename, duplicate, delete, export/import with conflict renaming', () => {
    const draft = {
      id: 'draft-1',
      name: 'My Trend',
      kind: 'script' as const,
      script: 'enter(close > sma(close, 50))',
      blocks: null,
      params: { 'Trend days': 50 },
    }
    const entry = toSavedStrategy(draft, DEFAULT_BACKTEST_SETTINGS, 'SPY')
    const up = upsertSavedStrategy([], entry, 'new')
    expect('list' in up).toBe(true)
    if (!('list' in up)) return

    expect(isStrategyDirty({ strategy: { ...draft, id: up.saved.id }, settings: DEFAULT_BACKTEST_SETTINGS, benchmark: 'SPY' }, up.saved)).toBe(false)
    expect(isStrategyDirty({ strategy: { ...draft, id: up.saved.id, script: 'enter(close > 0)' }, settings: DEFAULT_BACKTEST_SETTINGS, benchmark: 'SPY' }, up.saved)).toBe(true)

    const renamed = renameSavedStrategy(up.list, up.saved.id, 'Renamed Trend')
    expect(renamed[0].name).toBe('Renamed Trend')

    const dup = duplicateSavedStrategy(renamed, up.saved.id)
    expect('list' in dup).toBe(true)
    if (!('list' in dup)) return
    expect(dup.list).toHaveLength(2)

    const exported = exportStrategiesJson(dup.list)
    const imp = importStrategiesJson(exported, dup.list)
    expect(imp.ok).toBe(true)
    expect(imp.imported).toHaveLength(2)
    expect(imp.imported.some((s) => s.name.includes('(2)'))).toBe(true)

    const tooBig = 'x'.repeat(MAX_IMPORT_BYTES + 10)
    expect(importStrategiesJson(tooBig, []).ok).toBe(false)

    const afterDel = deleteSavedStrategy(dup.list, dup.created.id)
    expect(afterDel).toHaveLength(1)
    expect(parseSavedStrategies(JSON.stringify(afterDel))).toHaveLength(1)
  })

  it('encodes and decodes share links and enforces the 6 kB URL cap', async () => {
    const payload = {
      strategy: {
        id: 's1',
        name: 'Shared Momentum',
        kind: 'script' as const,
        script: 'enter(close > sma(close, 100))\nallocate("slots")',
        blocks: null,
        params: {},
      },
      settings: { ...DEFAULT_BACKTEST_SETTINGS, deposit: 500 },
      benchmark: 'SPY',
    }
    const token = await encodeSharedStrategy(payload)
    const decoded = await decodeSharedStrategy(token)
    expect(decoded).not.toBeNull()
    expect(decoded?.strategy.name).toBe('Shared Momentum')
    expect(decoded?.settings.deposit).toBe(500)

    const urlRes = await buildStrategyShareUrl('http://localhost:5173/?tickers=SPY', payload)
    expect(urlRes.ok).toBe(true)

    // High-entropy script that won't compress below 6 kB
    let seed = 1337
    const randChar = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return String.fromCharCode(33 + (seed % 90))
    }
    const hugeScript = '# ' + Array.from({ length: 12000 }, randChar).join('')
    const hugeRes = await buildStrategyShareUrl('http://localhost:5173/', {
      ...payload,
      strategy: { ...payload.strategy, script: hugeScript },
    })
    expect(hugeRes.ok).toBe(false)
  })
})

describe('compare, daily CSV, deposits, Holding label, language news & palette', () => {
  it('rebases runs to 100 at their first common date and never drops newest run', () => {
    const cmp = rebaseRunsToCommonDate([
      { id: 'r1', name: 'A', dates: ['2023-01-01', '2023-01-02', '2023-01-03'], equity: [100, 110, 121] },
      { id: 'r2', name: 'B', dates: ['2023-01-02', '2023-01-03'], equity: [200, 240] },
    ])
    expect(cmp.commonStart).toBe('2023-01-02')
    expect(cmp.dates).toEqual(['2023-01-02', '2023-01-03'])
    expect(cmp.series[0].values).toEqual([100, 110])
    expect(cmp.series[1].values).toEqual([100, 120])

    const sampleRes = makeSampleResult()
    const makeItem = (i: number, pinned: boolean): BacktestRunHistoryItem => ({
      id: `run-${i}`,
      name: `Run ${i}`,
      baseName: 'Dual momentum',
      diffFromPrevious: null,
      ranAt: new Date(i * 1000).toISOString(),
      params: { 'Trend days': 200 },
      settings: DEFAULT_BACKTEST_SETTINGS,
      benchmark: 'SPY',
      baseCurrency: null,
      tickers: ['SPY'],
      start: '2021-01-04',
      end: '2023-12-29',
      metrics: sampleRes.metrics,
      tradeSummary: sampleRes.trade_summary,
      dates: sampleRes.dates,
      equity: sampleRes.equity,
      strategy: null,
      pinned,
    })
    const allPinned = Array.from({ length: MAX_RUN_HISTORY }, (_, i) => makeItem(i, true))
    const newest = makeItem(99, false)
    const afterAppend = appendRunHistory(allPinned, newest)
    expect(afterAppend).toHaveLength(MAX_RUN_HISTORY)
    expect(afterAppend[0].id).toBe('run-99')

    expect(numberRunName('Dual momentum', [makeItem(1, false)]).name).toBe('Dual momentum #2')
    expect(
      describeRunDiff(
        makeItem(1, false),
        { 'Trend days': 150 },
        DEFAULT_BACKTEST_SETTINGS,
        ['SPY'],
        '2021-01-04',
        '2023-12-29',
        'Dual momentum'
      )
    ).toBe('Trend days 200 → 150')
  })

  it('exports daily values CSV with Holding column and formats deposit in assumptions', () => {
    const result = makeSampleResult()
    const csv = buildDailyValuesCsv(result)
    expect(csv).toContain('Date,Value,Holding,Drawdown,Gross Exposure,Weight SPY,Weight GLD')
    expect(getComparisonLabel({ id: 'hold', label: 'Hold all, equal weights' })).toBe(HOLDING_LABEL)
    expect(
      formatAssumptionsSummary({ ...DEFAULT_BACKTEST_SETTINGS, deposit: 500 }, 'SPY')
    ).toContain('+$500.00/mo')
  })

  it('compiles volume, volume_sma, and own_weights blocks and resolves dynamic templates', () => {
    const volBlocks = createDefaultBlockStrategy()
    volBlocks.enter.items = [
      {
        id: 'c1',
        type: 'condition',
        left: { kind: 'volume' },
        op: '>',
        right: { kind: 'volume_sma', n: 20 },
      },
    ]
    const compiledVol = compileBlocksWithMap(volBlocks)
    expect(compiledVol.script).toContain('sma(volume,')
    expect(compiledVol.script).toContain('volume >')
    expect(describeBlocks(volBlocks)).toContain('20-bar average volume')

    const ownBlocks = createDefaultBlockStrategy()
    ownBlocks.style = 'mix'
    ownBlocks.mix = { method: 'own_weights', n: 60, volatility: 0.12, weights: { SPY: 60, TLT: 40 } }
    expect(validateBlocks(ownBlocks)).toHaveLength(0)
    const compiledOwn = compileBlocksWithMap(ownBlocks)
    expect(compiledOwn.script).toContain('is_asset("SPY")')
    expect(compiledOwn.script).toContain('is_asset("TLT")')
    expect(compiledOwn.script).toContain('param("SPY weight (%)"')
    expect(sanitizeBlocks(ownBlocks)?.mix.weights).toEqual({ SPY: 60, TLT: 40 })

    const pairTpl = resolveTemplateForTickers(getTemplateById('pair-trade')!, ['KO', 'PEP'])
    expect(pairTpl.script).toContain('series("KO")')
    expect(pairTpl.script).toContain('is_asset("PEP")')

    const ownTpl = resolveTemplateForTickers(getTemplateById('own-weights')!, ['VTI', 'BND'])
    expect(ownTpl.script).toContain('is_asset("VTI")')
    expect(ownTpl.script).toContain('is_asset("BND")')
    expect(ownTpl.blocks?.mix.weights).toEqual({ VTI: 60, BND: 40 })

    const paletteItems = buildStaticPaletteItems({
      activeView: 'backtest',
      resolvedTheme: 'dark',
      selectedTickers: ['SPY', 'GLD'],
      focusPair: null,
      savedStrategies: [
        toSavedStrategy(
          { id: 'st1', name: 'Saved Alpha', kind: 'script', script: 'enter(close > 0)', blocks: null, params: {} },
          DEFAULT_BACKTEST_SETTINGS,
          'SPY'
        ),
      ],
    })
    expect(paletteItems.some((i) => i.id === 'action:run-backtest')).toBe(true)
    expect(paletteItems.some((i) => i.id === 'bt-template:pair-trade')).toBe(true)
    expect(paletteItems.some((i) => i.id === 'bt-strategy:st1')).toBe(true)
  })
})
