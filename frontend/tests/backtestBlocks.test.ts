import { describe, expect, it } from 'vitest'
import fixtureData from './fixtures/block-scripts.json'
import {
  applyBlockParamValue,
  compileBlocks,
  compileBlocksWithMap,
  describeBlocks,
  isPercentBlockParam,
  sanitizeBlocks,
  validateBlocks,
  type BlockStrategy,
  type Condition,
  type Group,
  type Op,
  type OperandKind,
} from '../src/utils/backtest/blocks.ts'
import {
  ALL_OPERAND_KINDS,
  ALL_OPS,
  createDefaultBlockStrategy,
  OPERAND_META,
  RESERVED_LANG_NAMES,
} from '../src/utils/backtest/blocksMeta.ts'
import { useBacktestStore } from '../src/store/useBacktestStore.ts'
import { importStrategiesJson } from '../src/utils/backtest/savedStrategies.ts'
import { decodeSharedStrategy, encodeSharedStrategy } from '../src/utils/backtest/shareLink.ts'
import { BACKTEST_TEMPLATES, resolveTemplateForTickers } from '../src/utils/backtest/templates.ts'
import { DEFAULT_BACKTEST_SETTINGS } from '../src/api/backtestApi.ts'

const FIXTURE_URL = new URL('./fixtures/block-scripts.json', import.meta.url)

function base(patch: Partial<BlockStrategy>): BlockStrategy {
  return { ...createDefaultBlockStrategy(), ...patch }
}

function grp(
  id: string,
  items: (Condition | Group)[],
  join: 'all' | 'any' = 'all',
  negate?: boolean
): Group {
  return negate ? { id, type: 'group', join, negate, items } : { id, type: 'group', join, items }
}

function cond(
  id: string,
  left: Condition['left'],
  op: Op,
  right: Condition['right'],
  days?: number
): Condition {
  return days ? { id, type: 'condition', left, op, right, days } : { id, type: 'condition', left, op, right }
}

