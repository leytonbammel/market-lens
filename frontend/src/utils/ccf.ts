import { hasWeekendDates, isLowFrequencyDates } from './pairChart.ts'

export interface CCFPoint {
  lag: number
  corr: number | null
}

export interface CCFBest {
  lag: number
  corr: number
}

export interface CCFSummaryInput {
  n: number
  bound: number | null
  best: CCFBest | null
}

export type LagUnit = 'trading day' | 'day' | 'period'

export interface CCFLeadLagSummary {
  significant: boolean
  threshold: number | null
  sentence: string
}

// Roughly Bonferroni-adjusted across ~61 lags (alpha=0.05 / 61 -> z ~= 3.3).
export const LEAD_LAG_Z = 3.3

const LOW_FREQ_TICKERS = new Set(['FRED:CPIAUCSL'])

export function leadLagThreshold(n: number): number | null {
  if (!Number.isFinite(n) || n <= 0) return null
  return LEAD_LAG_Z / Math.sqrt(n)
}

function isCryptoTicker(ticker: string): boolean {
  return /-(USD|USDT|EUR|BTC)$/i.test(ticker)
}

export function inferLagUnit(a: string, b: string, dates?: string[]): LagUnit {
  if (LOW_FREQ_TICKERS.has(a) || LOW_FREQ_TICKERS.has(b)) {
    return 'period'
  }
  if (dates && dates.length >= 3 && isLowFrequencyDates(dates)) {
    return 'period'
  }
  if (
    (dates && dates.length >= 2 && hasWeekendDates(dates)) ||
    (isCryptoTicker(a) && isCryptoTicker(b))
  ) {
    return 'day'
  }
  return 'trading day'
}

function pluralizeUnit(unit: LagUnit, count: number): string {
  return count === 1 ? unit : `${unit}s`
}

function formatSignedCorr(value: number): string {
  const formatted = value.toFixed(3)
  return value > 0 ? `+${formatted}` : formatted
}

function formatSignedLag(lag: number): string {
  return lag > 0 ? `+${lag}` : String(lag)
}

export function describeCCFLeadLag(
  a: string,
  b: string,
  data: CCFSummaryInput | null | undefined,
  unit: LagUnit = 'trading day'
): CCFLeadLagSummary {
  if (!data || data.n === 0 || !data.best) {
    return {
      significant: false,
      threshold: null,
      sentence: `Not enough overlapping observations to estimate a lead/lag relationship between ${a} and ${b}.`,
    }
  }

  const { best, bound, n } = data
  const threshold = leadLagThreshold(n)
  const corrText = formatSignedCorr(best.corr)
  const absCorr = Math.abs(best.corr)

  if (threshold === null || absCorr <= threshold) {
    const thresholdText = threshold !== null ? `±${threshold.toFixed(3)}` : 'the multiple-lag threshold'
    const lagText = formatSignedLag(best.lag)
    if (bound !== null && absCorr >= bound) {
      return {
        significant: false,
        threshold,
        sentence: `No clear lead/lag relationship between ${a} and ${b} (weak peak ρ = ${corrText} at lag ${lagText} exceeds the single-lag 95% line but stays within the multiple-lag threshold ${thresholdText}, n = ${n}).`,
      }
    }
    const boundText = bound !== null ? `±${bound.toFixed(3)}` : thresholdText
    return {
      significant: false,
      threshold,
      sentence: `No clear lead/lag relationship between ${a} and ${b} (weak peak ρ = ${corrText} at lag ${lagText} falls within ${boundText}, n = ${n}).`,
    }
  }

  const thresholdText = `±${threshold.toFixed(3)}`
  const absLag = Math.abs(best.lag)
  const unitLabel = pluralizeUnit(unit, absLag)
  const direction = best.corr >= 0 ? 'positively' : 'inversely'

  if (best.lag > 0) {
    return {
      significant: true,
      threshold,
      sentence: `${a} leads ${b} by ${absLag} ${unitLabel}, moving ${direction} (peak ρ = ${corrText}, above ${thresholdText} multiple-lag threshold, n = ${n}).`,
    }
  }

  if (best.lag < 0) {
    return {
      significant: true,
      threshold,
      sentence: `${b} leads ${a} by ${absLag} ${unitLabel}, moving ${direction} (peak ρ = ${corrText}, above ${thresholdText} multiple-lag threshold, n = ${n}).`,
    }
  }

  return {
    significant: true,
    threshold,
    sentence: `${a} and ${b} move contemporaneously with no lead/lag offset (peak ρ = ${corrText} at lag 0, above ${thresholdText} multiple-lag threshold, n = ${n}).`,
  }
}
