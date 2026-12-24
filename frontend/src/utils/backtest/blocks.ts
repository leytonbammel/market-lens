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
  | 'volume'
  | 'volume_sma'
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
  times?: number
  days?: number
  within?: true
}

export interface Group {
  id: string
  type: 'group'
  join: 'all' | 'any'
  negate?: boolean
  items: (Condition | Group)[]
}

export type StopUnit = 'pct' | 'vol'

export interface PairConfig {
  assetA: string
  assetB: string
  window: number
  entryZ: number
  exitZ: number
  legPct: number
}

export interface BlockStops {
  loss: number
  trail: number
  gain: number
  days: number
  lossUnit?: StopUnit
  lossWindow?: number
  trailUnit?: StopUnit
  trailWindow?: number
  gainUnit?: StopUnit
  gainWindow?: number
}

export interface BlockStrategy {
  version: 1
  style: 'rules' | 'rotation' | 'mix' | 'pair'
  enter: Group
  exit: Group | null
  short: { enter: Group; exit: Group | null } | null
  size: { method: 'slots' | 'held' | 'inverse_volatility'; n: number }
  limit: { count: number; by: Operand | null } | null
  rotation: { score: Operand; keep: number; order: 'highest' | 'lowest'; onlyIf: Group | null }
  mix: {
    method: 'equal' | 'inverse_volatility' | 'fixed_volatility' | 'own_weights'
    n: number
    volatility: number
    weights?: Record<string, number>
  }
  pair?: PairConfig
  rebalance: 'signal' | 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly'
  rebalanceDrift?: number
  stops: BlockStops
}

export type GroupSection = 'enter' | 'exit' | 'short_enter' | 'short_exit' | 'rotation_only_if'

export type BlockParamTarget =
  | { kind: 'operand_n'; section: GroupSection; conditionId: string; side: 'left' | 'right' }
  | { kind: 'operand_value'; section: GroupSection; conditionId: string; side: 'left' | 'right' }
  | { kind: 'condition_times'; section: GroupSection; conditionId: string }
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
  | { kind: 'mix_weight'; ticker: string }
  | { kind: 'pair_window' }
  | { kind: 'pair_entry_z' }
  | { kind: 'pair_exit_z' }
  | { kind: 'pair_leg_pct' }
  | { kind: 'rebalance_drift' }
  | { kind: 'stop_loss' }
  | { kind: 'stop_loss_window' }
  | { kind: 'stop_trail' }
  | { kind: 'stop_trail_window' }
  | { kind: 'stop_gain' }
  | { kind: 'stop_gain_window' }
  | { kind: 'stop_days' }

export interface CompiledBlocks {
  script: string
  paramMap: Record<string, BlockParamTarget>
}

export interface BlockValidationIssue {
  id: string
  message: string
}

export const MAX_TAKE_PROFIT = 50 // 5000% — consistent between UI, validator, and compiler
export const MIN_VOL_STOP_MULT = 0.5
export const MAX_VOL_STOP_MULT = 20
export const MIN_VOL_STOP_WINDOW = 5
export const MAX_VOL_STOP_WINDOW = 250
export const DEFAULT_VOL_STOP_WINDOW = 20
export const MIN_PAIR_EXIT_Z = 0.05
export const MIN_CONDITION_TIMES = 0.01
export const MAX_CONDITION_TIMES = 100

export function supportsConditionTimes(kind: OperandKind): boolean {
  return kind !== 'number' && kind !== 'month' && kind !== 'weekday'
}

export function defaultConditionTimes(kind: OperandKind): number {
  return kind === 'volume' || kind === 'volume_sma' ? 1.5 : 1.05
}

export function hasAnyStops(stops: BlockStops): boolean {
  return stops.loss > 0 || stops.trail > 0 || stops.gain > 0 || stops.days > 0
}