const FIXTURE_CASES: readonly { id: string; strategy: BlockStrategy }[] = [
  // 1. Simple SMA trend (slots)
  {
    id: '01-price-above-sma',
    strategy: base({
      style: 'rules',
      enter: grp('e', [cond('c1', { kind: 'price' }, '>', { kind: 'sma', n: 200 })]),
      exit: null,
      size: { method: 'slots', n: 60 },
      rebalance: 'signal',
    }),
  },
  // 2. EMA crossover with exit & held sizing
  {
    id: '02-ema-cross-held',
    strategy: base({
      style: 'rules',
      enter: grp('e', [cond('c1', { kind: 'ema', n: 20 }, 'crosses_above', { kind: 'ema', n: 50 })]),
      exit: grp('x', [cond('x1', { kind: 'ema', n: 20 }, 'crosses_below', { kind: 'ema', n: 50 })]),
      size: { method: 'held', n: 60 },
      rebalance: 'signal',
    }),
  },
  // 3. Breakout channel (highest/lowest -> lag(..., 1))
  {
    id: '03-breakout-highest-lowest',
    strategy: base({
      style: 'rules',
      enter: grp('e', [cond('c1', { kind: 'price' }, '>', { kind: 'highest', n: 55 })]),
      exit: grp('x', [cond('x1', { kind: 'price' }, '<', { kind: 'lowest', n: 20 })]),
      rebalance: 'signal',
    }),
  },
  // 4. Lag comparison + consecutive bars (every)
  {
    id: '04-lag-every-days',
    strategy: base({
      style: 'rules',
      enter: grp('e', [cond('c1', { kind: 'price' }, '>', { kind: 'lag', n: 5 }, 3)]),
      rebalance: 'signal',
    }),
  },
  // 5. RSI pullback + inverse_volatility sizing
  {
    id: '05-rsi-inv-vol-sizing',
    strategy: base({
      style: 'rules',
      enter: grp('e', [
        cond('c1', { kind: 'price' }, '>', { kind: 'sma', n: 200 }),
        cond('c2', { kind: 'rsi', n: 14 }, '<=', { kind: 'number', value: 30 }),
      ]),
      exit: grp('x', [cond('x1', { kind: 'rsi', n: 14 }, '>=', { kind: 'number', value: 70 })]),
      size: { method: 'inverse_volatility', n: 40 },
      rebalance: 'weekly',
    }),
  },
  // 6. ROC + volatility filter
  {
    id: '06-roc-and-volatility',
    strategy: base({
      style: 'rules',
      enter: grp('e', [
        cond('c1', { kind: 'roc', n: 126 }, '>', { kind: 'number', value: 0.05 }),
        cond('c2', { kind: 'volatility', n: 60 }, '<', { kind: 'number', value: 0.25 }),
      ]),
      rebalance: 'monthly',
    }),
  },
  // 7. Z-score mean reversion + stop loss + take profit
  {
    id: '07-zscore-stops',
    strategy: base({
      style: 'rules',
      enter: grp('e', [cond('c1', { kind: 'zscore', n: 20 }, '<', { kind: 'number', value: -2 })]),
      exit: grp('x', [cond('x1', { kind: 'zscore', n: 20 }, '>', { kind: 'number', value: 0 })]),
      rebalance: 'signal',
      stops: { loss: 0.1, trail: 0, gain: 0.2, days: 0 },
    }),
  },
  // 8. Drawdown dip + trailing stop + max hold
  {
    id: '08-drawdown-trail-maxhold',
    strategy: base({
      style: 'rules',
      enter: grp('e', [cond('c1', { kind: 'drawdown', n: 63 }, '<=', { kind: 'number', value: -0.08 })]),
      exit: grp('x', [cond('x1', { kind: 'drawdown', n: 63 }, '>=', { kind: 'number', value: -0.02 })]),
      rebalance: 'signal',
      stops: { loss: 0, trail: 0.12, gain: 0, days: 30 },
    }),
  },
  // 9. Percentile + slope
  {
    id: '09-percentile-slope',
    strategy: base({
      style: 'rules',
      enter: grp('e', [
        cond('c1', { kind: 'percentile', n: 252 }, '>=', { kind: 'number', value: 0.7 }),
        cond('c2', { kind: 'slope', n: 90 }, '>', { kind: 'number', value: 0.05 }),
      ]),
      rebalance: 'signal',
    }),
  },
  // 10. MACD crossing MACD signal
  {
    id: '10-macd-cross-signal',
    strategy: base({
      style: 'rules',
      enter: grp('e', [cond('c1', { kind: 'macd' }, 'crosses_above', { kind: 'macd_signal', n: 9 })]),
      exit: grp('x', [cond('x1', { kind: 'macd' }, 'crosses_below', { kind: 'macd_signal', n: 9 })]),
      rebalance: 'signal',
    }),
  },
  // 11. Bollinger upper & lower bands
  {
    id: '11-bollinger-upper-lower',
    strategy: base({
      style: 'rules',
      enter: grp('e', [cond('c1', { kind: 'price' }, '<', { kind: 'bollinger_lower', n: 20, value: 2 })]),
      exit: grp('x', [cond('x1', { kind: 'price' }, '>', { kind: 'bollinger_upper', n: 20, value: 2 })]),
      rebalance: 'signal',
    }),
  },
  // 12. Return rank across assets (rank_roc)
  {
    id: '12-rank-roc-rules',
    strategy: base({
      style: 'rules',
      enter: grp('e', [cond('c1', { kind: 'rank_roc', n: 126 }, '<=', { kind: 'number', value: 2 })]),
      rebalance: 'monthly',
    }),
  },
  // 13. Calendar month & weekday
  {
    id: '13-calendar-month-weekday',
    strategy: base({
      style: 'rules',
      enter: grp('e', [
        grp(
          'g-months',
          [
            cond('c1', { kind: 'month' }, '>=', { kind: 'number', value: 11 }),
            cond('c2', { kind: 'month' }, '<=', { kind: 'number', value: 4 }),
          ],
          'any'
        ),
        cond('c3', { kind: 'weekday' }, '<=', { kind: 'number', value: 3 }),
      ]),
      rebalance: 'signal',
    }),
  },
  // 14. External ticker (SPY & FRED:T10Y2Y)
  {
    id: '14-external-tickers',
    strategy: base({
      style: 'rules',
      enter: grp('e', [
        cond('c1', { kind: 'price', ticker: 'SPY' }, '>', { kind: 'sma', n: 200, ticker: 'SPY' }),
        cond('c2', { kind: 'price', ticker: 'FRED:T10Y2Y' }, '>', { kind: 'number', value: 0 }),
      ]),
      rebalance: 'signal',
    }),
  },
  // 15. 3-level nested groups with negate
  {
    id: '15-three-level-nesting-negate',
    strategy: base({
      style: 'rules',
      enter: grp(
        'g1',
        [
          cond('c1', { kind: 'price' }, '>', { kind: 'sma', n: 200 }),
          grp(
            'g2',
            [
              cond('c2', { kind: 'rsi', n: 14 }, '<', { kind: 'number', value: 45 }),
              grp(
                'g3',
                [
                  cond('c3', { kind: 'volatility', n: 20 }, '>', { kind: 'number', value: 0.4 }),
                ],
                'all',
                true
              ),
            ],
            'any'
          ),
        ],
        'all'
      ),
      rebalance: 'signal',
    }),
  },
  // 16. Max positions without ranking
  {
    id: '16-max-positions-plain',
    strategy: base({
      style: 'rules',
      enter: grp('e', [cond('c1', { kind: 'price' }, '>', { kind: 'sma', n: 100 })]),
      limit: { count: 3, by: null },
      rebalance: 'signal',
    }),
  },
  // 17. Max positions ranked by ROC
  {
    id: '17-max-positions-ranked',
    strategy: base({
      style: 'rules',
      enter: grp('e', [cond('c1', { kind: 'price' }, '>', { kind: 'sma', n: 100 })]),
      limit: { count: 2, by: { kind: 'roc', n: 63 } },
      rebalance: 'signal',
    }),
  },
  // 18. Long & short rules with short exit
  {
    id: '18-long-and-short-rules',
    strategy: base({
      style: 'rules',
      enter: grp('e', [cond('c1', { kind: 'price' }, '>', { kind: 'sma', n: 200 })]),
      exit: grp('x', [cond('x1', { kind: 'price' }, '<', { kind: 'sma', n: 100 })]),
      short: {
        enter: grp('se', [cond('sc1', { kind: 'price' }, '<', { kind: 'sma', n: 200 })]),
        exit: grp('sx', [cond('sx1', { kind: 'price' }, '>', { kind: 'sma', n: 100 })]),
      },
      rebalance: 'signal',
    }),
  },
  // 19. Rules with all 4 stops + quarterly drift rebalance
  {
    id: '19-all-stops-and-drift',
    strategy: base({
      style: 'rules',
      enter: grp('e', [cond('c1', { kind: 'price' }, '>', { kind: 'sma', n: 50 })]),
      rebalance: 'quarterly',
      rebalanceDrift: 0.05,
      stops: { loss: 0.08, trail: 0.1, gain: 0.25, days: 60 },
    }),
  },
  // 20. Rotation: highest ROC, monthly
  {
    id: '20-rotation-highest-monthly',
    strategy: base({
      style: 'rotation',
      rotation: { score: { kind: 'roc', n: 126 }, keep: 2, order: 'highest', onlyIf: null },
      rebalance: 'monthly',
    }),
  },
  // 21. Rotation: lowest volatility, signal rebalance
  {
    id: '21-rotation-lowest-signal',
    strategy: base({
      style: 'rotation',
      rotation: { score: { kind: 'volatility', n: 60 }, keep: 3, order: 'lowest', onlyIf: null },
      rebalance: 'signal',
    }),
  },
  // 22. Rotation: dual momentum with onlyIf filter + drift
  {
    id: '22-rotation-dual-filter-drift',
    strategy: base({
      style: 'rotation',
      rotation: {
        score: { kind: 'roc', n: 126 },
        keep: 2,
        order: 'highest',
        onlyIf: grp('rf', [cond('rc1', { kind: 'roc', n: 126 }, '>', { kind: 'number', value: 0 })]),
      },
      rebalance: 'monthly',
      rebalanceDrift: 0.05,
    }),
  },
  // 23. Rotation: daily rebalance + stop loss
  {
    id: '23-rotation-daily-stop',
    strategy: base({
      style: 'rotation',
      rotation: { score: { kind: 'slope', n: 60 }, keep: 1, order: 'highest', onlyIf: null },
      rebalance: 'daily',
      stops: { loss: 0.12, trail: 0, gain: 0, days: 0 },
    }),
  },
  // 24. Mix: equal weights, monthly
  {
    id: '24-mix-equal-monthly',
    strategy: base({
      style: 'mix',
      mix: { method: 'equal', n: 60, volatility: 0.12 },
      rebalance: 'monthly',
    }),
  },
  // 25. Mix: equal weights, yearly + drift
  {
    id: '25-mix-equal-yearly-drift',
    strategy: base({
      style: 'mix',
      mix: { method: 'equal', n: 60, volatility: 0.12 },
      rebalance: 'yearly',
      rebalanceDrift: 0.04,
    }),
  },
  // 26. Mix: inverse volatility, monthly
  {
    id: '26-mix-inverse-vol',
    strategy: base({
      style: 'mix',
      mix: { method: 'inverse_volatility', n: 60, volatility: 0.12 },
      rebalance: 'monthly',
    }),
  },
  // 27. Mix: fixed volatility target, weekly + trailing stop
  {
    id: '27-mix-fixed-vol',
    strategy: base({
      style: 'mix',
      mix: { method: 'fixed_volatility', n: 40, volatility: 0.12 },
      rebalance: 'weekly',
      stops: { loss: 0, trail: 0.15, gain: 0, days: 0 },
    }),
  },
  // 28. Rules: volume above volume average
  {
    id: '28-volume-above-avg',
    strategy: base({
      style: 'rules',
      enter: grp('e28', [
        cond('c28', { kind: 'volume' }, '>', { kind: 'volume_sma', n: 20 }),
      ]),
    }),
  },
  // 29. Mix: own weights via is_asset()
  {
    id: '29-mix-own-weights',
    strategy: base({
      style: 'mix',
      mix: { method: 'own_weights', n: 60, volatility: 0.12, weights: { SPY: 60, TLT: 40 } },
      rebalance: 'monthly',
    }),
  },
  // 30. Rules: volatility-based stops (loss, trail, take profit)
  {
    id: '30-volatility-stops',
    strategy: base({
      style: 'rules',
      enter: grp('e30', [cond('c30', { kind: 'price' }, '>', { kind: 'sma', n: 200 })]),
      rebalance: 'signal',
      stops: {
        loss: 3,
        lossUnit: 'vol',
        lossWindow: 20,
        trail: 2.5,
        trailUnit: 'vol',
        trailWindow: 30,
        gain: 4,
        gainUnit: 'vol',
        gainWindow: 20,
        days: 0,
      },
    }),
  },
  // 31. Pair: SPY vs QQQ log price spread
  {
    id: '31-pair-spread',
    strategy: base({
      style: 'pair',
      pair: {
        assetA: 'SPY',
        assetB: 'QQQ',
        window: 120,
        entryZ: 1.5,
        exitZ: 0.2,
        legPct: 50,
      },
      rebalance: 'daily',
    }),
  },
  // 32. Pair: with volatility stop loss
  {
    id: '32-pair-with-vol-stop',
    strategy: base({
      style: 'pair',
      pair: {
        assetA: 'SPY',
        assetB: 'GLD',
        window: 90,
        entryZ: 2,
        exitZ: 0.5,
        legPct: 40,
      },
      rebalance: 'daily',
      stops: {
        loss: 3,
        lossUnit: 'vol',
        lossWindow: 20,
        trail: 0,
        gain: 0,
        days: 0,
      },
    }),
  },
]

