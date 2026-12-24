import { canonicalTicker, TICKER_RE } from '../presets.ts'
import {
  ALL_OPERAND_KINDS,
  ALL_OPS,
  createDefaultBlockStrategy,
  isPercentOperand,
  OP_LABELS,
  OPERAND_META,
  RESERVED_LANG_NAMES,
} from './blocksMeta.ts'

export type OperandKind =
  | 'price'
  | 'number'
  | 'sma'
  | 'ema'
  | 'highest'
  | 'lowest'
  | 'lag'
  | 'roc'
  | 'rsi'
  | 'volatility'
  | 'zscore'
  | 'drawdown'
  | 'percentile'
  | 'macd'
  | 'macd_signal'
  | 'bollinger_upper'
  | 'bollinger_lower'
  | 'slope'
  | 'rank_roc'
  | 'month'
  | 'weekday'

export interface Operand {
  kind: OperandKind
  n?: number
  value?: number
  ticker?: string | null
}

export type Op = '>' | '>=' | '<' | '<=' | 'crosses_above' | 'crosses_below'

export interface Condition {
  id: string
  type: 'condition'
  left: Operand
  op: Op
  right: Operand
  days?: number
}

export interface Group {
  id: string
  type: 'group'
  join: 'all' | 'any'
  negate?: boolean
  items: (Condition | Group)[]
}

export interface BlockStrategy {
  version: 1
  style: 'rules' | 'rotation' | 'mix'
  enter: Group
  exit: Group | null
  short: { enter: Group; exit: Group | null } | null
  size: { method: 'slots' | 'held' | 'inverse_volatility'; n: number }
  limit: { count: number; by: Operand | null } | null
  rotation: { score: Operand; keep: number; order: 'highest' | 'lowest'; onlyIf: Group | null }
  mix: { method: 'equal' | 'inverse_volatility' | 'fixed_volatility'; n: number; volatility: number }
  rebalance: 'signal' | 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly'
  rebalanceDrift?: number
  stops: { loss: number; trail: number; gain: number; days: number }
}

export type GroupSection = 'enter' | 'exit' | 'short_enter' | 'short_exit' | 'rotation_only_if'

export type BlockParamTarget =
  | { kind: 'operand_n'; section: GroupSection; conditionId: string; side: 'left' | 'right' }
  | { kind: 'operand_value'; section: GroupSection; conditionId: string; side: 'left' | 'right' }
  | { kind: 'condition_days'; section: GroupSection; conditionId: string }
  | { kind: 'size_n' }
  | { kind: 'limit_count' }
  | { kind: 'limit_by_n' }
  | { kind: 'limit_by_value' }
  | { kind: 'rotation_score_n' }
  | { kind: 'rotation_score_value' }
  | { kind: 'rotation_keep' }
  | { kind: 'mix_n' }
  | { kind: 'mix_volatility' }
  | { kind: 'rebalance_drift' }
  | { kind: 'stop_loss' }
  | { kind: 'stop_trail' }
  | { kind: 'stop_gain' }
  | { kind: 'stop_days' }

export interface CompiledBlocks {
  script: string
  paramMap: Record<string, BlockParamTarget>
}

export interface BlockValidationIssue {
  id: string
  message: string
}

const MAX_PARAMS = 20
const MAX_SERIES = 10
const MAX_WINDOW = 2000
const MAX_GROUP_DEPTH = 3

const REBALANCE_SET = new Set<BlockStrategy['rebalance']>([
  'signal',
  'daily',
  'weekly',
  'monthly',
  'quarterly',
  'yearly',
])
const STYLE_SET = new Set<BlockStrategy['style']>(['rules', 'rotation', 'mix'])
const SIZE_SET = new Set<BlockStrategy['size']['method']>(['slots', 'held', 'inverse_volatility'])
const MIX_SET = new Set<BlockStrategy['mix']['method']>([
  'equal',
  'inverse_volatility',
  'fixed_volatility',
])
const OPERAND_SET = new Set<OperandKind>(ALL_OPERAND_KINDS)
const OP_SET = new Set<Op>(ALL_OPS)

function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return '0'
  if (Object.is(n, -0)) return '0'
  if (Number.isInteger(n)) return String(n)
  return String(Number(n.toFixed(6)))
}

function fmtPct(fraction: number): string {
  const pct = fraction * 100
  const rounded = Number(pct.toFixed(2))
  return `${rounded}%`
}

interface ParamBounds {
  value: number
  min: number
  max: number
  step: number
}

function computeBounds(
  rawValue: number,
  defaultMin: number,
  defaultMax: number,
  step: number,
  hardMin: number | null,
  hardMax: number | null,
  whole: boolean
): ParamBounds {
  let value = Number.isFinite(rawValue) ? rawValue : defaultMin
  if (whole) value = Math.round(value)
  if (hardMin !== null) value = Math.max(hardMin, value)
  if (hardMax !== null) value = Math.min(hardMax, value)

  let min = Math.min(defaultMin, value)
  let max = Math.max(defaultMax, value)
  if (hardMin !== null) min = Math.max(hardMin, min)
  if (hardMax !== null) max = Math.min(hardMax, max)

  let cleanStep = step
  if (whole) {
    min = Math.round(min)
    max = Math.round(max)
    cleanStep = Math.max(1, Math.round(step))
    if (value % cleanStep !== 0 && cleanStep > 1) cleanStep = 1
  } else {
    min = Number(min.toFixed(6))
    max = Number(max.toFixed(6))
    value = Number(value.toFixed(6))
  }
  if (max <= min) {
    max = hardMax !== null ? Math.min(hardMax, min + cleanStep) : min + cleanStep
    if (max <= min) min = Math.max(hardMin ?? -Infinity, max - cleanStep)
  }
  return { value, min, max, step: cleanStep }
}

function windowBounds(n: number, minWindow: number): ParamBounds {
  const clamped = Math.min(MAX_WINDOW, Math.max(minWindow, Math.round(n || minWindow)))
  const defMin = Math.max(minWindow, clamped <= 20 ? minWindow : Math.min(10, clamped))
  const defMax = Math.min(MAX_WINDOW, Math.max(clamped * 2, clamped <= 30 ? 60 : 300))
  const step = clamped >= 40 && clamped % 5 === 0 ? 5 : 1
  return computeBounds(clamped, defMin, defMax, step, minWindow, MAX_WINDOW, true)
}

