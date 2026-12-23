import { hasWeekendDates, isLowFrequencyDates } from './pairChart.ts'
import { isCsvTicker } from './presets.ts'

export interface CCFPoint {
  lag: number
  corr: number | null
}

export interface CCFBest {
  lag: number
  corr: number
  /** Corrected for every lag tried and robust to changing volatility. */
  significant: boolean
}

export interface CCFSummaryInput {
  n: number
  bound: number | null
  /** Bound corrected for every lag tried; necessary but not sufficient for significance. */
  threshold: number | null
  best: CCFBest | null
}

export type LagUnit = 'trading day' | 'day' | 'period'

export interface CCFLeadLagSummary {
  significant: boolean
  threshold: number | null
  sentence: string
}

const LOW_FREQ_TICKERS = new Set(['FRED:CPIAUCSL'])

function isCryptoTicker(ticker: string): boolean {
  return !isCsvTicker(ticker) && /-(USD|USDT|EUR|BTC)$/i.test(ticker)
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

  const { best, bound, threshold, n } = data
  const corrText = formatSignedCorr(best.corr)
  const absCorr = Math.abs(best.corr)

  if (threshold === null || !best.significant) {
    const thresholdText = threshold !== null ? `±${threshold.toFixed(3)}` : 'the multiple-lag threshold'
    const lagText = formatSignedLag(best.lag)
    if (threshold !== null && absCorr > threshold) {
      return {
        significant: false,
        threshold,
        sentence: `No clear lead/lag relationship between ${a} and ${b} (peak ρ = ${corrText} at lag ${lagText} is above the multiple-lag threshold ${thresholdText} but is not significant once changing volatility is allowed for, n = ${n}).`,
      }
    }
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
      sentence: `Historically, changes in ${a} were followed by changes in ${b} ${absLag} ${unitLabel} later (peak ρ = ${corrText}, ${direction}, above ${thresholdText} multiple-lag threshold, n = ${n}). One pair in isolation, not predictive.`,
    }
  }

  if (best.lag < 0) {
    return {
      significant: true,
      threshold,
      sentence: `Historically, changes in ${b} were followed by changes in ${a} ${absLag} ${unitLabel} later (peak ρ = ${corrText}, ${direction}, above ${thresholdText} multiple-lag threshold, n = ${n}). One pair in isolation, not predictive.`,
    }
  }

  return {
    significant: true,
    threshold,
    sentence: `${a} and ${b} move contemporaneously with no lead/lag offset (peak ρ = ${corrText} at lag 0, above ${thresholdText} multiple-lag threshold, n = ${n}).`,
  }
}