describe('blocks compiler fixture & coverage', () => {
  it('covers every operand, op, style, size, mix, rebalance, stop, and nesting in >= 25 cases', () => {
    expect(FIXTURE_CASES.length).toBeGreaterThanOrEqual(25)

    const seenOperands = new Set<OperandKind>()
    const seenOps = new Set<Op>()
    const seenStyles = new Set<BlockStrategy['style']>()
    const seenSizes = new Set<BlockStrategy['size']['method']>()
    const seenMixes = new Set<BlockStrategy['mix']['method']>()
    const seenRebalances = new Set<BlockStrategy['rebalance']>()
    let hasLoss = false
    let hasTrail = false
    let hasGain = false
    let hasDays = false

    const walkGroup = (g: Group) => {
      for (const item of g.items) {
        if (item.type === 'group') {
          walkGroup(item)
        } else {
          seenOperands.add(item.left.kind)
          seenOperands.add(item.right.kind)
          seenOps.add(item.op)
        }
      }
    }

    for (const { strategy } of FIXTURE_CASES) {
      expect(validateBlocks(strategy)).toEqual([])
      seenStyles.add(strategy.style)
      seenRebalances.add(strategy.rebalance)
      if (strategy.style === 'rules') {
        seenSizes.add(strategy.size.method)
        walkGroup(strategy.enter)
        if (strategy.exit) walkGroup(strategy.exit)
        if (strategy.short) {
          walkGroup(strategy.short.enter)
          if (strategy.short.exit) walkGroup(strategy.short.exit)
        }
        if (strategy.limit?.by) seenOperands.add(strategy.limit.by.kind)
      } else if (strategy.style === 'rotation') {
        seenOperands.add(strategy.rotation.score.kind)
        if (strategy.rotation.onlyIf) walkGroup(strategy.rotation.onlyIf)
      } else if (strategy.style === 'mix') {
        seenMixes.add(strategy.mix.method)
      }
      if (strategy.stops.loss > 0) hasLoss = true
      if (strategy.stops.trail > 0) hasTrail = true
      if (strategy.stops.gain > 0) hasGain = true
      if (strategy.stops.days > 0) hasDays = true
    }

    for (const k of ALL_OPERAND_KINDS) expect(seenOperands.has(k), `missing operand ${k}`).toBe(true)
    for (const o of ALL_OPS) expect(seenOps.has(o), `missing op ${o}`).toBe(true)
    expect([...seenStyles].sort()).toEqual(['mix', 'pair', 'rotation', 'rules'])
    expect([...seenSizes].sort()).toEqual(['held', 'inverse_volatility', 'slots'])
    expect([...seenMixes].sort()).toEqual([
      'equal',
      'fixed_volatility',
      'inverse_volatility',
      'own_weights',
    ])
    expect([...seenRebalances].sort()).toEqual([
      'daily',
      'monthly',
      'quarterly',
      'signal',
      'weekly',
      'yearly',
    ])
    expect(hasLoss && hasTrail && hasGain && hasDays).toBe(true)
  })

  it('matches frontend/tests/fixtures/block-scripts.json exactly', async () => {
    const compiled = FIXTURE_CASES.map(({ id, strategy }) => ({
      id,
      script: compileBlocks(strategy),
    }))

    const env = (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } })
      .process?.env
    if (env?.UPDATE_FIXTURE === '1') {
      const fsMod = 'node:fs'
      const urlMod = 'node:url'
      const pathMod = 'node:path'
      const fs = await import(/* @vite-ignore */ fsMod)
      const url = await import(/* @vite-ignore */ urlMod)
      const path = await import(/* @vite-ignore */ pathMod)
      const fixturePath = url.fileURLToPath(FIXTURE_URL)
      fs.mkdirSync(path.dirname(fixturePath), { recursive: true })
      fs.writeFileSync(fixturePath, `${JSON.stringify(compiled, null, 2)}\n`, 'utf-8')
      return
    }

    expect(compiled).toEqual(fixtureData)

    for (const { id, script } of compiled) {
      for (const line of script.split('\n')) {
        expect(line.length, `${id} line too long: ${line}`).toBeLessThanOrEqual(96)
        const assignMatch = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=/.exec(line)
        if (assignMatch) {
          expect(
            RESERVED_LANG_NAMES.has(assignMatch[1]),
            `${id} var clashes with built-in: ${assignMatch[1]}`
          ).toBe(false)
        }
      }
    }
  })
})