function numberBounds(value: number, peerKind?: OperandKind): ParamBounds {
  if (peerKind === 'rsi') {
    return computeBounds(value, 10, 90, Number.isInteger(value) && value % 5 === 0 ? 5 : 1, 0, 100, Number.isInteger(value))
  }
  if (peerKind === 'month') return computeBounds(value, 1, 12, 1, 1, 12, true)
  if (peerKind === 'weekday') return computeBounds(value, 0, 4, 1, 0, 4, true)
  if (peerKind === 'percentile') return computeBounds(value, 0, 1, 0.05, 0, 1, false)
  if (peerKind === 'rank_roc') return computeBounds(value, 1, 10, 1, 1, 50, true)
  if (peerKind === 'drawdown') return computeBounds(value, -0.5, 0, 0.01, -0.99, 0, false)
  if (peerKind === 'volatility') return computeBounds(value, 0.05, 0.6, 0.01, 0, 5, false)
  if (peerKind === 'roc' || peerKind === 'slope') {
    return computeBounds(value, -0.3, 0.5, 0.01, -1, 5, false)
  }
  if (peerKind === 'zscore') return computeBounds(value, -3, 3, 0.25, -10, 10, false)
  const abs = Math.abs(value)
  const span = abs > 0 ? Math.max(abs, 1) : 10
  const whole = Number.isInteger(value) && abs >= 2
  const step = whole ? 1 : Number((span / 20).toPrecision(1)) || 0.1
  return computeBounds(value, value - span, value + span, step, null, null, whole)
}

function slugVar(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  const base = cleaned && /^[a-z]/.test(cleaned) ? cleaned : `v_${cleaned || 'x'}`
  return RESERVED_LANG_NAMES.has(base) ? `${base}_val` : base
}

const SECTION_LABEL: Record<GroupSection, string> = {
  enter: 'Entry',
  exit: 'Exit',
  short_enter: 'Short entry',
  short_exit: 'Short exit',
  rotation_only_if: 'Filter',
}

const SECTION_VAR: Record<GroupSection, string> = {
  enter: 'entry',
  exit: 'exit',
  short_enter: 'short_in',
  short_exit: 'short_out',
  rotation_only_if: 'filt',
}

const OPERAND_VAR_STEM: Record<OperandKind, string> = {
  price: 'price',
  number: 'level',
  sma: 'sma',
  ema: 'ema',
  highest: 'high',
  lowest: 'low',
  lag: 'prev',
  roc: 'ret',
  rsi: 'rsi',
  volatility: 'vol',
  zscore: 'zsc',
  drawdown: 'dd',
  percentile: 'pct',
  macd: 'macd',
  macd_signal: 'macd_sig',
  bollinger_upper: 'bb_hi',
  bollinger_lower: 'bb_lo',
  slope: 'slope',
  rank_roc: 'rk',
  month: 'month',
  weekday: 'wday',
}

class Compiler {
  lines: string[] = []
  paramMap: Record<string, BlockParamTarget> = {}
  usedVars = new Set<string>()
  usedParams = new Set<string>()
  seriesVars = new Map<string, string>()

  allocVar(base: string): string {
    const clean = slugVar(base)
    if (!this.usedVars.has(clean)) {
      this.usedVars.add(clean)
      return clean
    }
    let idx = 2
    while (this.usedVars.has(`${clean}_${idx}`)) idx += 1
    const chosen = `${clean}_${idx}`
    this.usedVars.add(chosen)
    return chosen
  }

  allocParamName(base: string): string {
    const trimmed = base.trim().slice(0, 56) || 'Param'
    if (!this.usedParams.has(trimmed)) {
      this.usedParams.add(trimmed)
      return trimmed
    }
    let idx = 2
    while (this.usedParams.has(`${trimmed} ${idx}`)) idx += 1
    const chosen = `${trimmed} ${idx}`.slice(0, 60)
    this.usedParams.add(chosen)
    return chosen
  }

  emitParam(
    varBase: string,
    label: string,
    bounds: ParamBounds,
    target: BlockParamTarget
  ): string {
    if (this.usedParams.size >= MAX_PARAMS) {
      return fmtNum(bounds.value)
    }
    const paramName = this.allocParamName(label)
    const varName = this.allocVar(varBase)
    this.paramMap[paramName] = target
    this.lines.push(
      `${varName} = param(${JSON.stringify(paramName)}, ${fmtNum(bounds.value)}, ${fmtNum(bounds.min)}, ${fmtNum(bounds.max)}, ${fmtNum(bounds.step)})`
    )
    return varName
  }

  resolveSeries(ticker: string | null | undefined): string {
    if (!ticker || !ticker.trim()) return 'close'
    const canon = canonicalTicker(ticker)
    if (!TICKER_RE.test(canon)) return 'close'
    const existing = this.seriesVars.get(canon)
    if (existing) return existing
    const v = this.allocVar(`series_${canon}`)
    this.seriesVars.set(canon, v)
    this.lines.push(`${v} = series(${JSON.stringify(canon)})`)
    return v
  }

