import { isBaseCurrency } from './currency.ts'
import type { DatePreset, DatePresetMode, DateRange } from './dates.ts'
import {
  DATE_PRESETS,
  normalizeCustomRange,
  resolvePresetRange,
  todayIso,
} from './dates.ts'
import {
  DEFAULT_PORTFOLIO_BENCHMARK,
  formatWeightForUrl,
  hasCustomWeights,
  parseUrlWeightsParam,
  resolvePortfolioWeights,
} from './portfolio.ts'
import { canonicalTicker, sanitizeTickers, TICKER_RE } from './presets.ts'
import {
  DEFAULT_REGIME,
  DEFAULT_STRESS_BENCHMARK,
  isHeatmapRegime,
  type HeatmapRegime,
} from './stress.ts'
import { isRiskFreeChoice, type RiskFreeChoice } from './riskFree.ts'
import type { DashboardView } from './views.ts'
import { parseViewParam } from './views.ts'

export interface FocusPair {
  a: string
  b: string
}

export interface ParsedUrlState {
  hasParams: boolean
  selectedTickers?: string[]
  datePreset?: DatePresetMode
  customDateRange?: DateRange
  window?: number
  focusPair?: FocusPair | null
  activeView?: DashboardView
  portfolioWeights?: Record<string, number>
  /** Positional weights parsed from `w_p=` when `t=` is not present in the URL. */
  portfolioWeightsList?: number[]
  heatmapRegime?: HeatmapRegime
  stressBenchmark?: string
  portfolioBenchmark?: string
  /** Null is "as quoted". */
  baseCurrency?: string | null
  /** Null is a rate of 0. */
  riskFree?: RiskFreeChoice | null
}

export interface SerializableUrlState {
  selectedTickers: string[]
  datePreset: DatePresetMode
  dateRange: DateRange
  window: number
  focusPair: FocusPair | null
  activeView?: DashboardView
  portfolioWeights?: Record<string, number>
  heatmapRegime?: HeatmapRegime
  stressBenchmark?: string
  portfolioBenchmark?: string
  /** Null is "as quoted". */
  baseCurrency?: string | null
  /** Null is a rate of 0. */
  riskFree?: RiskFreeChoice | null
}

const VALID_MIN_WINDOW = 10
const VALID_MAX_WINDOW = 365

function isDatePreset(value: string): value is DatePreset {
  return (DATE_PRESETS as readonly string[]).includes(value)
}