describe('compileBlocks semantics, stability, and param mapping', () => {
  it('compiles highest/lowest with lag(..., 1) and omits off stops', () => {
    const script = compileBlocks(FIXTURE_CASES[2].strategy)
    expect(script).toContain('lag(highest(close,')
    expect(script).toContain('lag(lowest(close,')
    expect(script).not.toContain('stop_loss(')
    expect(script).not.toContain('trailing_stop(')
    expect(script).not.toContain('take_profit(')
    expect(script).not.toContain('max_hold(')
  })

  it('emits rebalance("signal") for rotation and rebalance(when, drift) when drift > 0', () => {
    expect(compileBlocks(FIXTURE_CASES[20].strategy)).toContain('rebalance("signal")')
    const driftScript = compileBlocks(FIXTURE_CASES[21].strategy)
    expect(driftScript).toContain('param("Rebalance drift", 0.05')
    expect(driftScript).toContain('rebalance("monthly", rebalance_drift)')
  })

  it('keeps entry parameter names stable when exit or stops change', () => {
    const s1 = base({
      enter: grp('e', [cond('c1', { kind: 'price' }, '>', { kind: 'sma', n: 200 })]),
      exit: null,
      stops: { loss: 0, trail: 0, gain: 0, days: 0 },
    })
    const s2 = base({
      enter: grp('e', [cond('c1', { kind: 'price' }, '>', { kind: 'sma', n: 200 })]),
      exit: grp('x', [cond('x1', { kind: 'rsi', n: 14 }, '>', { kind: 'number', value: 70 })]),
      stops: { loss: 0.1, trail: 0, gain: 0, days: 0 },
    })
    const m1 = Object.keys(compileBlocksWithMap(s1).paramMap)
    const m2 = Object.keys(compileBlocksWithMap(s2).paramMap)
    expect(m1.length).toBe(1)
    expect(m2).toContain(m1[0])
  })

  it('writes slider changes back into blocks via compileBlocksWithMap + applyBlockParamValue', () => {
    const start = base({
      enter: grp('e', [cond('c1', { kind: 'price' }, '>', { kind: 'sma', n: 200 })]),
      stops: { loss: 0.1, trail: 0, gain: 0, days: 0 },
    })
    const { paramMap } = compileBlocksWithMap(start)
    const smaParam = Object.keys(paramMap).find((k) => k.includes('SMA'))!
    const updated = applyBlockParamValue(start, paramMap[smaParam], 150)
    const cond1 = updated.enter.items[0] as Condition
    expect(cond1.right.n).toBe(150)
    expect(compileBlocks(updated)).toContain('150')

    const stopUpdated = applyBlockParamValue(updated, paramMap['Stop loss'], 0.08)
    expect(stopUpdated.stops.loss).toBe(0.08)
  })

  it('has valid block versions for at least 7 templates', () => {
    const blockTemplates = BACKTEST_TEMPLATES.filter((t) => Boolean(t.blocks))
    expect(blockTemplates.length).toBeGreaterThanOrEqual(7)
    for (const tpl of blockTemplates) {
      expect(validateBlocks(tpl.blocks!)).toEqual([])
      const compiled = compileBlocks(tpl.blocks!)
      expect(compiled.length).toBeGreaterThan(20)
      if (tpl.id !== 'equal-rebalance') {
        expect(compiled).toContain('param(')
      }
    }
  })
})