  compileOperand(
    operand: Operand,
    varPrefix: string,
    labelPrefix: string,
    nTarget: BlockParamTarget | null,
    valTarget: BlockParamTarget | null,
    peerKind?: OperandKind
  ): string {
    const meta = OPERAND_META[operand.kind]
    const src = meta.supportsTicker ? this.resolveSeries(operand.ticker) : 'close'
    const tickerTag = meta.supportsTicker && operand.ticker?.trim() ? `${canonicalTicker(operand.ticker)} ` : ''

    if (operand.kind === 'price') return src
    if (operand.kind === 'month') return 'month()'
    if (operand.kind === 'weekday') return 'weekday()'
    if (operand.kind === 'macd') {
      const v = this.allocVar(`${varPrefix}_macd`)
      this.lines.push(`${v} = macd(${src}, 12, 26)`)
      return v
    }

    if (operand.kind === 'number') {
      const val = operand.value ?? 0
      const bounds = numberBounds(val, peerKind)
      const label = peerKind ? `${labelPrefix} ${OPERAND_META[peerKind].shortLabel} level` : `${labelPrefix} level`
      if (valTarget) return this.emitParam(`${varPrefix}_level`, label, bounds, valTarget)
      return fmtNum(bounds.value)
    }

    const nVal = operand.n ?? meta.defaultN ?? meta.minWindow
    const stem = OPERAND_VAR_STEM[operand.kind]
    const nExpr =
      meta.hasWindow && nTarget
        ? this.emitParam(
            `${stem}_days`,
            `${labelPrefix} ${tickerTag}${meta.shortLabel} days`,
            windowBounds(nVal, meta.minWindow),
            nTarget
          )
        : fmtNum(Math.max(meta.minWindow, Math.round(nVal)))

    if (operand.kind === 'bollinger_upper' || operand.kind === 'bollinger_lower') {
      const kVal = Math.abs(operand.value ?? 2) || 2
      const kBounds = computeBounds(kVal, 0.5, 4, 0.25, 0.1, 10, false)
      const kExpr = valTarget
        ? this.emitParam(
            'bb_width',
            `${labelPrefix} ${tickerTag}band width`,
            kBounds,
            valTarget
          )
        : fmtNum(kBounds.value)
      const signedK = operand.kind === 'bollinger_lower' ? `-${kExpr}` : kExpr
      const v = this.allocVar(stem)
      this.lines.push(`${v} = bollinger(${src}, ${nExpr}, ${signedK})`)
      return v
    }

    const v = this.allocVar(`${varPrefix}_${stem}`)
    switch (operand.kind) {
      case 'highest':
        this.lines.push(`${v} = lag(highest(${src}, ${nExpr}), 1)`)
        break
      case 'lowest':
        this.lines.push(`${v} = lag(lowest(${src}, ${nExpr}), 1)`)
        break
      case 'macd_signal':
        this.lines.push(`${v} = macd_signal(${src}, 12, 26, ${nExpr})`)
        break
      case 'rank_roc':
        this.lines.push(`${v} = rank(roc(close, ${nExpr}))`)
        break
      default:
        this.lines.push(`${v} = ${operand.kind}(${src}, ${nExpr})`)
        break
    }
    return v
  }

  compileCondition(cond: Condition, section: GroupSection): string {
    const secVar = SECTION_VAR[section]
    const secLabel = SECTION_LABEL[section]
    const leftExpr = this.compileOperand(
      cond.left,
      secVar,
      secLabel,
      { kind: 'operand_n', section, conditionId: cond.id, side: 'left' },
      { kind: 'operand_value', section, conditionId: cond.id, side: 'left' },
      cond.right.kind !== 'number' ? cond.right.kind : undefined
    )
    const rightExpr = this.compileOperand(
      cond.right,
      secVar,
      secLabel,
      { kind: 'operand_n', section, conditionId: cond.id, side: 'right' },
      { kind: 'operand_value', section, conditionId: cond.id, side: 'right' },
      cond.left.kind !== 'number' ? cond.left.kind : undefined
    )

    let expr: string
    if (cond.op === 'crosses_above' || cond.op === 'crosses_below') {
      expr = `${cond.op}(${leftExpr}, ${rightExpr})`
    } else {
      expr = `${leftExpr} ${cond.op} ${rightExpr}`
    }

    if (cond.days && cond.days > 1) {
      const daysVar = this.emitParam(
        `${secVar}_days`,
        `${secLabel} consecutive bars`,
        windowBounds(cond.days, 1),
        { kind: 'condition_days', section, conditionId: cond.id }
      )
      expr = `every(${expr}, ${daysVar})`
    }

    const condVar = this.allocVar(`${secVar}_cond`)
    this.lines.push(`${condVar} = ${expr}`)
    return condVar
  }

  compileGroup(group: Group, section: GroupSection): string {
    const parts: string[] = []
    for (const item of group.items) {
      if (item.type === 'condition') {
        parts.push(this.compileCondition(item, section))
      } else if (item.items.length > 0) {
        parts.push(this.compileGroup(item, section))
      }
    }
    if (parts.length === 0) return 'close > 0'
    const joiner = group.join === 'any' ? ' or ' : ' and '
    let combined = parts.length === 1 ? parts[0] : parts.join(joiner)
    if (group.negate) {
      combined = parts.length === 1 ? `not ${combined}` : `not (${combined})`
    }
    const v = this.allocVar(`${SECTION_VAR[section]}_rule`)
    if (`${v} = ${combined}`.length <= 88) {
      this.lines.push(`${v} = ${combined}`)
    } else {
      const op = group.join === 'any' ? 'or' : 'and'
      this.lines.push(group.negate ? `${v} = not (` : `${v} = (`)
      parts.forEach((p, idx) => {
        this.lines.push(`    ${idx === 0 ? '' : `${op} `}${p}`)
      })
      this.lines.push(')')
    }
    return v
  }

  emitRebalance(strategy: BlockStrategy, alwaysEmit: boolean): void {
    const drift = strategy.rebalanceDrift ?? 0
    if (strategy.rebalance !== 'signal' && drift > 0) {
      const driftVar = this.emitParam(
        'rebalance_drift',
        'Rebalance drift',
        computeBounds(drift, 0.01, 0.25, 0.01, 0.005, 0.95, false),
        { kind: 'rebalance_drift' }
      )
      this.lines.push(`rebalance(${JSON.stringify(strategy.rebalance)}, ${driftVar})`)
    } else if (alwaysEmit || strategy.rebalance !== 'signal') {
      this.lines.push(`rebalance(${JSON.stringify(strategy.rebalance)})`)
    }
  }