export function parseUrlState(search: string, today: string = todayIso()): ParsedUrlState {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const result: ParsedUrlState = { hasParams: false }

  const rawTickers = params.get('t')
  if (rawTickers !== null) {
    result.hasParams = true
    result.selectedTickers = sanitizeTickers(rawTickers.split(','))
  }

  // Prefer relative `range=1Y` preset over absolute `start`/`end` when present and valid.
  const rawRange = params.get('range')?.trim().toUpperCase()
  const rawStart = params.get('start')
  const rawEnd = params.get('end')
  if (rawRange && isDatePreset(rawRange)) {
    result.hasParams = true
    result.datePreset = rawRange
    result.customDateRange = resolvePresetRange(rawRange, today)
  } else if (rawStart && rawEnd) {
    const custom = normalizeCustomRange(rawStart, rawEnd, today)
    if (custom) {
      result.hasParams = true
      result.datePreset = 'custom'
      result.customDateRange = custom
    }
  }

  const rawWindow = params.get('w')
  if (rawWindow !== null && /^\d+$/.test(rawWindow.trim())) {
    const parsedWindow = Number(rawWindow.trim())
    if (parsedWindow >= VALID_MIN_WINDOW && parsedWindow <= VALID_MAX_WINDOW) {
      result.hasParams = true
      result.window = parsedWindow
    }
  }

  const rawPair = params.get('pair')
  if (rawPair !== null) {
    result.hasParams = true
    const parts = rawPair
      .split(',')
      .map(canonicalTicker)
      .filter(Boolean)
    if (
      parts.length === 2 &&
      parts[0] !== parts[1] &&
      TICKER_RE.test(parts[0]) &&
      TICKER_RE.test(parts[1])
    ) {
      const allowed = result.selectedTickers
      if (!allowed || (allowed.includes(parts[0]) && allowed.includes(parts[1]))) {
        result.focusPair = { a: parts[0], b: parts[1] }
      } else {
        result.focusPair = null
      }
    } else {
      result.focusPair = null
    }
  } else if (result.selectedTickers !== undefined) {
    result.focusPair = null
  }

  const parsedView = parseViewParam(params.get('view'))
  if (parsedView !== undefined) {
    result.hasParams = true
    result.activeView = parsedView
  }

  const rawWeights = params.get('w_p')
  if (rawWeights !== null) {
    const parsedWeights = parseUrlWeightsParam(rawWeights)
    if (parsedWeights) {
      if (result.selectedTickers !== undefined) {
        if (parsedWeights.length === result.selectedTickers.length) {
          result.hasParams = true
          const mapped: Record<string, number> = {}
          for (let i = 0; i < result.selectedTickers.length; i += 1) {
            mapped[result.selectedTickers[i]] = parsedWeights[i]
          }
          result.portfolioWeights = mapped
        } else {
          result.portfolioWeights = {}
        }
      } else {
        result.hasParams = true
        result.portfolioWeightsList = parsedWeights
      }
    } else if (result.selectedTickers !== undefined) {
      result.portfolioWeights = {}
    }
  } else if (result.selectedTickers !== undefined) {
    result.portfolioWeights = {}
  }

  // A link with a basket describes the whole view, so what it leaves out is the default.
  const rawRegime = params.get('regime')
  if (isHeatmapRegime(rawRegime)) {
    result.hasParams = true
    result.heatmapRegime = rawRegime
  } else if (result.selectedTickers !== undefined) {
    result.heatmapRegime = DEFAULT_REGIME
  }

  const rawBenchmark = canonicalTicker(params.get('bench') ?? '')
  if (rawBenchmark && TICKER_RE.test(rawBenchmark)) {
    result.hasParams = true
    result.stressBenchmark = rawBenchmark
  } else if (result.selectedTickers !== undefined) {
    result.stressBenchmark = DEFAULT_STRESS_BENCHMARK
  }

  const rawPortfolioBenchmark = canonicalTicker(params.get('bench_p') ?? '')
  if (rawPortfolioBenchmark && TICKER_RE.test(rawPortfolioBenchmark)) {
    result.hasParams = true
    result.portfolioBenchmark = rawPortfolioBenchmark
  } else if (result.selectedTickers !== undefined) {
    result.portfolioBenchmark = DEFAULT_PORTFOLIO_BENCHMARK
  }

  const rawBase = params.get('cur')?.trim().toUpperCase()
  if (isBaseCurrency(rawBase)) {
    result.hasParams = true
    result.baseCurrency = rawBase
  } else if (result.selectedTickers !== undefined) {
    result.baseCurrency = null
  }

  const rawRiskFree = params.get('rf')?.trim().toLowerCase()
  if (isRiskFreeChoice(rawRiskFree)) {
    result.hasParams = true
    result.riskFree = rawRiskFree
  } else if (result.selectedTickers !== undefined) {
    result.riskFree = null
  }

  return result
}

export function serializeUrlState(state: SerializableUrlState): string {
  const parts: string[] = []
  if (state.selectedTickers.length > 0) {
    parts.push(`t=${state.selectedTickers.map(encodeURIComponent).join(',')}`)
  }
  if (state.datePreset !== 'custom') {
    parts.push(`range=${encodeURIComponent(state.datePreset)}`)
  } else {
    parts.push(`start=${encodeURIComponent(state.dateRange.start)}`)
    parts.push(`end=${encodeURIComponent(state.dateRange.end)}`)
  }
  parts.push(`w=${encodeURIComponent(String(state.window))}`)
  if (state.focusPair) {
    parts.push(
      `pair=${encodeURIComponent(state.focusPair.a)},${encodeURIComponent(state.focusPair.b)}`
    )
  }
  if (state.activeView !== undefined) {
    parts.push(`view=${encodeURIComponent(state.activeView)}`)
  }
  if (
    state.selectedTickers.length > 0 &&
    state.portfolioWeights &&
    hasCustomWeights(state.selectedTickers, state.portfolioWeights)
  ) {
    const resolved = resolvePortfolioWeights(state.selectedTickers, state.portfolioWeights)
    parts.push(`w_p=${resolved.map((v) => encodeURIComponent(formatWeightForUrl(v))).join(',')}`)
  }
  if (state.heatmapRegime && state.heatmapRegime !== DEFAULT_REGIME) {
    parts.push(`regime=${state.heatmapRegime}`)
  }
  if (state.stressBenchmark && state.stressBenchmark !== DEFAULT_STRESS_BENCHMARK) {
    parts.push(`bench=${encodeURIComponent(state.stressBenchmark)}`)
  }
  if (state.portfolioBenchmark && state.portfolioBenchmark !== DEFAULT_PORTFOLIO_BENCHMARK) {
    parts.push(`bench_p=${encodeURIComponent(state.portfolioBenchmark)}`)
  }
  if (state.baseCurrency) parts.push(`cur=${state.baseCurrency}`)
  if (state.riskFree) parts.push(`rf=${state.riskFree}`)
  return `?${parts.join('&')}`
}