describe('validateBlocks, sanitizeBlocks, and describeBlocks', () => {
  it('flags empty groups, invalid windows, bad tickers, and invalid ranking', () => {
    const bad = base({
      enter: grp('e-empty', []),
      stops: { loss: 1.5, trail: 0, gain: 0, days: -3 },
    })
    const issues = validateBlocks(bad)
    expect(issues.some((i) => i.id === 'e-empty')).toBe(true)
    expect(issues.some((i) => i.id === 'stops')).toBe(true)

    const badWin = base({
      enter: grp('e', [
        cond('c-bad', { kind: 'slope', n: 2 }, '>', { kind: 'number', value: Number.NaN }),
        cond('c-tick', { kind: 'price', ticker: 'bad/ticker!' }, '>', { kind: 'number', value: 1 }),
      ]),
    })
    const wIssues = validateBlocks(badWin)
    expect(wIssues.some((i) => i.id === 'c-bad' && i.message.includes('3'))).toBe(true)
    expect(wIssues.some((i) => i.id === 'c-bad' && i.message.includes('number'))).toBe(true)
    expect(wIssues.some((i) => i.id === 'c-tick' && i.message.includes('ticker'))).toBe(true)
  })

  it('sanitizes stored data and rejects invalid payloads', () => {
    expect(sanitizeBlocks(null)).toBeNull()
    expect(sanitizeBlocks({ version: 2 })).toBeNull()
    const clean = sanitizeBlocks({
      version: 1,
      style: 'rules',
      enter: {
        id: 'e',
        type: 'group',
        join: 'all',
        items: [
          {
            id: 'c1',
            type: 'condition',
            left: { kind: 'price', ticker: 'bad/ticker' },
            op: '>',
            right: { kind: 'sma', n: 9999 },
          },
        ],
      },
      stops: { loss: 5, trail: -1, gain: 0.2, days: 12.7 },
    })
    expect(clean).not.toBeNull()
    const c1 = clean!.enter.items[0] as Condition
    expect(c1.left.ticker).toBeUndefined()
    expect(c1.right.n).toBe(2000)
    expect(clean!.stops.loss).toBe(0.95)
    expect(clean!.stops.trail).toBe(0)
    expect(clean!.stops.days).toBe(13)
  })

  it('describes strategies in plain language without buy/sell wording', () => {
    for (const { strategy } of FIXTURE_CASES) {
      const desc = describeBlocks(strategy)
      expect(desc.length).toBeGreaterThan(15)
      expect(desc.toLowerCase()).not.toMatch(/\b(buy|sell)\b/)
    }
    expect(describeBlocks(FIXTURE_CASES[0].strategy)).toContain('200-bar average')
    expect(describeBlocks(FIXTURE_CASES[21].strategy)).toContain('5 pts')
    // Short exit, limit.by ranking operand, and rules rebalance/drift
    expect(describeBlocks(FIXTURE_CASES[17].strategy)).toContain('exit short when')
    expect(describeBlocks(FIXTURE_CASES[16].strategy)).toContain('highest 63-bar return')
    expect(describeBlocks(FIXTURE_CASES[18].strategy)).toContain('rebalanced quarterly')
  })

  it('enforces fix-round-1 compiler, validation, and bounds rules', () => {
    // Default new rule strategy uses rebalance: 'signal'
    expect(createDefaultBlockStrategy().rebalance).toBe('signal')

    // rank_roc cannot be used as rotation score or limit.by
    expect(OPERAND_META.rank_roc.canRank).toBe(false)
    const badRot = base({
      style: 'rotation',
      rotation: { score: { kind: 'rank_roc', n: 63 }, keep: 2, order: 'highest', onlyIf: null },
    })
    expect(validateBlocks(badRot).some((i) => i.id === 'rotation')).toBe(true)

    // Fixed parameter bounds do not shrink when value drops (200 -> 20 keeps max 300)
    const sma20 = base({
      enter: grp('e', [cond('c1', { kind: 'price' }, '>', { kind: 'sma', n: 20 })]),
    })
    expect(compileBlocks(sma20)).toContain('param("Entry SMA days", 20, 5, 300, 5)')
    // Widens only when value lies outside fixed range
    const sma500 = base({
      enter: grp('e', [cond('c1', { kind: 'price' }, '>', { kind: 'sma', n: 500 })]),
    })
    expect(compileBlocks(sma500)).toContain('param("Entry SMA days", 500, 5, 500, 5)')

    // Clean generated script drops useless aliases and default allocate("slots")/rebalance("signal")
    const simpleScript = compileBlocks(sma20)
    expect(simpleScript).toContain('enter(close > entry_sma)')
    expect(simpleScript).not.toContain('entry_cond')
    expect(simpleScript).not.toContain('entry_rule')
    expect(simpleScript).not.toContain('allocate("slots")')
    expect(simpleScript).not.toContain('rebalance("signal")')

    // Levels are validated instead of silently clamped
    const badLevels = base({
      enter: grp('e', [
        cond('c-dd', { kind: 'drawdown', n: 63 }, '<', { kind: 'number', value: 0.1 }),
        cond('c-pct', { kind: 'percentile', n: 63 }, '>', { kind: 'number', value: 1.5 }),
        cond('c-mon', { kind: 'month' }, '>=', { kind: 'number', value: 13 }),
        cond('c-empty-t', { kind: 'price', ticker: '' }, '>', { kind: 'number', value: 0 }),
      ]),
    })
    const levelIssues = validateBlocks(badLevels)
    expect(levelIssues.some((i) => i.id === 'c-dd')).toBe(true)
    expect(levelIssues.some((i) => i.id === 'c-pct')).toBe(true)
    expect(levelIssues.some((i) => i.id === 'c-mon')).toBe(true)
    expect(levelIssues.some((i) => i.id === 'c-empty-t')).toBe(true)
    // Invalid/empty ticker never silently compiles to close
    expect(compileBlocks(badLevels)).toContain('series("")')

    // Percent param detection includes drawdown, percentile, and stops
    const pctStrat = base({
      enter: grp('e', [
        cond('c1', { kind: 'drawdown', n: 63 }, '<', { kind: 'number', value: -0.1 }),
        cond('c2', { kind: 'percentile', n: 100 }, '>', { kind: 'number', value: 0.8 }),
      ]),
      stops: { loss: 0.1, trail: 0, gain: 0, days: 0 },
    })
    const { paramMap } = compileBlocksWithMap(pctStrat)
    expect(isPercentBlockParam(pctStrat, paramMap['Entry drawdown level'])).toBe(true)
    expect(isPercentBlockParam(pctStrat, paramMap['Entry percentile level'])).toBe(true)
    expect(isPercentBlockParam(pctStrat, paramMap['Stop loss'])).toBe(true)
  })

  it('preserves handwritten scripts, undo history per strategy, and structural edits on resetParams', () => {
    const store = useBacktestStore.getState()
    const customScript = '# My custom handwritten script\nenter(close > sma(close, 42))'
    store.setScript(customScript)
    expect(useBacktestStore.getState().strategy.kind).toBe('script')

    // Switching to Blocks saves the script so it can be restored
    useBacktestStore.getState().switchToBlocksFromScript()
    expect(useBacktestStore.getState().strategy.kind).toBe('blocks')
    expect(useBacktestStore.getState().savedScriptUndo).toBe(customScript)

    useBacktestStore.getState().restoreSavedScript()
    expect(useBacktestStore.getState().strategy.kind).toBe('script')
    expect(useBacktestStore.getState().strategy.script).toBe(customScript)

    // Block baseline reset keeps structural edits (added condition) and resets baseline param numbers
    useBacktestStore.getState().applyTemplate(BACKTEST_TEMPLATES[1]) // trend-sma (200)
    const initial = useBacktestStore.getState().strategy.blocks!
    const withSecond: BlockStrategy = {
      ...initial,
      enter: {
        ...initial.enter,
        items: [
          ...initial.enter.items,
          cond('extra-c2', { kind: 'rsi', n: 14 }, '<', { kind: 'number', value: 35 }),
        ],
      },
    }
    useBacktestStore.getState().setBlocks(withSecond)
    useBacktestStore.getState().setParam('Entry SMA days', 120)
    expect((useBacktestStore.getState().strategy.blocks!.enter.items[0] as Condition).right.n).toBe(120)

    useBacktestStore.getState().resetParams()
    const afterReset = useBacktestStore.getState().strategy.blocks!
    expect(afterReset.enter.items.length).toBe(2) // structure preserved!
    expect((afterReset.enter.items[0] as Condition).right.n).toBe(200) // baseline number restored!

    // Undo restores 120
    useBacktestStore.getState().undoBlocks()
    expect((useBacktestStore.getState().strategy.blocks!.enter.items[0] as Condition).right.n).toBe(120)
  })
})