  emitStops(stops: BlockStrategy['stops']): void {
    const anyStop = stops.loss > 0 || stops.trail > 0 || stops.gain > 0 || stops.days > 0
    if (!anyStop) return
    this.lines.push('')
    this.lines.push('# Risk protections')
    if (stops.loss > 0) {
      const v = this.emitParam(
        'stop_loss_pct',
        'Stop loss',
        computeBounds(stops.loss, 0.02, 0.3, 0.01, 0.005, 0.95, false),
        { kind: 'stop_loss' }
      )
      this.lines.push(`stop_loss(${v})`)
    }
    if (stops.trail > 0) {
      const v = this.emitParam(
        'trailing_stop_pct',
        'Trailing stop',
        computeBounds(stops.trail, 0.02, 0.3, 0.01, 0.005, 0.95, false),
        { kind: 'stop_trail' }
      )
      this.lines.push(`trailing_stop(${v})`)
    }
    if (stops.gain > 0) {
      const v = this.emitParam(
        'take_profit_pct',
        'Take profit',
        computeBounds(stops.gain, 0.05, 0.5, 0.01, 0.01, 50, false),
        { kind: 'stop_gain' }
      )
      this.lines.push(`take_profit(${v})`)
    }
    if (stops.days > 0) {
      const v = this.emitParam(
        'max_hold_days',
        'Max hold days',
        computeBounds(stops.days, 5, 120, 5, 1, 100000, true),
        { kind: 'stop_days' }
      )
      this.lines.push(`max_hold(${v})`)
    }
  }
}

export function compileBlocksWithMap(strategy: BlockStrategy): CompiledBlocks {
  const c = new Compiler()

  if (strategy.style === 'rules') {
    c.lines.push('# Entry rules')
    const enterVar = c.compileGroup(strategy.enter, 'enter')
    c.lines.push(`enter(${enterVar})`)

    if (strategy.exit && strategy.exit.items.length > 0) {
      c.lines.push('')
      c.lines.push('# Exit rules')
      const exitVar = c.compileGroup(strategy.exit, 'exit')
      c.lines.push(`exit(${exitVar})`)
    }

    if (strategy.short && strategy.short.enter.items.length > 0) {
      c.lines.push('')
      c.lines.push('# Short rules (requires Short positions enabled)')
      const sEnter = c.compileGroup(strategy.short.enter, 'short_enter')
      c.lines.push(`enter_short(${sEnter})`)
      if (strategy.short.exit && strategy.short.exit.items.length > 0) {
        const sExit = c.compileGroup(strategy.short.exit, 'short_exit')
        c.lines.push(`exit_short(${sExit})`)
      }
    }

    c.lines.push('')
    c.lines.push('# Position sizing')
    if (strategy.size.method === 'inverse_volatility') {
      const nVar = c.emitParam(
        'size_vol_days',
        'Sizing volatility days',
        windowBounds(strategy.size.n, 2),
        { kind: 'size_n' }
      )
      c.lines.push(`allocate("inverse_volatility", ${nVar})`)
    } else {
      c.lines.push(`allocate(${JSON.stringify(strategy.size.method)})`)
    }

    if (strategy.limit) {
      const countVar = c.emitParam(
        'max_pos',
        'Max positions',
        computeBounds(strategy.limit.count, 1, 15, 1, 1, 50, true),
        { kind: 'limit_count' }
      )
      if (strategy.limit.by) {
        const byVar = c.compileOperand(
          strategy.limit.by,
          'rank_by',
          'Rank by',
          { kind: 'limit_by_n' },
          { kind: 'limit_by_value' }
        )
        c.lines.push(`max_positions(${countVar}, ${byVar})`)
      } else {
        c.lines.push(`max_positions(${countVar})`)
      }
    }

    c.emitRebalance(strategy, false)
    c.emitStops(strategy.stops)
  } else if (strategy.style === 'rotation') {
    c.lines.push('# Rotation: hold the strongest or weakest assets')
    const scoreVar = c.compileOperand(
      strategy.rotation.score,
      'rot_score',
      'Score',
      { kind: 'rotation_score_n' },
      { kind: 'rotation_score_value' }
    )
    const keepVar = c.emitParam(
      'keep_assets',
      'Assets to hold',
      computeBounds(strategy.rotation.keep, 1, 10, 1, 1, 50, true),
      { kind: 'rotation_keep' }
    )
    const pickFn = strategy.rotation.order === 'lowest' ? 'bottom' : 'top'
    const pickedVar = c.allocVar('picked')
    c.lines.push(`${pickedVar} = ${pickFn}(${scoreVar}, ${keepVar})`)

    if (strategy.rotation.onlyIf && strategy.rotation.onlyIf.items.length > 0) {
      c.lines.push('')
      c.lines.push('# Eligibility filter')
      const filterVar = c.compileGroup(strategy.rotation.onlyIf, 'rotation_only_if')
      c.lines.push(`target(where(${pickedVar} and ${filterVar}, 1, 0) / ${keepVar})`)
    } else {
      c.lines.push(`target(normalize(where(${pickedVar}, 1, 0)))`)
    }

    c.emitRebalance(strategy, true)
    c.emitStops(strategy.stops)
  } else {
    c.lines.push('# Fixed mix: hold every asset with chosen weights')
    if (strategy.mix.method === 'equal') {
      c.lines.push('target(normalize(where(known(close), 1, 0)))')
    } else if (strategy.mix.method === 'inverse_volatility') {
      const nVar = c.emitParam(
        'vol_days',
        'Volatility days',
        windowBounds(strategy.mix.n, 2),
        { kind: 'mix_n' }
      )
      c.lines.push(`vol = volatility(close, ${nVar})`)
      c.lines.push('inv_vol = where(vol > 0, 1 / vol, 0)')
      c.lines.push('target(normalize(inv_vol))')
    } else {
      const targetVolVar = c.emitParam(
        'target_vol',
        'Target volatility',
        computeBounds(strategy.mix.volatility, 0.04, 0.3, 0.01, 0.01, 5, false),
        { kind: 'mix_volatility' }
      )
      const nVar = c.emitParam(
        'vol_days',
        'Volatility days',
        windowBounds(strategy.mix.n, 2),
        { kind: 'mix_n' }
      )
      c.lines.push(`vol = volatility(close, ${nVar})`)
      c.lines.push(`scale = clip(where(vol > 0, ${targetVolVar} / vol, 0), 0, 1)`)
      c.lines.push('target(normalize(where(known(close), 1, 0)) * scale)')
    }

    c.emitRebalance(strategy, true)
    c.emitStops(strategy.stops)
  }

  return { script: c.lines.join('\n'), paramMap: c.paramMap }
}