export const DEFAULT_PAIR_CONFIG: PairConfig = {
  assetA: 'SPY',
  assetB: 'QQQ',
  window: 120,
  entryZ: 1.5,
  exitZ: 0.2,
  legPct: 50,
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
const STYLE_SET = new Set<BlockStrategy['style']>(['rules', 'rotation', 'mix', 'pair'])
const SIZE_SET = new Set<BlockStrategy['size']['method']>(['slots', 'held', 'inverse_volatility'])
const MIX_SET = new Set<BlockStrategy['mix']['method']>([
  'equal',
  'inverse_volatility',
  'fixed_volatility',
  'own_weights',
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

/** Fixed range widened only when the value lies outside; never silently clamps value. */
function computeBounds(
  rawValue: number,
  fixedMin: number,
  fixedMax: number,
  step: number,
  hardMin: number | null,
  hardMax: number | null,
  whole: boolean
): ParamBounds {
  let value = Number.isFinite(rawValue) ? rawValue : fixedMin
  if (whole) value = Math.round(value)

  let min = Math.min(fixedMin, value)
  let max = Math.max(fixedMax, value)
  if (hardMin !== null) min = Math.max(hardMin, min)
  if (hardMax !== null) max = Math.min(hardMax, max)
  // Always ensure bounds contain the value even if value is out of hard bounds
  min = Math.min(min, value)
  max = Math.max(max, value)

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
  if (max <= min) max = min + cleanStep
  return { value, min, max, step: cleanStep }
}

const FIXED_WINDOW_BOUNDS: Partial<Record<OperandKind, [number, number, number]>> = {
  sma: [5, 300, 5],
  ema: [5, 300, 5],
  highest: [5, 250, 5],
  lowest: [5, 250, 5],
  lag: [1, 60, 1],
  roc: [5, 252, 5],
  rsi: [2, 50, 1],
  volatility: [10, 200, 5],
  zscore: [5, 120, 5],
  drawdown: [10, 252, 5],
  percentile: [20, 300, 10],
  macd_signal: [2, 30, 1],
  bollinger_upper: [5, 100, 5],
  bollinger_lower: [5, 100, 5],
  slope: [10, 252, 5],
  rank_roc: [5, 252, 5],
}

function windowBounds(n: number, minWindow: number, kind?: OperandKind): ParamBounds {
  const spec = kind ? FIXED_WINDOW_BOUNDS[kind] : undefined
  const fixedMin = Math.max(minWindow, spec ? spec[0] : minWindow)
  const fixedMax = Math.min(MAX_WINDOW, spec ? spec[1] : 252)
  const step = spec ? spec[2] : 1
  return computeBounds(n, fixedMin, fixedMax, step, minWindow, MAX_WINDOW, true)
}

function numberBounds(value: number, peerKind?: OperandKind): ParamBounds {
  if (peerKind === 'rsi') {
    const whole = Number.isInteger(value)
    return computeBounds(value, 10, 90, whole && value % 5 === 0 ? 5 : 1, 0, 100, whole)
  }
  if (peerKind === 'month') return computeBounds(value, 1, 12, 1, 1, 12, true)
  if (peerKind === 'weekday') return computeBounds(value, 0, 4, 1, 0, 4, true)
  if (peerKind === 'percentile') return computeBounds(value, 0, 1, 0.05, 0, 1, false)
  if (peerKind === 'rank_roc') return computeBounds(value, 1, 10, 1, 1, 50, true)
  if (peerKind === 'drawdown') return computeBounds(value, -0.5, 0, 0.01, -1, 0, false)
  if (peerKind === 'volatility') return computeBounds(value, 0.05, 0.6, 0.01, 0, 5, false)
  if (peerKind === 'roc' || peerKind === 'slope') {
    return computeBounds(value, -0.3, 0.5, 0.01, -1, 5, false)
  }
  if (peerKind === 'zscore') return computeBounds(value, -3, 3, 0.25, -10, 10, false)
  const whole = Number.isInteger(value) && Math.abs(value) >= 2
  return computeBounds(value, -10, 10, whole ? 1 : 0.1, null, null, whole)
}

function timesBounds(value: number): ParamBounds {
  const clean = Number.isFinite(value) ? Number(value.toFixed(6)) : 1
  let step = 0.1
  if (Math.abs(clean * 10 - Math.round(clean * 10)) > 1e-6) {
    if (Math.abs(clean * 20 - Math.round(clean * 20)) <= 1e-6) {
      step = 0.05
    } else {
      step = 0.01
    }
  }
  return computeBounds(clean, 0.5, 3, step, MIN_CONDITION_TIMES, MAX_CONDITION_TIMES, false)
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
  volume: 'vol',
  volume_sma: 'vol_avg',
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
    if (ticker === null || ticker === undefined) return 'close'
    const trimmed = ticker.trim()
    const canon = trimmed ? canonicalTicker(trimmed) : ''
    const existing = this.seriesVars.get(canon)
    if (existing) return existing
    const v = this.allocVar(`series_${canon || 'invalid'}`)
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
    const tickerTag =
      meta.supportsTicker && typeof operand.ticker === 'string' && operand.ticker.trim()
        ? `${canonicalTicker(operand.ticker)} `
        : ''

    if (operand.kind === 'price') return src
    if (operand.kind === 'volume') return 'volume'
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
      const label = peerKind
        ? `${labelPrefix} ${OPERAND_META[peerKind].shortLabel} level`
        : `${labelPrefix} level`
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
            windowBounds(nVal, meta.minWindow, operand.kind),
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
      case 'volume_sma':
        this.lines.push(`${v} = sma(volume, ${nExpr})`)
        break
      default:
        this.lines.push(`${v} = ${operand.kind}(${src}, ${nExpr})`)
        break
    }
    return v
  }

  compileConditionExpr(cond: Condition, section: GroupSection): string {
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

    let effectiveRight = rightExpr
    if (
      supportsConditionTimes(cond.right.kind) &&
      cond.times !== undefined &&
      Number.isFinite(cond.times) &&
      cond.times > 0 &&
      cond.times !== 1
    ) {
      const rightMeta = OPERAND_META[cond.right.kind]
      const rightTickerTag =
        rightMeta.supportsTicker &&
        typeof cond.right.ticker === 'string' &&
        cond.right.ticker.trim()
          ? `${canonicalTicker(cond.right.ticker)} `
          : ''
      const multVar = this.emitParam(
        `${secVar}_mult`,
        `${secLabel} ${rightTickerTag}${rightMeta.shortLabel} multiple`,
        timesBounds(cond.times),
        { kind: 'condition_times', section, conditionId: cond.id }
      )
      const needsParens =
        /[+\-*/\s]/.test(rightExpr) && !/^[a-zA-Z_][a-zA-Z0-9_]*\([^()]*\)$/.test(rightExpr)
      effectiveRight = `${multVar} * ${needsParens ? `(${rightExpr})` : rightExpr}`
    }

    let expr: string
    if (cond.op === 'crosses_above' || cond.op === 'crosses_below') {
      expr = `${cond.op}(${leftExpr}, ${effectiveRight})`
    } else {
      expr = `${leftExpr} ${cond.op} ${effectiveRight}`
    }

    if (cond.days && cond.days > 1) {
      const within = cond.within === true
      const daysVar = this.emitParam(
        `${secVar}_days`,
        within ? `${secLabel} recent bars` : `${secLabel} consecutive bars`,
        computeBounds(cond.days, 2, 30, 1, 1, MAX_WINDOW, true),
        { kind: 'condition_days', section, conditionId: cond.id }
      )
      expr = `${within ? 'any_in' : 'every'}(${expr}, ${daysVar})`
    }
    return expr
  }

  compileGroupExpr(group: Group, section: GroupSection, inlineSingle = false): string {
    const activeItems = group.items.filter(
      (item) => item.type === 'condition' || item.items.length > 0
    )
    if (activeItems.length === 0) return 'close > 0'

    // Single condition with no negation: return raw expression directly when allowed
    if (activeItems.length === 1 && activeItems[0].type === 'condition' && !group.negate) {
      const expr = this.compileConditionExpr(activeItems[0], section)
      if (inlineSingle && expr.length <= 72) return expr
      const v = this.allocVar(`${SECTION_VAR[section]}_rule`)
      this.lines.push(`${v} = ${expr}`)
      return v
    }

    const parts: string[] = []
    for (const item of activeItems) {
      if (item.type === 'condition') {
        const expr = this.compileConditionExpr(item, section)
        if (activeItems.length === 1 && inlineSingle && expr.length <= 66) {
          parts.push(expr)
        } else {
          const condVar = this.allocVar(`${SECTION_VAR[section]}_cond`)
          this.lines.push(`${condVar} = ${expr}`)
          parts.push(condVar)
        }
      } else {
        parts.push(this.compileGroupExpr(item, section, false))
      }
    }

    const joiner = group.join === 'any' ? ' or ' : ' and '
    let combined = parts.length === 1 ? parts[0] : parts.join(joiner)
    if (group.negate) {
      combined = parts.length === 1 && !parts[0].includes(' ') ? `not ${combined}` : `not (${combined})`
    }
    if (inlineSingle && combined.length <= 72) return combined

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

  emitCallWithGroup(fnName: string, group: Group, section: GroupSection): void {
    const expr = this.compileGroupExpr(group, section, true)
    const call = `${fnName}(${expr})`
    if (call.length <= 88) {
      this.lines.push(call)
    } else {
      const v = this.allocVar(`${SECTION_VAR[section]}_rule`)
      this.lines.push(`${v} = ${expr}`)
      this.lines.push(`${fnName}(${v})`)
    }
  }

  emitRebalance(strategy: BlockStrategy, defaultRebalance: BlockStrategy['rebalance']): void {
    const drift = strategy.rebalanceDrift ?? 0
    if (strategy.rebalance !== 'signal' && drift > 0) {
      const driftVar = this.emitParam(
        'rebalance_drift',
        'Rebalance drift',
        computeBounds(drift, 0.01, 0.25, 0.01, 0.005, 0.95, false),
        { kind: 'rebalance_drift' }
      )
      this.lines.push(`rebalance(${JSON.stringify(strategy.rebalance)}, ${driftVar})`)
    } else if (strategy.rebalance !== defaultRebalance) {
      this.lines.push(`rebalance(${JSON.stringify(strategy.rebalance)})`)
    }
  }

  emitStops(stops: BlockStrategy['stops']): void {
    const anyStop = stops.loss > 0 || stops.trail > 0 || stops.gain > 0 || stops.days > 0
    if (!anyStop) return
    this.lines.push('')
    this.lines.push('# Risk protections')
    if (stops.loss > 0) {
      if (stops.lossUnit === 'vol') {
        const mult = this.emitParam(
          'stop_loss_mult',
          'Stop loss (x vol)',
          computeBounds(stops.loss, MIN_VOL_STOP_MULT, MAX_VOL_STOP_MULT, 0.5, MIN_VOL_STOP_MULT, MAX_VOL_STOP_MULT, false),
          { kind: 'stop_loss' }
        )
        const win = this.emitParam(
          'stop_loss_days',
          'Stop loss vol days',
          computeBounds(stops.lossWindow ?? DEFAULT_VOL_STOP_WINDOW, MIN_VOL_STOP_WINDOW, MAX_VOL_STOP_WINDOW, 5, MIN_VOL_STOP_WINDOW, MAX_VOL_STOP_WINDOW, true),
          { kind: 'stop_loss_window' }
        )
        this.lines.push(`stop_loss(${mult} * stdev(returns(close), ${win}))`)
      } else {
        const v = this.emitParam(
          'stop_loss_pct',
          'Stop loss',
          computeBounds(stops.loss, 0.02, 0.3, 0.01, 0.005, 0.95, false),
          { kind: 'stop_loss' }
        )
        this.lines.push(`stop_loss(${v})`)
      }
    }
    if (stops.trail > 0) {
      if (stops.trailUnit === 'vol') {
        const mult = this.emitParam(
          'trailing_stop_mult',
          'Trailing stop (x vol)',
          computeBounds(stops.trail, MIN_VOL_STOP_MULT, MAX_VOL_STOP_MULT, 0.5, MIN_VOL_STOP_MULT, MAX_VOL_STOP_MULT, false),
          { kind: 'stop_trail' }
        )
        const win = this.emitParam(
          'trailing_stop_days',
          'Trailing stop vol days',
          computeBounds(stops.trailWindow ?? DEFAULT_VOL_STOP_WINDOW, MIN_VOL_STOP_WINDOW, MAX_VOL_STOP_WINDOW, 5, MIN_VOL_STOP_WINDOW, MAX_VOL_STOP_WINDOW, true),
          { kind: 'stop_trail_window' }
        )
        this.lines.push(`trailing_stop(${mult} * stdev(returns(close), ${win}))`)
      } else {
        const v = this.emitParam(
          'trailing_stop_pct',
          'Trailing stop',
          computeBounds(stops.trail, 0.02, 0.3, 0.01, 0.005, 0.95, false),
          { kind: 'stop_trail' }
        )
        this.lines.push(`trailing_stop(${v})`)
      }
    }
    if (stops.gain > 0) {
      if (stops.gainUnit === 'vol') {
        const mult = this.emitParam(
          'take_profit_mult',
          'Take profit (x vol)',
          computeBounds(stops.gain, MIN_VOL_STOP_MULT, MAX_VOL_STOP_MULT, 0.5, MIN_VOL_STOP_MULT, MAX_VOL_STOP_MULT, false),
          { kind: 'stop_gain' }
        )
        const win = this.emitParam(
          'take_profit_days',
          'Take profit vol days',
          computeBounds(stops.gainWindow ?? DEFAULT_VOL_STOP_WINDOW, MIN_VOL_STOP_WINDOW, MAX_VOL_STOP_WINDOW, 5, MIN_VOL_STOP_WINDOW, MAX_VOL_STOP_WINDOW, true),
          { kind: 'stop_gain_window' }
        )
        this.lines.push(`take_profit(${mult} * stdev(returns(close), ${win}))`)
      } else {
        const v = this.emitParam(
          'take_profit_pct',
          'Take profit',
          computeBounds(stops.gain, 0.05, 0.5, 0.01, 0.01, MAX_TAKE_PROFIT, false),
          { kind: 'stop_gain' }
        )
        this.lines.push(`take_profit(${v})`)
      }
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
    c.emitCallWithGroup('enter', strategy.enter, 'enter')

    if (strategy.exit && strategy.exit.items.length > 0) {
      c.lines.push('')
      c.lines.push('# Exit rules')
      c.emitCallWithGroup('exit', strategy.exit, 'exit')
    }

    if (strategy.short && strategy.short.enter.items.length > 0) {
      c.lines.push('')
      c.lines.push('# Short rules (requires Short positions enabled)')
      c.emitCallWithGroup('enter_short', strategy.short.enter, 'short_enter')
      if (strategy.short.exit && strategy.short.exit.items.length > 0) {
        c.emitCallWithGroup('exit_short', strategy.short.exit, 'short_exit')
      }
    }

    const needSizingComment =
      strategy.size.method !== 'slots' ||
      strategy.limit !== null ||
      strategy.rebalance !== 'signal' ||
      (strategy.rebalanceDrift ?? 0) > 0
    if (needSizingComment) {
      c.lines.push('')
      c.lines.push('# Position sizing & rebalance')
    }
    if (strategy.size.method === 'inverse_volatility') {
      const nVar = c.emitParam(
        'size_vol_days',
        'Sizing volatility days',
        windowBounds(strategy.size.n, 2, 'volatility'),
        { kind: 'size_n' }
      )
      c.lines.push(`allocate("inverse_volatility", ${nVar})`)
    } else if (strategy.size.method === 'held') {
      c.lines.push('allocate("held")')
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

    c.emitRebalance(strategy, 'signal')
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
      const filterVar = c.compileGroupExpr(strategy.rotation.onlyIf, 'rotation_only_if', false)
      c.lines.push(`target(where(${pickedVar} and ${filterVar}, 1, 0) / ${keepVar})`)
    } else {
      c.lines.push(`target(normalize(where(${pickedVar}, 1, 0)))`)
    }

    c.emitRebalance(strategy, 'monthly')
    c.emitStops(strategy.stops)
  } else if (strategy.style === 'pair') {
    const pair = strategy.pair ?? DEFAULT_PAIR_CONFIG
    const a = canonicalTicker(pair.assetA.trim()) || ''
    const b = canonicalTicker(pair.assetB.trim()) || ''
    const qa = JSON.stringify(a)
    const qb = JSON.stringify(b)
    c.lines.push('# Pair trade: hold one asset against another when their spread stretches')
    c.lines.push('# Requires "Short positions" enabled in Assumptions.')
    const winVar = c.emitParam(
      'lookback',
      'Spread days',
      computeBounds(pair.window, 30, 252, 10, 5, MAX_WINDOW, true),
      { kind: 'pair_window' }
    )
    const entryVar = c.emitParam(
      'entry_z',
      'Entry z-score',
      computeBounds(pair.entryZ, 0.5, 3, 0.25, 0.1, 10, false),
      { kind: 'pair_entry_z' }
    )
    const exitVar = c.emitParam(
      'exit_z',
      'Exit z-score',
      computeBounds(pair.exitZ, 0.1, 1, 0.1, MIN_PAIR_EXIT_Z, 10, false),
      { kind: 'pair_exit_z' }
    )
    const legPctVar = c.emitParam(
      'leg_pct',
      'Size per leg (%)',
      computeBounds(pair.legPct, 5, 100, 5, 1, 250, false),
      { kind: 'pair_leg_pct' }
    )
    c.lines.push(`z = zscore(log(series(${qa})) - log(series(${qb})), ${winVar})`)
    c.lines.push(`b_long = bars_since(z < -${entryVar})`)
    c.lines.push(`b_short = bars_since(z > ${entryVar})`)
    c.lines.push(`b_exit = bars_since(abs(z) < ${exitVar})`)
    c.lines.push('long_age = where(known(b_long), b_long, 1000000)')
    c.lines.push('short_age = where(known(b_short), b_short, 1000000)')
    c.lines.push('exit_age = where(known(b_exit), b_exit, 1000000)')
    c.lines.push('long_a = known(b_long) and (long_age < exit_age) and (long_age < short_age)')
    c.lines.push('short_a = known(b_short) and (short_age < exit_age) and (short_age < long_age)')
    c.lines.push('side_a = where(long_a, 1, where(short_a, -1, 0))')
    c.lines.push(`leg = ${legPctVar} / 100`)
    c.lines.push(`leg_a = where(is_asset(${qa}), side_a * leg, 0)`)
    c.lines.push(`leg_b = where(is_asset(${qb}), -side_a * leg, 0)`)
    c.lines.push('target(leg_a + leg_b)')
    c.lines.push('rebalance("daily")')
  } else {
    c.lines.push('# Fixed mix: hold every asset with chosen weights')
    if (strategy.mix.method === 'equal') {
      c.lines.push('target(normalize(where(known(close), 1, 0)))')
    } else if (strategy.mix.method === 'inverse_volatility') {
      const nVar = c.emitParam(
        'vol_days',
        'Volatility days',
        windowBounds(strategy.mix.n, 2, 'volatility'),
        { kind: 'mix_n' }
      )
      c.lines.push(`vol = volatility(close, ${nVar})`)
      c.lines.push('inv_vol = where(vol > 0, 1 / vol, 0)')
      c.lines.push('target(normalize(inv_vol))')
    } else if (strategy.mix.method === 'own_weights') {
      const entries = Object.entries(strategy.mix.weights ?? {}).filter(
        ([ticker, val]) => ticker.trim().length > 0 && Number.isFinite(val)
      )
      if (entries.length === 0) {
        c.lines.push('target(normalize(where(known(close), 1, 0)))')
      } else {
        const vars: Array<{ ticker: string; varName: string }> = []
        for (const [ticker, pct] of entries) {
          const canon = canonicalTicker(ticker)
          const safeVar = `w_${canon.replace(/[^A-Za-z0-9]/g, '_').toLowerCase()}`
          const varName = c.emitParam(
            safeVar,
            `${canon} weight (%)`,
            computeBounds(pct, 0, 100, 5, 0, 500, false),
            { kind: 'mix_weight', ticker: canon }
          )
          vars.push({ ticker: canon, varName })
        }
        let expr = '0'
        for (let i = vars.length - 1; i >= 0; i -= 1) {
          expr = `where(is_asset(${JSON.stringify(vars[i].ticker)}), ${vars[i].varName} / 100, ${expr})`
        }
        c.lines.push(`target(${expr})`)
      }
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
        windowBounds(strategy.mix.n, 2, 'volatility'),
        { kind: 'mix_n' }
      )
      c.lines.push(`vol = volatility(close, ${nVar})`)
      c.lines.push(`scale = clip(where(vol > 0, ${targetVolVar} / vol, 0), 0, 1)`)
      c.lines.push('target(normalize(where(known(close), 1, 0)) * scale)')
    }

    c.emitRebalance(strategy, 'monthly')
    c.emitStops(strategy.stops)
  }

  return { script: c.lines.join('\n'), paramMap: c.paramMap }
}

export function compileBlocks(strategy: BlockStrategy): string {
  return compileBlocksWithMap(strategy).script
}

function findConditionInGroup(group: Group, conditionId: string): Condition | null {
  for (const item of group.items) {
    if (item.type === 'condition') {
      if (item.id === conditionId) return item
    } else {
      const found = findConditionInGroup(item, conditionId)
      if (found) return found
    }
  }
  return null
}

function getSectionGroup(strategy: BlockStrategy, section: GroupSection): Group | null {
  switch (section) {
    case 'enter':
      return strategy.enter
    case 'exit':
      return strategy.exit
    case 'short_enter':
      return strategy.short?.enter ?? null
    case 'short_exit':
      return strategy.short?.exit ?? null
    case 'rotation_only_if':
      return strategy.rotation.onlyIf
  }
}

export function isPercentBlockParam(strategy: BlockStrategy, target: BlockParamTarget): boolean {
  switch (target.kind) {
    case 'mix_volatility':
    case 'rebalance_drift':
      return true
    case 'stop_loss':
      return (strategy.stops.lossUnit ?? 'pct') === 'pct'
    case 'stop_trail':
      return (strategy.stops.trailUnit ?? 'pct') === 'pct'
    case 'stop_gain':
      return (strategy.stops.gainUnit ?? 'pct') === 'pct'
    case 'operand_value': {
      const grp = getSectionGroup(strategy, target.section)
      const cond = grp ? findConditionInGroup(grp, target.conditionId) : null
      if (!cond) return false
      const own = cond[target.side]
      if (own.kind !== 'number') return false
      const peer = cond[target.side === 'left' ? 'right' : 'left']
      return isPercentOperand(peer.kind)
    }
    default:
      return false
  }
}

export function getBlockParamValue(
  strategy: BlockStrategy,
  target: BlockParamTarget
): number | undefined {
  switch (target.kind) {
    case 'operand_n':
    case 'operand_value': {
      const grp = getSectionGroup(strategy, target.section)
      const cond = grp ? findConditionInGroup(grp, target.conditionId) : null
      if (!cond) return undefined
      return target.kind === 'operand_n' ? cond[target.side].n : cond[target.side].value
    }
    case 'condition_times': {
      const grp = getSectionGroup(strategy, target.section)
      const cond = grp ? findConditionInGroup(grp, target.conditionId) : null
      return cond?.times
    }
    case 'condition_days': {
      const grp = getSectionGroup(strategy, target.section)
      const cond = grp ? findConditionInGroup(grp, target.conditionId) : null
      return cond?.days
    }
    case 'size_n':
      return strategy.size.n
    case 'limit_count':
      return strategy.limit?.count
    case 'limit_by_n':
      return strategy.limit?.by?.n
    case 'limit_by_value':
      return strategy.limit?.by?.value
    case 'rotation_score_n':
      return strategy.rotation.score.n
    case 'rotation_score_value':
      return strategy.rotation.score.value
    case 'rotation_keep':
      return strategy.rotation.keep
    case 'mix_n':
      return strategy.mix.n
    case 'mix_volatility':
      return strategy.mix.volatility
    case 'mix_weight':
      return strategy.mix.weights?.[target.ticker]
    case 'pair_window':
      return (strategy.pair ?? DEFAULT_PAIR_CONFIG).window
    case 'pair_entry_z':
      return (strategy.pair ?? DEFAULT_PAIR_CONFIG).entryZ
    case 'pair_exit_z':
      return (strategy.pair ?? DEFAULT_PAIR_CONFIG).exitZ
    case 'pair_leg_pct':
      return (strategy.pair ?? DEFAULT_PAIR_CONFIG).legPct
    case 'rebalance_drift':
      return strategy.rebalanceDrift
    case 'stop_loss':
      return strategy.stops.loss
    case 'stop_loss_window':
      return strategy.stops.lossWindow ?? DEFAULT_VOL_STOP_WINDOW
    case 'stop_trail':
      return strategy.stops.trail
    case 'stop_trail_window':
      return strategy.stops.trailWindow ?? DEFAULT_VOL_STOP_WINDOW
    case 'stop_gain':
      return strategy.stops.gain
    case 'stop_gain_window':
      return strategy.stops.gainWindow ?? DEFAULT_VOL_STOP_WINDOW
    case 'stop_days':
      return strategy.stops.days
  }
}

export function extractBlockParamValues(strategy: BlockStrategy): Record<string, number> {
  const { paramMap } = compileBlocksWithMap(strategy)
  const out: Record<string, number> = {}
  for (const [name, target] of Object.entries(paramMap)) {
    const val = getBlockParamValue(strategy, target)
    if (val !== undefined && Number.isFinite(val)) out[name] = val
  }
  return out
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
    case 'condition_times':
      return updateSectionGroup(strategy, target.section, (g) =>
        updateGroupCondition(g, target.conditionId, (c) => ({
          ...c,
          times: value,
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
    case 'mix_weight':
      return {
        ...strategy,
        mix: {
          ...strategy.mix,
          weights: { ...(strategy.mix.weights ?? {}), [target.ticker]: value },
        },
      }
    case 'pair_window':
      return {
        ...strategy,
        pair: { ...(strategy.pair ?? DEFAULT_PAIR_CONFIG), window: Math.round(value) },
      }
    case 'pair_entry_z':
      return {
        ...strategy,
        pair: { ...(strategy.pair ?? DEFAULT_PAIR_CONFIG), entryZ: value },
      }
    case 'pair_exit_z':
      return {
        ...strategy,
        pair: { ...(strategy.pair ?? DEFAULT_PAIR_CONFIG), exitZ: value },
      }
    case 'pair_leg_pct':
      return {
        ...strategy,
        pair: { ...(strategy.pair ?? DEFAULT_PAIR_CONFIG), legPct: value },
      }
    case 'rebalance_drift':
      return { ...strategy, rebalanceDrift: value }
    case 'stop_loss':
      return { ...strategy, stops: { ...strategy.stops, loss: value } }
    case 'stop_loss_window':
      return { ...strategy, stops: { ...strategy.stops, lossWindow: Math.round(value) } }
    case 'stop_trail':
      return { ...strategy, stops: { ...strategy.stops, trail: value } }
    case 'stop_trail_window':
      return { ...strategy, stops: { ...strategy.stops, trailWindow: Math.round(value) } }
    case 'stop_gain':
      return { ...strategy, stops: { ...strategy.stops, gain: value } }
    case 'stop_gain_window':
      return { ...strategy, stops: { ...strategy.stops, gainWindow: Math.round(value) } }
    case 'stop_days':
      return { ...strategy, stops: { ...strategy.stops, days: Math.max(0, Math.round(value)) } }
  }
}

export function validateBlocks(
  strategy: BlockStrategy,
  selectedTickers?: readonly string[]
): BlockValidationIssue[] {
  const issues: BlockValidationIssue[] = []
  const tickers = new Set<string>()

  const checkOperand = (
    id: string,
    operand: Operand,
    requirePerAsset = false,
    peerKind?: OperandKind
  ) => {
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
      const v = operand.value
      if (v === undefined || !Number.isFinite(v)) {
        issues.push({ id, message: 'Enter a valid number.' })
      } else if (peerKind === 'drawdown' && (v > 0 || v < -1)) {
        issues.push({
          id,
          message: 'Drawdown level must be between -100% and 0% (e.g. -10% is 10% below peak).',
        })
      } else if (peerKind === 'percentile' && (v < 0 || v > 1)) {
        issues.push({ id, message: 'Percentile level must be between 0% and 100%.' })
      } else if (peerKind === 'month' && (!Number.isInteger(v) || v < 1 || v > 12)) {
        issues.push({ id, message: 'Calendar month must be a whole number from 1 to 12.' })
      } else if (peerKind === 'weekday' && (!Number.isInteger(v) || v < 0 || v > 4)) {
        issues.push({ id, message: 'Weekday must be a whole number from 0 (Monday) to 4 (Friday).' })
      } else if (peerKind === 'rsi' && (v < 0 || v > 100)) {
        issues.push({ id, message: 'RSI level must be between 0 and 100.' })
      } else if (peerKind === 'volatility' && (v < 0 || v > 5)) {
        issues.push({ id, message: 'Volatility level must be between 0% and 500%.' })
      } else if (peerKind === 'rank_roc' && (!Number.isInteger(v) || v < 1 || v > 50)) {
        issues.push({ id, message: 'Return rank must be a whole number from 1 to 50.' })
      }
    } else if (operand.kind === 'bollinger_upper' || operand.kind === 'bollinger_lower') {
      if (operand.value === undefined || !Number.isFinite(operand.value) || operand.value <= 0) {
        issues.push({ id, message: 'Bollinger width must be above 0.' })
      }
    }
    if (typeof operand.ticker === 'string') {
      const trimmed = operand.ticker.trim()
      if (!meta.supportsTicker) {
        if (trimmed) issues.push({ id, message: `${meta.label} cannot use another series.` })
      } else if (!trimmed) {
        issues.push({ id, message: 'Enter a ticker symbol (e.g. SPY or FRED:T10Y2Y).' })
      } else {
        const canon = canonicalTicker(trimmed)
        if (!TICKER_RE.test(canon)) {
          issues.push({ id, message: `"${trimmed}" is not a valid ticker symbol.` })
        } else {
          tickers.add(canon)
        }
      }
    }
    if (requirePerAsset) {
      if (!meta.canRank || typeof operand.ticker === 'string') {
        issues.push({
          id,
          message:
            'Ranking requires a per-asset indicator (not a number, rank, calendar value, or external series).',
        })
      }
    }
  }

  const checkGroup = (group: Group, depth: number) => {
    if (depth > MAX_GROUP_DEPTH) {
      issues.push({
        id: group.id,
        message: `Groups can be nested at most ${MAX_GROUP_DEPTH} levels deep.`,
      })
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
        checkOperand(item.id, item.left, false, item.right.kind !== 'number' ? item.right.kind : undefined)
        checkOperand(item.id, item.right, false, item.left.kind !== 'number' ? item.left.kind : undefined)
        if (item.times !== undefined) {
          if (!supportsConditionTimes(item.right.kind)) {
            issues.push({
              id: item.id,
              message: `Multiple cannot be used with ${OPERAND_META[item.right.kind].label.toLowerCase()}.`,
            })
          } else if (
            !Number.isFinite(item.times) ||
            item.times < MIN_CONDITION_TIMES ||
            item.times > MAX_CONDITION_TIMES
          ) {
            issues.push({
              id: item.id,
              message: `Multiple must be between ${MIN_CONDITION_TIMES} and ${MAX_CONDITION_TIMES}.`,
            })
          }
        }
        if (item.days !== undefined) {
          if (
            !Number.isFinite(item.days) ||
            !Number.isInteger(item.days) ||
            item.days < 1 ||
            item.days > MAX_WINDOW
          ) {
            issues.push({
              id: item.id,
              message: `${item.within ? 'Recent bars' : 'Consecutive bars'} must be a whole number from 1 to ${MAX_WINDOW}.`,
            })
          }
        }
        if (item.within !== undefined && (item.within !== true || !(item.days && item.days > 1))) {
          issues.push({
            id: item.id,
            message: 'Recent bars option requires more than 1 bar.',
          })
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
        issues.push({
          id: 'size',
          message: `Sizing volatility bars must be between 2 and ${MAX_WINDOW}.`,
        })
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
  } else if (strategy.style === 'pair') {
    const pair = strategy.pair
    if (!pair) {
      issues.push({ id: 'pair', message: 'Choose two assets for the pair strategy.' })
    } else {
      const rawA = pair.assetA.trim()
      const rawB = pair.assetB.trim()
      const canonA = rawA ? canonicalTicker(rawA) : ''
      const canonB = rawB ? canonicalTicker(rawB) : ''
      if (!canonA || !TICKER_RE.test(canonA)) {
        issues.push({ id: 'pair', message: 'Choose a valid ticker for Asset A.' })
      } else {
        tickers.add(canonA)
      }
      if (!canonB || !TICKER_RE.test(canonB)) {
        issues.push({ id: 'pair', message: 'Choose a valid ticker for Asset B.' })
      } else {
        tickers.add(canonB)
      }
      if (canonA && canonB && canonA === canonB) {
        issues.push({ id: 'pair', message: 'Asset A and Asset B must be two different assets.' })
      }
      if (selectedTickers !== undefined) {
        if (selectedTickers.length < 2) {
          issues.push({
            id: 'pair',
            message: 'Pair mode needs at least two selected assets above.',
          })
        } else if (canonA && canonB && TICKER_RE.test(canonA) && TICKER_RE.test(canonB)) {
          const selectedSet = new Set(selectedTickers.map((t) => canonicalTicker(t)))
          const hasA = selectedSet.has(canonA)
          const hasB = selectedSet.has(canonB)
          if (!hasA && !hasB) {
            issues.push({
              id: 'pair',
              message: `Pair assets ${canonA} and ${canonB} are not currently selected above. Select them or pick two selected assets.`,
            })
          } else if (!hasA) {
            issues.push({
              id: 'pair',
              message: `Pair asset ${canonA} is no longer selected above. Select ${canonA} or pick another asset.`,
            })
          } else if (!hasB) {
            issues.push({
              id: 'pair',
              message: `Pair asset ${canonB} is no longer selected above. Select ${canonB} or pick another asset.`,
            })
          }
        }
      }
      if (
        !Number.isFinite(pair.window) ||
        !Number.isInteger(pair.window) ||
        pair.window < 5 ||
        pair.window > MAX_WINDOW
      ) {
        issues.push({
          id: 'pair',
          message: `Spread window must be a whole number from 5 to ${MAX_WINDOW} bars.`,
        })
      }
      if (!Number.isFinite(pair.entryZ) || pair.entryZ <= 0 || pair.entryZ > 10) {
        issues.push({ id: 'pair', message: 'Entry z-score must be above 0 and at most 10.' })
      }
      if (!Number.isFinite(pair.exitZ) || pair.exitZ <= 0 || pair.exitZ > 10) {
        issues.push({ id: 'pair', message: 'Exit z-score must be above 0 and at most 10.' })
      } else if (Number.isFinite(pair.entryZ) && pair.exitZ >= pair.entryZ) {
        issues.push({ id: 'pair', message: 'Exit z-score must be below the entry z-score.' })
      }
      if (!Number.isFinite(pair.legPct) || pair.legPct < 1 || pair.legPct > 250) {
        issues.push({ id: 'pair', message: 'Size per leg must be between 1% and 250%.' })
      }
    }
  } else {
    if (strategy.mix.method === 'inverse_volatility' || strategy.mix.method === 'fixed_volatility') {
      if (!Number.isInteger(strategy.mix.n) || strategy.mix.n < 2 || strategy.mix.n > MAX_WINDOW) {
        issues.push({ id: 'mix', message: `Volatility bars must be between 2 and ${MAX_WINDOW}.` })
      }
    }
    if (strategy.mix.method === 'fixed_volatility') {
      if (!Number.isFinite(strategy.mix.volatility) || strategy.mix.volatility <= 0 || strategy.mix.volatility > 5) {
        issues.push({ id: 'mix', message: 'Target volatility must be between 1% and 500%.' })
      }
    }
    if (strategy.mix.method === 'own_weights') {
      const weights = strategy.mix.weights ?? {}
      const entries = Object.entries(weights)
      if (entries.length === 0) {
        issues.push({ id: 'mix', message: 'Set at least one asset weight for Own weights.' })
      } else {
        for (const [ticker, val] of entries) {
          if (!Number.isFinite(val) || val < 0 || val > 500) {
            issues.push({ id: 'mix', message: `${ticker} weight must be between 0% and 500%.` })
          }
        }
      }
    }
  }

  const drift = strategy.rebalanceDrift ?? 0
  if (!Number.isFinite(drift) || drift < 0 || drift >= 1) {
    issues.push({
      id: 'rebalance',
      message: 'Rebalance drift must be between 0 and 99 percentage points.',
    })
  }

  const { loss, trail, gain, days, lossUnit, lossWindow, trailUnit, trailWindow, gainUnit, gainWindow } =
    strategy.stops
  const checkStop = (
    label: string,
    val: number,
    unit: StopUnit | undefined,
    win: number | undefined,
    pctMax: number,
    pctMaxLabel: string
  ) => {
    if (!Number.isFinite(val) || val < 0) {
      issues.push({ id: 'stops', message: `${label} cannot be negative.` })
      return
    }
    if (val === 0) return
    if (unit === 'vol') {
      if (val < MIN_VOL_STOP_MULT || val > MAX_VOL_STOP_MULT) {
        issues.push({
          id: 'stops',
          message: `${label} multiple must be between ${MIN_VOL_STOP_MULT} and ${MAX_VOL_STOP_MULT}.`,
        })
      }
      const w = win ?? DEFAULT_VOL_STOP_WINDOW
      if (!Number.isFinite(w) || !Number.isInteger(w) || w < MIN_VOL_STOP_WINDOW || w > MAX_VOL_STOP_WINDOW) {
        issues.push({
          id: 'stops',
          message: `${label} volatility window must be a whole number from ${MIN_VOL_STOP_WINDOW} to ${MAX_VOL_STOP_WINDOW} bars.`,
        })
      }
    } else if (val >= pctMax && pctMax === 1) {
      issues.push({ id: 'stops', message: `${label} must be between 0% and ${pctMaxLabel}.` })
    } else if (val > pctMax) {
      issues.push({ id: 'stops', message: `${label} must be between 0% and ${pctMaxLabel}.` })
    }
  }
  if (strategy.style !== 'pair') {
    checkStop('Stop loss', loss, lossUnit, lossWindow, 1, '99%')
    checkStop('Trailing stop', trail, trailUnit, trailWindow, 1, '99%')
    checkStop('Take profit', gain, gainUnit, gainWindow, MAX_TAKE_PROFIT, `${MAX_TAKE_PROFIT * 100}%`)
    if (!Number.isFinite(days) || !Number.isInteger(days) || days < 0 || days > 100000) {
      issues.push({ id: 'stops', message: 'Max hold days must be a whole number from 0 to 100,000.' })
    }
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
    const n =
      typeof rec.n === 'number' && Number.isFinite(rec.n)
        ? Math.round(rec.n)
        : (meta.defaultN ?? meta.minWindow)
    out.n = Math.min(MAX_WINDOW, Math.max(meta.minWindow, n))
  }
  if (meta.hasValue) {
    const val =
      typeof rec.value === 'number' && Number.isFinite(rec.value)
        ? rec.value
        : (meta.defaultValue ?? 0)
    out.value =
      kind === 'bollinger_upper' || kind === 'bollinger_lower' ? Math.max(0.1, Math.abs(val)) : val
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
      if (
        supportsConditionTimes(right.kind) &&
        typeof itemRec.times === 'number' &&
        Number.isFinite(itemRec.times) &&
        itemRec.times >= MIN_CONDITION_TIMES &&
        itemRec.times <= MAX_CONDITION_TIMES &&
        itemRec.times !== 1
      ) {
        cond.times = Number(itemRec.times.toFixed(6))
      }
      if (typeof itemRec.days === 'number' && Number.isFinite(itemRec.days) && itemRec.days > 1) {
        cond.days = Math.min(MAX_WINDOW, Math.max(1, Math.round(itemRec.days)))
        if (itemRec.within === true) {
          cond.within = true
        }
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
    const by = lRec.by ? sanitizeOperand(lRec.by, { kind: 'roc', n: 63 }) : null
    limit = {
      count,
      by: by && OPERAND_META[by.kind].canRank ? by : null,
    }
  }

  const rotRec =
    rec.rotation && typeof rec.rotation === 'object'
      ? (rec.rotation as Record<string, unknown>)
      : {}
  const rawScore = sanitizeOperand(rotRec.score, def.rotation.score)
  const rotation: BlockStrategy['rotation'] = {
    score: OPERAND_META[rawScore.kind].canRank ? rawScore : { ...def.rotation.score },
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
  const rawWeights =
    mixRec.weights && typeof mixRec.weights === 'object' && !Array.isArray(mixRec.weights)
      ? (mixRec.weights as Record<string, unknown>)
      : {}
  const cleanWeights: Record<string, number> = {}
  for (const [k, v] of Object.entries(rawWeights)) {
    const canon = canonicalTicker(k)
    if (canon && TICKER_RE.test(canon) && typeof v === 'number' && Number.isFinite(v)) {
      cleanWeights[canon] = Math.min(500, Math.max(0, v))
    }
  }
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
    weights: cleanWeights,
  }

  let pair: PairConfig = { ...DEFAULT_PAIR_CONFIG }
  if (rec.pair && typeof rec.pair === 'object' && !Array.isArray(rec.pair)) {
    const pRec = rec.pair as Record<string, unknown>
    const rawA = typeof pRec.assetA === 'string' ? pRec.assetA.trim() : ''
    const rawB = typeof pRec.assetB === 'string' ? pRec.assetB.trim() : ''
    const canonA = rawA ? canonicalTicker(rawA) : ''
    const canonB = rawB ? canonicalTicker(rawB) : ''
    const validA = Boolean(canonA && TICKER_RE.test(canonA))
    const validB = Boolean(canonB && TICKER_RE.test(canonB))
    // Reject untrusted/invalid ticker syntax, but preserve well-formed unrunnable drafts (e.g. A === B)
    if (style === 'pair' && ((rawA && !validA) || (rawB && !validB) || (!rawA && !rawB))) {
      return null
    }
    const windowVal =
      typeof pRec.window === 'number' && Number.isFinite(pRec.window)
        ? Math.min(MAX_WINDOW, Math.max(5, Math.round(pRec.window)))
        : DEFAULT_PAIR_CONFIG.window
    const entryZ =
      typeof pRec.entryZ === 'number' && Number.isFinite(pRec.entryZ)
        ? Math.min(10, Math.max(0.1, pRec.entryZ))
        : DEFAULT_PAIR_CONFIG.entryZ
    const rawExitZ =
      typeof pRec.exitZ === 'number' && Number.isFinite(pRec.exitZ)
        ? Math.min(10, Math.max(MIN_PAIR_EXIT_Z, pRec.exitZ))
        : DEFAULT_PAIR_CONFIG.exitZ
    const exitZ =
      rawExitZ >= entryZ
        ? Math.max(MIN_PAIR_EXIT_Z, Number((entryZ - 0.1).toFixed(2)))
        : rawExitZ
    const legPct =
      typeof pRec.legPct === 'number' && Number.isFinite(pRec.legPct)
        ? Math.min(250, Math.max(1, pRec.legPct))
        : DEFAULT_PAIR_CONFIG.legPct
    pair = {
      assetA: validA ? canonA : style === 'pair' ? '' : DEFAULT_PAIR_CONFIG.assetA,
      assetB: validB ? canonB : style === 'pair' ? '' : DEFAULT_PAIR_CONFIG.assetB,
      window: windowVal,
      entryZ,
      exitZ,
      legPct,
    }
  } else if (style === 'pair') {
    return null
  }

  const rebalance: BlockStrategy['rebalance'] =
    typeof rec.rebalance === 'string' && REBALANCE_SET.has(rec.rebalance as BlockStrategy['rebalance'])
      ? (rec.rebalance as BlockStrategy['rebalance'])
      : style === 'rules'
        ? 'signal'
        : style === 'pair'
          ? 'daily'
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
  const sanitizeStopField = (
    rawVal: unknown,
    rawUnit: unknown,
    rawWin: unknown,
    pctHi: number
  ): { val: number; unit?: StopUnit; win?: number } => {
    if (rawUnit === 'vol') {
      const val =
        typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 0
          ? Math.min(MAX_VOL_STOP_MULT, Math.max(MIN_VOL_STOP_MULT, rawVal))
          : 0
      const win =
        typeof rawWin === 'number' && Number.isFinite(rawWin)
          ? Math.min(MAX_VOL_STOP_WINDOW, Math.max(MIN_VOL_STOP_WINDOW, Math.round(rawWin)))
          : DEFAULT_VOL_STOP_WINDOW
      return { val, unit: 'vol', win }
    }
    return { val: clamp(rawVal, 0, pctHi) }
  }
  const lossS = sanitizeStopField(stRec.loss, stRec.lossUnit, stRec.lossWindow, 0.95)
  const trailS = sanitizeStopField(stRec.trail, stRec.trailUnit, stRec.trailWindow, 0.95)
  const gainS = sanitizeStopField(stRec.gain, stRec.gainUnit, stRec.gainWindow, MAX_TAKE_PROFIT)
  const stops: BlockStrategy['stops'] = {
    loss: lossS.val,
    trail: trailS.val,
    gain: gainS.val,
    days: clamp(stRec.days, 0, 100000, true),
    ...(lossS.unit ? { lossUnit: lossS.unit, lossWindow: lossS.win } : {}),
    ...(trailS.unit ? { trailUnit: trailS.unit, trailWindow: trailS.win } : {}),
    ...(gainS.unit ? { gainUnit: gainS.unit, gainWindow: gainS.win } : {}),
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
    pair,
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
    case 'volume':
      return 'volume'
    case 'volume_sma':
      return `${n}-bar average volume`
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
    const rightBase = describeOperand(item.right, item.left.kind !== 'number' ? item.left.kind : undefined)
    const right =
      supportsConditionTimes(item.right.kind) &&
      item.times !== undefined &&
      Number.isFinite(item.times) &&
      item.times > 0 &&
      item.times !== 1
        ? `${fmtNum(item.times)} × ${rightBase}`
        : rightBase
    const holdSuffix =
      item.days && item.days > 1
        ? item.within
          ? ` on any of the last ${item.days} bars`
          : ` for ${item.days} bars in a row`
        : ''
    return `${left} ${OP_LABELS[item.op].prose} ${right}${holdSuffix}`
  })
  const joined = parts.join(group.join === 'any' ? ' or ' : ' and ')
  if (!group.negate) return joined
  return group.join === 'any' ? `none of (${joined})` : `not (${joined})`
}

function describeStops(stops: BlockStrategy['stops']): string {
  const parts: string[] = []
  if (stops.loss > 0) {
    parts.push(
      stops.lossUnit === 'vol'
        ? `${fmtNum(stops.loss)}× ${stops.lossWindow ?? DEFAULT_VOL_STOP_WINDOW}-bar daily volatility stop loss`
        : `${fmtPct(stops.loss)} stop loss`
    )
  }
  if (stops.trail > 0) {
    parts.push(
      stops.trailUnit === 'vol'
        ? `${fmtNum(stops.trail)}× ${stops.trailWindow ?? DEFAULT_VOL_STOP_WINDOW}-bar daily volatility trailing stop`
        : `${fmtPct(stops.trail)} trailing stop`
    )
  }
  if (stops.gain > 0) {
    parts.push(
      stops.gainUnit === 'vol'
        ? `${fmtNum(stops.gain)}× ${stops.gainWindow ?? DEFAULT_VOL_STOP_WINDOW}-bar daily volatility take profit`
        : `${fmtPct(stops.gain)} take profit`
    )
  }
  if (stops.days > 0) parts.push(`${stops.days}-bar max hold`)
  return parts.length > 0 ? ` Protections: ${parts.join(', ')}.` : ''
}

function describeRebalance(rebalance: BlockStrategy['rebalance'], drift?: number): string {
  if (rebalance === 'signal') return 'rebalanced when signals change'
  const driftText =
    drift && drift > 0
      ? ` (only when a weight is off by ${Number((drift * 100).toFixed(1))} pts)`
      : ''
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
    let shortText = ''
    if (strategy.short && strategy.short.enter.items.length > 0) {
      const sExit =
        strategy.short.exit && strategy.short.exit.items.length > 0
          ? `; exit short when ${describeGroup(strategy.short.exit)}`
          : ', and exit short when that stops holding'
      shortText = ` Short when ${describeGroup(strategy.short.enter)}${sExit}.`
    }
    const sizeText =
      strategy.size.method === 'slots'
        ? 'equal slots'
        : strategy.size.method === 'held'
          ? 'equal share across held assets'
          : `inverse ${strategy.size.n}-bar volatility`
    const limitText = strategy.limit
      ? `, up to ${strategy.limit.count} positions${
          strategy.limit.by ? ` (highest ${describeOperand(strategy.limit.by)})` : ''
        }`
      : ''
    const rebText =
      strategy.rebalance !== 'signal' || (strategy.rebalanceDrift ?? 0) > 0
        ? `, ${describeRebalance(strategy.rebalance, strategy.rebalanceDrift)}`
        : ''
    return `Enter when ${enterText}${exitText}.${shortText} Size by ${sizeText}${limitText}${rebText}.${stopsText}`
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

  if (strategy.style === 'pair') {
    const pair = strategy.pair ?? DEFAULT_PAIR_CONFIG
    const a = canonicalTicker(pair.assetA.trim()) || 'Asset A'
    const b = canonicalTicker(pair.assetB.trim()) || 'Asset B'
    return `Pair ${a} against ${b} over ${pair.window} bars (${fmtNum(pair.legPct)}% per leg): when z-score is below -${fmtNum(pair.entryZ)}, hold ${a} long and ${b} short; when z-score is above ${fmtNum(pair.entryZ)}, hold ${b} long and ${a} short; exit when |z-score| is below ${fmtNum(pair.exitZ)}.`
  }

  const mixText =
    strategy.mix.method === 'equal'
      ? 'equal weights'
      : strategy.mix.method === 'inverse_volatility'
        ? `inverse ${strategy.mix.n}-bar volatility weights`
        : strategy.mix.method === 'own_weights'
          ? `custom weights (${Object.entries(strategy.mix.weights ?? {})
              .map(([t, w]) => `${t} ${fmtNum(w)}%`)
              .join(', ') || 'none set'})`
          : `${fmtPct(strategy.mix.volatility)} volatility target (${strategy.mix.n}-bar volatility)`
  const reb = describeRebalance(strategy.rebalance, strategy.rebalanceDrift)
  return `Hold all selected assets with ${mixText}, ${reb}.${stopsText}`
}