describe('volatility stops (Task 4.3)', () => {
  it('compiles volatility stops with mult and window params and non-percent display', () => {
    const strat = base({
      stops: {
        loss: 3,
        lossUnit: 'vol',
        lossWindow: 20,
        trail: 2.5,
        trailUnit: 'vol',
        trailWindow: 30,
        gain: 4,
        gainUnit: 'vol',
        gainWindow: 15,
        days: 0,
      },
    })
    expect(validateBlocks(strat)).toEqual([])
    const { script, paramMap } = compileBlocksWithMap(strat)
    expect(script).toContain('param("Stop loss (x vol)", 3, 0.5, 20, 0.5)')
    expect(script).toContain('param("Stop loss vol days", 20, 5, 250, 5)')
    expect(script).toContain('stop_loss(stop_loss_mult * stdev(returns(close), stop_loss_days))')
    expect(script).toContain('trailing_stop(trailing_stop_mult * stdev(returns(close), trailing_stop_days))')
    expect(script).toContain('take_profit(take_profit_mult * stdev(returns(close), take_profit_days))')

    expect(isPercentBlockParam(strat, paramMap['Stop loss (x vol)'])).toBe(false)
    expect(isPercentBlockParam(strat, paramMap['Stop loss vol days'])).toBe(false)
    expect(isPercentBlockParam(strat, paramMap['Trailing stop (x vol)'])).toBe(false)
    expect(isPercentBlockParam(strat, paramMap['Take profit (x vol)'])).toBe(false)

    // Round-trip param edits back into blocks
    let updated = applyBlockParamValue(strat, paramMap['Stop loss (x vol)'], 4.5)
    updated = applyBlockParamValue(updated, paramMap['Stop loss vol days'], 40)
    expect(updated.stops.loss).toBe(4.5)
    expect(updated.stops.lossWindow).toBe(40)
    expect(compileBlocks(updated)).toContain('param("Stop loss (x vol)", 4.5')
    expect(compileBlocks(updated)).toContain('param("Stop loss vol days", 40')

    // Plain-language summary mentions daily volatility
    const desc = describeBlocks(updated)
    expect(desc).toContain('4.5× 40-bar daily volatility stop loss')
    expect(desc).toContain('2.5× 30-bar daily volatility trailing stop')
    expect(desc).toContain('4× 15-bar daily volatility take profit')
  })

  it('loads old saved strategies and share links without stop unit fields as percent', async () => {
    const legacyBlocks = {
      version: 1,
      style: 'rules',
      enter: grp('e', [cond('c1', { kind: 'price' }, '>', { kind: 'sma', n: 200 })]),
      exit: null,
      short: null,
      size: { method: 'slots', n: 60 },
      limit: null,
      rotation: { score: { kind: 'roc', n: 126 }, keep: 2, order: 'highest', onlyIf: null },
      mix: { method: 'equal', n: 60, volatility: 0.12 },
      rebalance: 'signal',
      stops: { loss: 0.1, trail: 0.12, gain: 0.2, days: 10 },
    }
    const clean = sanitizeBlocks(legacyBlocks)!
    expect(clean).not.toBeNull()
    expect(clean.stops.lossUnit).toBeUndefined()
    expect(clean.stops.loss).toBe(0.1)
    const { script, paramMap } = compileBlocksWithMap(clean)
    expect(script).toContain('stop_loss(stop_loss_pct)')
    expect(isPercentBlockParam(clean, paramMap['Stop loss'])).toBe(true)

    // Share link round trip with vol stops
    const volStrat = base({
      stops: { loss: 3.5, lossUnit: 'vol', lossWindow: 25, trail: 0, gain: 0, days: 0 },
    })
    const token = await encodeSharedStrategy({
      strategy: {
        id: 'vol-share',
        name: 'Vol Stop Test',
        kind: 'blocks',
        script: compileBlocks(volStrat),
        blocks: volStrat,
        params: {},
      },
      settings: DEFAULT_BACKTEST_SETTINGS,
      benchmark: 'SPY',
    })
    const decoded = await decodeSharedStrategy(token)
    expect(decoded).not.toBeNull()
    expect(decoded!.strategy.blocks?.stops.lossUnit).toBe('vol')
    expect(decoded!.strategy.blocks?.stops.loss).toBe(3.5)
    expect(decoded!.strategy.blocks?.stops.lossWindow).toBe(25)
  })

  it('rejects bad volatility stop inputs in validateBlocks and clamps in sanitizeBlocks', () => {
    const bad = base({
      stops: {
        loss: 0.2,
        lossUnit: 'vol',
        lossWindow: 3,
        trail: 25,
        trailUnit: 'vol',
        trailWindow: 300,
        gain: 2,
        gainUnit: 'vol',
        gainWindow: 12.5,
        days: 0,
      },
    })
    const issues = validateBlocks(bad)
    expect(issues.filter((i) => i.id === 'stops').length).toBeGreaterThanOrEqual(5)

    const sanitized = sanitizeBlocks(bad)!
    expect(sanitized.stops.loss).toBe(0.5)
    expect(sanitized.stops.lossWindow).toBe(5)
    expect(sanitized.stops.trail).toBe(20)
    expect(sanitized.stops.trailWindow).toBe(250)
    expect(sanitized.stops.gainWindow).toBe(13)
  })
})