export function compileBlocks(strategy: BlockStrategy): string {
  return compileBlocksWithMap(strategy).script
}

function updateGroupCondition(
  group: Group,
  conditionId: string,
  updater: (c: Condition) => Condition
): Group {
  return {
    ...group,
    items: group.items.map((item) => {
      if (item.type === 'condition') {
        return item.id === conditionId ? updater(item) : item
      }
      return updateGroupCondition(item, conditionId, updater)
    }),
  }
}

function updateSectionGroup(
  strategy: BlockStrategy,
  section: GroupSection,
  updater: (g: Group) => Group
): BlockStrategy {
  switch (section) {
    case 'enter':
      return { ...strategy, enter: updater(strategy.enter) }
    case 'exit':
      return strategy.exit ? { ...strategy, exit: updater(strategy.exit) } : strategy
    case 'short_enter':
      return strategy.short
        ? { ...strategy, short: { ...strategy.short, enter: updater(strategy.short.enter) } }
        : strategy
    case 'short_exit':
      return strategy.short?.exit
        ? { ...strategy, short: { ...strategy.short, exit: updater(strategy.short.exit) } }
        : strategy
    case 'rotation_only_if':
      return strategy.rotation.onlyIf
        ? { ...strategy, rotation: { ...strategy.rotation, onlyIf: updater(strategy.rotation.onlyIf) } }
        : strategy
  }
}

export function applyBlockParamValue(
  strategy: BlockStrategy,
  target: BlockParamTarget,
  value: number
): BlockStrategy {
  if (!Number.isFinite(value)) return strategy
  switch (target.kind) {
    case 'operand_n':
      return updateSectionGroup(strategy, target.section, (g) =>
        updateGroupCondition(g, target.conditionId, (c) => ({
          ...c,
          [target.side]: { ...c[target.side], n: Math.round(value) },
        }))
      )
    case 'operand_value':
      return updateSectionGroup(strategy, target.section, (g) =>
        updateGroupCondition(g, target.conditionId, (c) => ({
          ...c,
          [target.side]: { ...c[target.side], value },
        }))
      )
    case 'condition_days':
      return updateSectionGroup(strategy, target.section, (g) =>
        updateGroupCondition(g, target.conditionId, (c) => ({
          ...c,
          days: Math.max(1, Math.round(value)),
        }))
      )
    case 'size_n':
      return { ...strategy, size: { ...strategy.size, n: Math.round(value) } }
    case 'limit_count':
      return strategy.limit
        ? { ...strategy, limit: { ...strategy.limit, count: Math.max(1, Math.round(value)) } }
        : strategy
    case 'limit_by_n':
      return strategy.limit?.by
        ? {
            ...strategy,
            limit: { ...strategy.limit, by: { ...strategy.limit.by, n: Math.round(value) } },
          }
        : strategy
    case 'limit_by_value':
      return strategy.limit?.by
        ? {
            ...strategy,
            limit: { ...strategy.limit, by: { ...strategy.limit.by, value } },
          }
        : strategy
    case 'rotation_score_n':
      return {
        ...strategy,
        rotation: {
          ...strategy.rotation,
          score: { ...strategy.rotation.score, n: Math.round(value) },
        },
      }
    case 'rotation_score_value':
      return {
        ...strategy,
        rotation: {
          ...strategy.rotation,
          score: { ...strategy.rotation.score, value },
        },
      }
    case 'rotation_keep':
      return {
        ...strategy,
        rotation: { ...strategy.rotation, keep: Math.max(1, Math.round(value)) },
      }
    case 'mix_n':
      return { ...strategy, mix: { ...strategy.mix, n: Math.round(value) } }
    case 'mix_volatility':
      return { ...strategy, mix: { ...strategy.mix, volatility: value } }
    case 'rebalance_drift':
      return { ...strategy, rebalanceDrift: value }
    case 'stop_loss':
      return { ...strategy, stops: { ...strategy.stops, loss: value } }
    case 'stop_trail':
      return { ...strategy, stops: { ...strategy.stops, trail: value } }
    case 'stop_gain':
      return { ...strategy, stops: { ...strategy.stops, gain: value } }
    case 'stop_days':
      return { ...strategy, stops: { ...strategy.stops, days: Math.max(0, Math.round(value)) } }
  }
}

export function validateBlocks(strategy: BlockStrategy): BlockValidationIssue[] {
  const issues: BlockValidationIssue[] = []
  const tickers = new Set<string>()

  const checkOperand = (id: string, operand: Operand, requirePerAsset = false) => {
    const meta = OPERAND_META[operand.kind]
    if (!meta) {
      issues.push({ id, message: 'Choose a valid indicator or value.' })
      return
    }
    if (meta.hasWindow) {
      const n = operand.n
      if (n === undefined || !Number.isFinite(n) || !Number.isInteger(n)) {
        issues.push({ id, message: `${meta.label} needs a whole number of bars.` })
      } else if (n < meta.minWindow || n > MAX_WINDOW) {
        issues.push({
          id,
          message: `${meta.label} bars must be between ${meta.minWindow} and ${MAX_WINDOW}.`,
        })
      }
    }
    if (operand.kind === 'number') {
      if (operand.value === undefined || !Number.isFinite(operand.value)) {
        issues.push({ id, message: 'Enter a valid number.' })
      }
    } else if (operand.kind === 'bollinger_upper' || operand.kind === 'bollinger_lower') {
      if (operand.value === undefined || !Number.isFinite(operand.value) || operand.value <= 0) {
        issues.push({ id, message: 'Bollinger width must be above 0.' })
      }
    }
    if (operand.ticker && operand.ticker.trim()) {
      const canon = canonicalTicker(operand.ticker)
      if (!meta.supportsTicker) {
        issues.push({ id, message: `${meta.label} cannot use another series.` })
      } else if (!TICKER_RE.test(canon)) {
        issues.push({ id, message: `"${operand.ticker.trim()}" is not a valid ticker symbol.` })
      } else {
        tickers.add(canon)
      }
    }
    if (requirePerAsset) {
      if (!meta.canRank || (operand.ticker && operand.ticker.trim())) {
        issues.push({
          id,
          message: 'Ranking requires a per-asset indicator (not a number, calendar value, or external series).',
        })
      }
    }
  }

  const checkGroup = (group: Group, depth: number) => {
    if (depth > MAX_GROUP_DEPTH) {
      issues.push({ id: group.id, message: `Groups can be nested at most ${MAX_GROUP_DEPTH} levels deep.` })
      return
    }
    if (group.items.length === 0) {
      issues.push({ id: group.id, message: 'Add at least one condition to this group.' })
      return
    }
    for (const item of group.items) {
      if (item.type === 'group') {
        checkGroup(item, depth + 1)
      } else {
        checkOperand(item.id, item.left)
        checkOperand(item.id, item.right)
        if (item.days !== undefined) {
          if (!Number.isFinite(item.days) || !Number.isInteger(item.days) || item.days < 1 || item.days > MAX_WINDOW) {
            issues.push({ id: item.id, message: `Consecutive bars must be a whole number from 1 to ${MAX_WINDOW}.` })
          }
        }
      }
    }
  }

  if (strategy.style === 'rules') {
    checkGroup(strategy.enter, 1)
    if (strategy.exit) checkGroup(strategy.exit, 1)
    if (strategy.short) {
      checkGroup(strategy.short.enter, 1)
      if (strategy.short.exit) checkGroup(strategy.short.exit, 1)
    }
    if (strategy.size.method === 'inverse_volatility') {
      if (!Number.isInteger(strategy.size.n) || strategy.size.n < 2 || strategy.size.n > MAX_WINDOW) {
        issues.push({ id: 'size', message: `Sizing volatility bars must be between 2 and ${MAX_WINDOW}.` })
      }
    }
    if (strategy.limit) {
      if (!Number.isInteger(strategy.limit.count) || strategy.limit.count < 1 || strategy.limit.count > 50) {
        issues.push({ id: 'limit', message: 'Max positions must be a whole number from 1 to 50.' })
      }
      if (strategy.limit.by) checkOperand('limit', strategy.limit.by, true)
    }
  } else if (strategy.style === 'rotation') {
    checkOperand('rotation', strategy.rotation.score, true)
    if (!Number.isInteger(strategy.rotation.keep) || strategy.rotation.keep < 1 || strategy.rotation.keep > 50) {
      issues.push({ id: 'rotation', message: 'Assets to hold must be a whole number from 1 to 50.' })
    }
    if (strategy.rotation.onlyIf) checkGroup(strategy.rotation.onlyIf, 1)
  } else {
    if (strategy.mix.method !== 'equal') {
      if (!Number.isInteger(strategy.mix.n) || strategy.mix.n < 2 || strategy.mix.n > MAX_WINDOW) {
        issues.push({ id: 'mix', message: `Volatility bars must be between 2 and ${MAX_WINDOW}.` })
      }
    }
    if (strategy.mix.method === 'fixed_volatility') {
      if (!Number.isFinite(strategy.mix.volatility) || strategy.mix.volatility <= 0 || strategy.mix.volatility > 5) {
        issues.push({ id: 'mix', message: 'Target volatility must be between 1% and 500%.' })
      }
    }
  }

  const drift = strategy.rebalanceDrift ?? 0
  if (!Number.isFinite(drift) || drift < 0 || drift >= 1) {
    issues.push({ id: 'rebalance', message: 'Rebalance drift must be between 0 and 99 percentage points.' })
  }

  const { loss, trail, gain, days } = strategy.stops
  if (!Number.isFinite(loss) || loss < 0 || loss >= 1) {
    issues.push({ id: 'stops', message: 'Stop loss must be between 0% and 99%.' })
  }
  if (!Number.isFinite(trail) || trail < 0 || trail >= 1) {
    issues.push({ id: 'stops', message: 'Trailing stop must be between 0% and 99%.' })
  }
  if (!Number.isFinite(gain) || gain < 0 || gain >= 100) {
    issues.push({ id: 'stops', message: 'Take profit must be between 0% and 9,999%.' })
  }
  if (!Number.isFinite(days) || !Number.isInteger(days) || days < 0 || days > 100000) {
    issues.push({ id: 'stops', message: 'Max hold days must be a whole number from 0 to 100,000.' })
  }

  if (tickers.size > MAX_SERIES) {
    issues.push({ id: 'strategy', message: `A strategy can use at most ${MAX_SERIES} external series.` })
  }

  return issues
}

function sanitizeOperand(raw: unknown, fallback: Operand): Operand {
  if (!raw || typeof raw !== 'object') return { ...fallback }
  const rec = raw as Record<string, unknown>
  const kind: OperandKind =
    typeof rec.kind === 'string' && OPERAND_SET.has(rec.kind as OperandKind)
      ? (rec.kind as OperandKind)
      : fallback.kind
  const meta = OPERAND_META[kind]
  const out: Operand = { kind }
  if (meta.hasWindow) {
    const n = typeof rec.n === 'number' && Number.isFinite(rec.n) ? Math.round(rec.n) : (meta.defaultN ?? meta.minWindow)
    out.n = Math.min(MAX_WINDOW, Math.max(meta.minWindow, n))
  }
  if (meta.hasValue) {
    const val = typeof rec.value === 'number' && Number.isFinite(rec.value) ? rec.value : (meta.defaultValue ?? 0)
    out.value = kind === 'bollinger_upper' || kind === 'bollinger_lower' ? Math.max(0.1, Math.abs(val)) : val
  }
  if (meta.supportsTicker && typeof rec.ticker === 'string' && rec.ticker.trim()) {
    const canon = canonicalTicker(rec.ticker)
    if (TICKER_RE.test(canon)) out.ticker = canon
  }
  return out
}