describe('pair builder mode (Task 4.4)', () => {
  it('compiles pair blocks, maps all 4 params, and round trips through share link and import', async () => {
    const pairTpl = BACKTEST_TEMPLATES.find((t) => t.id === 'pair-trade')!
    expect(pairTpl.blocks?.style).toBe('pair')
    const resolved = resolveTemplateForTickers(pairTpl, ['GLD', 'TLT', 'SPY'])
    expect(resolved.blocks?.pair?.assetA).toBe('GLD')
    expect(resolved.blocks?.pair?.assetB).toBe('TLT')

    const strat = resolved.blocks!
    expect(validateBlocks(strat, ['GLD', 'TLT', 'SPY'])).toEqual([])
    const { script, paramMap } = compileBlocksWithMap(strat)
    expect(script).toContain('zscore(log(series("GLD")) - log(series("TLT")), lookback)')
    expect(script).toContain('is_asset("GLD")')
    expect(script).toContain('is_asset("TLT")')
    expect(script).toContain('target(leg_a + leg_b)')
    expect(script).toContain('rebalance("daily")')

    // Round-trip params
    let updated = applyBlockParamValue(strat, paramMap['Spread days'], 90)
    updated = applyBlockParamValue(updated, paramMap['Entry z-score'], 2)
    updated = applyBlockParamValue(updated, paramMap['Exit z-score'], 0.3)
    updated = applyBlockParamValue(updated, paramMap['Size per leg (%)'], 35)
    expect(updated.pair).toEqual({
      assetA: 'GLD',
      assetB: 'TLT',
      window: 90,
      entryZ: 2,
      exitZ: 0.3,
      legPct: 35,
    })
    expect(describeBlocks(updated)).toContain('Pair GLD against TLT over 90 bars')
    expect(describeBlocks(updated)).toContain('35% each')

    // Share link round trip
    const token = await encodeSharedStrategy({
      strategy: {
        id: 'pair-share',
        name: 'GLD vs TLT Pair',
        kind: 'blocks',
        script: compileBlocks(updated),
        blocks: updated,
        params: {},
      },
      settings: { ...DEFAULT_BACKTEST_SETTINGS, allow_short: true },
      benchmark: 'SPY',
    })
    const decoded = await decodeSharedStrategy(token)
    expect(decoded).not.toBeNull()
    expect(decoded!.strategy.blocks?.style).toBe('pair')
    expect(decoded!.strategy.blocks?.pair).toEqual(updated.pair)
  })

  it('validates pair constraints, unselected assets, and rejects untrusted share links & imports', async () => {
    const sameAsset = base({
      style: 'pair',
      pair: { assetA: 'SPY', assetB: 'SPY', window: 120, entryZ: 1.5, exitZ: 0.2, legPct: 50 },
    })
    expect(validateBlocks(sameAsset).some((i) => i.message.includes('different'))).toBe(true)

    const badThresholds = base({
      style: 'pair',
      pair: { assetA: 'SPY', assetB: 'QQQ', window: 3, entryZ: 1, exitZ: 1.5, legPct: 300 },
    })
    const tIssues = validateBlocks(badThresholds)
    expect(tIssues.some((i) => i.message.includes('Spread window'))).toBe(true)
    expect(tIssues.some((i) => i.message.includes('below the entry z-score'))).toBe(true)
    expect(tIssues.some((i) => i.message.includes('Size per leg'))).toBe(true)

    // Unselected asset validation
    const savedPair = base({
      style: 'pair',
      pair: { assetA: 'SPY', assetB: 'QQQ', window: 120, entryZ: 1.5, exitZ: 0.2, legPct: 50 },
    })
    const missingB = validateBlocks(savedPair, ['SPY', 'GLD'])
    expect(missingB.some((i) => i.message.includes('QQQ') && i.message.includes('no longer selected'))).toBe(true)
    const tooFew = validateBlocks(savedPair, ['SPY'])
    expect(tooFew.some((i) => i.message.includes('at least two selected assets'))).toBe(true)

    // Untrusted share link with bad/duplicate pair assets is rejected
    expect(sanitizeBlocks(sameAsset)).toBeNull()
    const maliciousToken = await encodeSharedStrategy({
      strategy: {
        id: 'bad-pair',
        name: 'Bad Pair',
        kind: 'blocks',
        script: 'enter(close > 0)',
        blocks: {
          ...sameAsset,
          pair: { assetA: 'BAD/TICKER!', assetB: 'QQQ', window: 120, entryZ: 1.5, exitZ: 0.2, legPct: 50 },
        },
        params: {},
      },
      settings: DEFAULT_BACKTEST_SETTINGS,
      benchmark: 'SPY',
    })
    expect(await decodeSharedStrategy(maliciousToken)).toBeNull()

    // Untrusted JSON import with invalid pair is rejected
    const badImport = importStrategiesJson(
      JSON.stringify({
        format: 'marketlens-strategies',
        version: 1,
        strategies: [
          {
            name: 'Corrupt Pair',
            kind: 'blocks',
            script: 'enter(close > 0)',
            blocks: sameAsset,
          },
        ],
      }),
      []
    )
    expect(badImport.ok).toBe(false)
    expect(badImport.imported.length).toBe(0)
  })
})