function sanitizeGroup(raw: unknown, depth: number, fallbackId: string): Group | null {
  if (!raw || typeof raw !== 'object' || depth > MAX_GROUP_DEPTH) return null
  const rec = raw as Record<string, unknown>
  const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim().slice(0, 64) : fallbackId
  const join: 'all' | 'any' = rec.join === 'any' ? 'any' : 'all'
  const negate = typeof rec.negate === 'boolean' ? rec.negate : undefined
  const rawItems = Array.isArray(rec.items) ? rec.items : []
  const items: (Condition | Group)[] = []
  rawItems.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return
    const itemRec = item as Record<string, unknown>
    if (itemRec.type === 'group') {
      if (depth < MAX_GROUP_DEPTH) {
        const sub = sanitizeGroup(itemRec, depth + 1, `${id}-g${idx + 1}`)
        if (sub) items.push(sub)
      }
    } else if (itemRec.type === 'condition') {
      const cid =
        typeof itemRec.id === 'string' && itemRec.id.trim()
          ? itemRec.id.trim().slice(0, 64)
          : `${id}-c${idx + 1}`
      const op: Op =
        typeof itemRec.op === 'string' && OP_SET.has(itemRec.op as Op) ? (itemRec.op as Op) : '>'
      const left = sanitizeOperand(itemRec.left, { kind: 'price' })
      const right = sanitizeOperand(itemRec.right, { kind: 'sma', n: 200 })
      const cond: Condition = { id: cid, type: 'condition', left, op, right }
      if (typeof itemRec.days === 'number' && Number.isFinite(itemRec.days) && itemRec.days > 1) {
        cond.days = Math.min(MAX_WINDOW, Math.max(1, Math.round(itemRec.days)))
      }
      items.push(cond)
    }
  })
  const group: Group = { id, type: 'group', join, items }
  if (negate) group.negate = true
  return group
}

export function sanitizeBlocks(raw: unknown): BlockStrategy | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const rec = raw as Record<string, unknown>
  if (rec.version !== 1) return null
  const def = createDefaultBlockStrategy()
  const style: BlockStrategy['style'] =
    typeof rec.style === 'string' && STYLE_SET.has(rec.style as BlockStrategy['style'])
      ? (rec.style as BlockStrategy['style'])
      : 'rules'
  const enter = sanitizeGroup(rec.enter, 1, 'enter-root') ?? def.enter
  const exit = rec.exit ? sanitizeGroup(rec.exit, 1, 'exit-root') : null

  let short: BlockStrategy['short'] = null
  if (rec.short && typeof rec.short === 'object') {
    const sRec = rec.short as Record<string, unknown>
    const sEnter = sanitizeGroup(sRec.enter, 1, 'short-enter-root')
    if (sEnter) {
      short = {
        enter: sEnter,
        exit: sRec.exit ? sanitizeGroup(sRec.exit, 1, 'short-exit-root') : null,
      }
    }
  }

  const sizeRec = rec.size && typeof rec.size === 'object' ? (rec.size as Record<string, unknown>) : {}
  const sizeMethod: BlockStrategy['size']['method'] =
    typeof sizeRec.method === 'string' && SIZE_SET.has(sizeRec.method as BlockStrategy['size']['method'])
      ? (sizeRec.method as BlockStrategy['size']['method'])
      : 'slots'
  const sizeN =
    typeof sizeRec.n === 'number' && Number.isFinite(sizeRec.n)
      ? Math.min(MAX_WINDOW, Math.max(2, Math.round(sizeRec.n)))
      : 60

  let limit: BlockStrategy['limit'] = null
  if (rec.limit && typeof rec.limit === 'object') {
    const lRec = rec.limit as Record<string, unknown>
    const count =
      typeof lRec.count === 'number' && Number.isFinite(lRec.count)
        ? Math.min(50, Math.max(1, Math.round(lRec.count)))
        : 3
    limit = {
      count,
      by: lRec.by ? sanitizeOperand(lRec.by, { kind: 'roc', n: 63 }) : null,
    }
  }

  const rotRec =
    rec.rotation && typeof rec.rotation === 'object'
      ? (rec.rotation as Record<string, unknown>)
      : {}
  const rotation: BlockStrategy['rotation'] = {
    score: sanitizeOperand(rotRec.score, def.rotation.score),
    keep:
      typeof rotRec.keep === 'number' && Number.isFinite(rotRec.keep)
        ? Math.min(50, Math.max(1, Math.round(rotRec.keep)))
        : def.rotation.keep,
    order: rotRec.order === 'lowest' ? 'lowest' : 'highest',
    onlyIf: rotRec.onlyIf ? sanitizeGroup(rotRec.onlyIf, 1, 'rot-filter-root') : null,
  }

  const mixRec = rec.mix && typeof rec.mix === 'object' ? (rec.mix as Record<string, unknown>) : {}
  const mixMethod: BlockStrategy['mix']['method'] =
    typeof mixRec.method === 'string' && MIX_SET.has(mixRec.method as BlockStrategy['mix']['method'])
      ? (mixRec.method as BlockStrategy['mix']['method'])
      : def.mix.method
  const mix: BlockStrategy['mix'] = {
    method: mixMethod,
    n:
      typeof mixRec.n === 'number' && Number.isFinite(mixRec.n)
        ? Math.min(MAX_WINDOW, Math.max(2, Math.round(mixRec.n)))
        : def.mix.n,
    volatility:
      typeof mixRec.volatility === 'number' && Number.isFinite(mixRec.volatility)
        ? Math.min(5, Math.max(0.01, mixRec.volatility))
        : def.mix.volatility,
  }

  const rebalance: BlockStrategy['rebalance'] =
    typeof rec.rebalance === 'string' && REBALANCE_SET.has(rec.rebalance as BlockStrategy['rebalance'])
      ? (rec.rebalance as BlockStrategy['rebalance'])
      : 'monthly'

  const rebalanceDrift =
    typeof rec.rebalanceDrift === 'number' && Number.isFinite(rec.rebalanceDrift)
      ? Math.min(0.95, Math.max(0, rec.rebalanceDrift))
      : 0

  const stRec = rec.stops && typeof rec.stops === 'object' ? (rec.stops as Record<string, unknown>) : {}
  const clamp = (v: unknown, lo: number, hi: number, whole = false) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return 0
    const clamped = Math.min(hi, Math.max(lo, v))
    return whole ? Math.round(clamped) : clamped
  }
  const stops: BlockStrategy['stops'] = {
    loss: clamp(stRec.loss, 0, 0.95),
    trail: clamp(stRec.trail, 0, 0.95),
    gain: clamp(stRec.gain, 0, 99),
    days: clamp(stRec.days, 0, 100000, true),
  }

  return {
    version: 1,
    style,
    enter,
    exit,
    short,
    size: { method: sizeMethod, n: sizeN },
    limit,
    rotation,
    mix,
    rebalance,
    rebalanceDrift,
    stops,
  }
}

function describeOperand(op: Operand, peerKind?: OperandKind): string {
  const meta = OPERAND_META[op.kind]
  const tickerPrefix = meta.supportsTicker && op.ticker ? `${op.ticker} ` : ''
  const n = op.n ?? meta.defaultN ?? 1
  switch (op.kind) {
    case 'price':
      return tickerPrefix ? `${op.ticker} price` : 'price'
    case 'number':
      return peerKind && isPercentOperand(peerKind)
        ? fmtPct(op.value ?? 0)
        : fmtNum(op.value ?? 0)
    case 'sma':
      return `${tickerPrefix}${n}-bar average`
    case 'ema':
      return `${tickerPrefix}${n}-bar EMA`
    case 'highest':
      return `${tickerPrefix}prior ${n}-bar high`
    case 'lowest':
      return `${tickerPrefix}prior ${n}-bar low`
    case 'lag':
      return `${tickerPrefix}price ${n} bars ago`
    case 'roc':
      return `${tickerPrefix}${n}-bar return`
    case 'rsi':
      return `${tickerPrefix}${n}-bar RSI`
    case 'volatility':
      return `${tickerPrefix}${n}-bar volatility`
    case 'zscore':
      return `${tickerPrefix}${n}-bar z-score`
    case 'drawdown':
      return `${tickerPrefix}${n}-bar drawdown`
    case 'percentile':
      return `${tickerPrefix}${n}-bar percentile`
    case 'macd':
      return `${tickerPrefix}MACD`
    case 'macd_signal':
      return `${tickerPrefix}MACD signal (${n})`
    case 'bollinger_upper':
      return `${tickerPrefix}upper Bollinger band (${n}, ${fmtNum(op.value ?? 2)})`
    case 'bollinger_lower':
      return `${tickerPrefix}lower Bollinger band (${n}, ${fmtNum(op.value ?? 2)})`
    case 'slope':
      return `${tickerPrefix}${n}-bar trend slope`
    case 'rank_roc':
      return `${n}-bar return rank`
    case 'month':
      return 'calendar month'
    case 'weekday':
      return 'weekday'
  }
}

function describeGroup(group: Group): string {
  if (group.items.length === 0) return 'no conditions yet'
  const parts = group.items.map((item) => {
    if (item.type === 'group') {
      const inner = describeGroup(item)
      return item.items.length > 1 ? `(${inner})` : inner
    }
    const left = describeOperand(item.left, item.right.kind !== 'number' ? item.right.kind : undefined)
    const right = describeOperand(item.right, item.left.kind !== 'number' ? item.left.kind : undefined)
    const holdSuffix = item.days && item.days > 1 ? ` for ${item.days} bars in a row` : ''
    return `${left} ${OP_LABELS[item.op].prose} ${right}${holdSuffix}`
  })
  const joined = parts.join(group.join === 'any' ? ' or ' : ' and ')
  return group.negate ? `not (${joined})` : joined
}

function describeStops(stops: BlockStrategy['stops']): string {
  const parts: string[] = []
  if (stops.loss > 0) parts.push(`${fmtPct(stops.loss)} stop loss`)
  if (stops.trail > 0) parts.push(`${fmtPct(stops.trail)} trailing stop`)
  if (stops.gain > 0) parts.push(`${fmtPct(stops.gain)} take profit`)
  if (stops.days > 0) parts.push(`${stops.days}-bar max hold`)
  return parts.length > 0 ? ` Protections: ${parts.join(', ')}.` : ''
}

function describeRebalance(rebalance: BlockStrategy['rebalance'], drift?: number): string {
  if (rebalance === 'signal') return 'rebalanced when signals change'
  const driftText =
    drift && drift > 0 ? ` (only when a weight is off by ${Number((drift * 100).toFixed(1))} pts)` : ''
  return `rebalanced ${rebalance}${driftText}`
}

export function describeBlocks(strategy: BlockStrategy): string {
  const stopsText = describeStops(strategy.stops)
  if (strategy.style === 'rules') {
    const enterText = describeGroup(strategy.enter)
    const exitText =
      strategy.exit && strategy.exit.items.length > 0
        ? `; exit when ${describeGroup(strategy.exit)}`
        : ', and exit when that stops holding'
    const shortText =
      strategy.short && strategy.short.enter.items.length > 0
        ? ` Short when ${describeGroup(strategy.short.enter)}.`
        : ''
    const sizeText =
      strategy.size.method === 'slots'
        ? 'equal slots'
        : strategy.size.method === 'held'
          ? 'equal share across held assets'
          : `inverse ${strategy.size.n}-bar volatility`
    const limitText = strategy.limit ? `, up to ${strategy.limit.count} positions` : ''
    return `Enter when ${enterText}${exitText}.${shortText} Size by ${sizeText}${limitText}.${stopsText}`
  }

  if (strategy.style === 'rotation') {
    const dir = strategy.rotation.order === 'lowest' ? 'lowest' : 'highest'
    const score = describeOperand(strategy.rotation.score)
    const filter =
      strategy.rotation.onlyIf && strategy.rotation.onlyIf.items.length > 0
        ? `, only if ${describeGroup(strategy.rotation.onlyIf)}`
        : ''
    const reb = describeRebalance(strategy.rebalance, strategy.rebalanceDrift)
    return `Hold the ${strategy.rotation.keep} ${strategy.rotation.keep === 1 ? 'asset' : 'assets'} with the ${dir} ${score}${filter}, ${reb}.${stopsText}`
  }

  const mixText =
    strategy.mix.method === 'equal'
      ? 'equal weights'
      : strategy.mix.method === 'inverse_volatility'
        ? `inverse ${strategy.mix.n}-bar volatility weights`
        : `${fmtPct(strategy.mix.volatility)} volatility target (${strategy.mix.n}-bar volatility)`
  const reb = describeRebalance(strategy.rebalance, strategy.rebalanceDrift)
  return `Hold all selected assets with ${mixText}, ${reb}.${stopsText}`
}
