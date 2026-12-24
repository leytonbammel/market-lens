import type { ComparisonSeries } from '../../api/backtestApi.ts'
import type { RiskFreeRate } from '../../api/marketApi.ts'
import { formatFixed } from '../numbers.ts'
import { DASH, formatBacktestPct } from './results.ts'

function isFiniteNum(v: number | null | undefined): v is number {
  return v !== null && v !== undefined && Number.isFinite(v)
}

function describeCorrelationStrength(corr: number): string {
  const abs = Math.abs(corr)
  if (abs < 0.25) return 'moved mostly independently'
  if (corr >= 0.7) return 'moved closely together'
  if (corr > 0) return 'moved somewhat together'
  if (corr <= -0.7) return 'moved strongly in opposite directions'
  return 'moved somewhat in opposite directions'
}

export interface MovedWithDescription {
  betaText: string
  corrText: string
  summary: string
  isMissing: boolean
}

export function describeMovedWith(
  target: string,
  beta: number | null | undefined,
  correlation: number | null | undefined
): MovedWithDescription {
  if (!isFiniteNum(beta) || !isFiniteNum(correlation)) {
    return {
      betaText: DASH,
      corrText: DASH,
      summary: `Not enough overlapping trading days with movement to measure how closely the strategy moved with ${target} (short test or flat line).`,
      isMissing: true,
    }
  }
  const betaText = formatFixed(beta, 2)
  const corrText = formatFixed(correlation, 2)
  const corrWords = describeCorrelationStrength(correlation)
  return {
    betaText,
    corrText,
    summary: `A 1% day for ${target} was on average a ${betaText}% day here. Correlation ${corrText} (${corrWords}).`,
    isMissing: false,
  }
}

export type AlphaRangePosition = 'above' | 'below' | 'includes_zero' | 'missing'

export interface BeyondThatDescription {
  valueText: string
  rangeText: string
  summary: string
  position: AlphaRangePosition
  isMissing: boolean
}

export function describeBeyondThat(
  target: string,
  alpha: number | null | undefined,
  alphaLow: number | null | undefined,
  alphaHigh: number | null | undefined,
  riskFree: RiskFreeRate | null | undefined,
  hasBeta: boolean
): BeyondThatDescription {
  if (!isFiniteNum(alpha) || !isFiniteNum(alphaLow) || !isFiniteNum(alphaHigh)) {
    let reason: string
    if (riskFree && riskFree.rate === null) {
      reason = `Unavailable because risk-free quotes (${riskFree.ticker}) are missing for these dates.`
    } else if (!hasBeta) {
      reason = `Unavailable because there are not enough overlapping trading days with movement against ${target}.`
    } else {
      reason = 'Unavailable on a short test (needs at least 30 days of daily returns).'
    }
    return {
      valueText: DASH,
      rangeText: DASH,
      summary: reason,
      position: 'missing',
      isMissing: true,
    }
  }

  const valueText = `${formatBacktestPct(alpha, 1, true)} / yr`
  const lowPct = formatBacktestPct(alphaLow, 1, true)
  const highPct = formatBacktestPct(alphaHigh, 1, true)
  const rangeText = `${lowPct} to ${highPct}`

  let position: AlphaRangePosition
  let rangeSentence: string
  if (alphaLow > 0) {
    position = 'above'
    rangeSentence = 'The 95% range lies above 0%.'
  } else if (alphaHigh < 0) {
    position = 'below'
    rangeSentence = 'The 95% range lies below 0%.'
  } else {
    position = 'includes_zero'
    rangeSentence = 'Because the 95% range includes 0%, this cannot be told apart from chance.'
  }

  return {
    valueText,
    rangeText,
    summary: `Yearly return beyond moving with ${target}: ${formatBacktestPct(alpha, 1, true)} (95% range ${rangeText}). ${rangeSentence}`,
    position,
    isMissing: false,
  }
}

export interface AlphaIntervalLayout {
  zeroPct: number
  lowPct: number
  highPct: number
  pointPct: number
  lowLabelPct: number
  highLabelPct: number
}

/** Map [alphaLow, alphaHigh], alpha, and 0 onto a 0–100 horizontal scale centered on 0. */
export function computeAlphaIntervalLayout(
  alpha: number,
  alphaLow: number,
  alphaHigh: number
): AlphaIntervalLayout {
  const maxAbs = Math.max(Math.abs(alphaLow), Math.abs(alphaHigh), Math.abs(alpha), 0.02)
  const span = maxAbs * 1.15
  const toPct = (v: number) => Math.max(2, Math.min(98, 50 + (v / span) * 50))
  const rawLow = toPct(Math.min(alphaLow, alphaHigh))
  const rawHigh = toPct(Math.max(alphaLow, alphaHigh))
  const highPct = Math.max(rawHigh, rawLow + 1)

  // Keep end labels under their respective ends without overlapping at 390px.
  const MIN_EDGE = 9
  const MAX_EDGE = 91
  const MIN_GAP = 24
  let lowLabelPct = Math.max(MIN_EDGE, Math.min(MAX_EDGE, rawLow))
  let highLabelPct = Math.max(MIN_EDGE, Math.min(MAX_EDGE, highPct))
  if (highLabelPct - lowLabelPct < MIN_GAP) {
    const mid = (lowLabelPct + highLabelPct) / 2
    lowLabelPct = Math.max(MIN_EDGE, Math.min(MAX_EDGE - MIN_GAP, mid - MIN_GAP / 2))
    highLabelPct = Math.min(MAX_EDGE, lowLabelPct + MIN_GAP)
  }

  return {
    zeroPct: 50,
    lowPct: rawLow,
    highPct,
    pointPct: toPct(alpha),
    lowLabelPct,
    highLabelPct,
  }
}

export type SameRiskMode = 'cash_mix' | 'borrowed' | 'matched' | 'missing'

export interface SameRiskDescription {
  sameRiskText: string
  strategyText: string
  shareText: string
  summary: string
  mode: SameRiskMode
  isMissing: boolean
}

export function describeSameRisk(
  target: string,
  sameRiskReturn: number | null | undefined,
  sameRiskShare: number | null | undefined,
  strategyAnnReturn: number | null | undefined,
  riskFree: RiskFreeRate | null | undefined,
  hasBeta: boolean,
  hasAlpha: boolean
): SameRiskDescription {
  const strategyText = isFiniteNum(strategyAnnReturn)
    ? `${formatBacktestPct(strategyAnnReturn, 1, true)} / yr`
    : DASH

  if (!isFiniteNum(sameRiskReturn) || !isFiniteNum(sameRiskShare)) {
    let reason: string
    if (riskFree && riskFree.rate === null) {
      reason = `Unavailable because risk-free quotes (${riskFree.ticker}) are missing for these dates.`
    } else if (!hasBeta) {
      reason = `Unavailable because there are not enough overlapping trading days with movement against ${target}.`
    } else if (hasAlpha) {
      reason = `Unavailable because scaling ${target} up to this strategy's volatility would have wiped out the leveraged mix.`
    } else {
      reason = 'Unavailable on a short test (needs at least 30 days of daily returns).'
    }
    return {
      sameRiskText: DASH,
      strategyText,
      shareText: DASH,
      summary: reason,
      mode: 'missing',
      isMissing: true,
    }
  }

  const sameRiskText = `${formatBacktestPct(sameRiskReturn, 1, true)} / yr`
  const shareText = formatBacktestPct(sameRiskShare, 0, false)
  const stratCompare = isFiniteNum(strategyAnnReturn)
    ? `compared with ${formatBacktestPct(strategyAnnReturn, 1, true)}/yr for the strategy`
    : 'while the strategy yearly return is unavailable'
  const hasRf = Boolean(riskFree && isFiniteNum(riskFree.rate))

  if (sameRiskShare < 0.995) {
    const cashPct = formatBacktestPct(1 - sameRiskShare, 0, false)
    const cashNote = hasRf && riskFree ? ` earning ${riskFree.ticker}` : ''
    return {
      sameRiskText,
      strategyText,
      shareText,
      mode: 'cash_mix',
      isMissing: false,
      summary: `Mixing ${shareText} ${target} with ${cashPct} cash${cashNote} to match this strategy's volatility returned ${formatBacktestPct(sameRiskReturn, 1, true)}/yr, ${stratCompare}.`,
    }
  }

  if (sameRiskShare > 1.005) {
    const borrowedPct = formatBacktestPct(sameRiskShare - 1, 0, false)
    const borrowNote =
      hasRf && riskFree
        ? `borrowing at the risk-free rate (${riskFree.ticker})`
        : 'borrowing free (no risk-free rate set)'
    return {
      sameRiskText,
      strategyText,
      shareText,
      mode: 'borrowed',
      isMissing: false,
      summary: `Holding ${shareText} ${target} (${borrowedPct} with borrowed cash, ${borrowNote}) to match this strategy's volatility returned ${formatBacktestPct(sameRiskReturn, 1, true)}/yr, ${stratCompare}.`,
    }
  }

  return {
    sameRiskText,
    strategyText,
    shareText,
    mode: 'matched',
    isMissing: false,
    summary: `${target} had about the same volatility (${shareText} exposure) and returned ${formatBacktestPct(sameRiskReturn, 1, true)}/yr, ${stratCompare}.`,
  }
}

export interface CaptureDescription {
  upText: string
  downText: string
  summary: string
  isMissing: boolean
}

function describeUpClause(target: string, up: number): string {
  if (Math.abs(up) < 0.0005) {
    return `In months when ${target} rose, it stayed flat (0%)`
  }
  if (up < 0) {
    return `In months when ${target} rose, it moved the opposite way and fell ${formatBacktestPct(Math.abs(up), 0, false)} as much as ${target} rose`
  }
  if (up > 1) {
    return `In months when ${target} rose, it rose ${formatBacktestPct(up, 0, false)} as much as ${target}`
  }
  return `In months when ${target} rose, it made ${formatBacktestPct(up, 0, false)} of the rise`
}

function describeDownClause(target: string, down: number, standalone: boolean): string {
  const lead = standalone ? `In months when ${target} fell` : 'when it fell'
  if (Math.abs(down) < 0.0005) {
    return `${lead}, it stayed flat (0%)`
  }
  if (down < 0) {
    return `${lead}, it moved the opposite way and rose ${formatBacktestPct(Math.abs(down), 0, false)} as much as ${target} fell`
  }
  if (down > 1) {
    return `${lead}, it fell ${formatBacktestPct(down, 0, false)} as much as ${target}`
  }
  return `${lead}, it took ${formatBacktestPct(down, 0, false)} of the fall`
}

export function describeCapture(
  target: string,
  upCapture: number | null | undefined,
  downCapture: number | null | undefined
): CaptureDescription {
  const hasUp = isFiniteNum(upCapture)
  const hasDown = isFiniteNum(downCapture)

  const upText = hasUp ? formatBacktestPct(upCapture, 0, false) : DASH
  const downText = hasDown ? formatBacktestPct(downCapture, 0, false) : DASH

  if (!hasUp && !hasDown) {
    return {
      upText,
      downText,
      summary: `Unavailable (needs at least 6 rising months for up capture or 6 falling months for down capture, on a test of at least 30 days).`,
      isMissing: true,
    }
  }

  if (hasUp && hasDown) {
    return {
      upText,
      downText,
      summary: `${describeUpClause(target, upCapture)}; ${describeDownClause(target, downCapture, false)}.`,
      isMissing: false,
    }
  }

  if (hasUp) {
    return {
      upText,
      downText,
      summary: `${describeUpClause(target, upCapture)}; fewer than 6 falling months to measure down capture.`,
      isMissing: false,
    }
  }

  return {
    upText,
    downText,
    summary: `${describeDownClause(target, downCapture!, true)}; fewer than 6 rising months to measure up capture.`,
    isMissing: false,
  }
}

export interface MarketContributionView {
  target: string
  movedWith: MovedWithDescription
  beyondThat: BeyondThatDescription
  sameRisk: SameRiskDescription
  capture: CaptureDescription
  alphaLayout: AlphaIntervalLayout | null
}

export function buildMarketContribution(
  comparison: ComparisonSeries,
  targetLabel: string,
  strategyAnnReturn: number | null | undefined,
  riskFree: RiskFreeRate | null | undefined
): MarketContributionView {
  const hasBeta = isFiniteNum(comparison.beta)
  const hasAlpha =
    isFiniteNum(comparison.alpha) &&
    isFiniteNum(comparison.alpha_low) &&
    isFiniteNum(comparison.alpha_high)

  const movedWith = describeMovedWith(targetLabel, comparison.beta, comparison.correlation)
  const beyondThat = describeBeyondThat(
    targetLabel,
    comparison.alpha,
    comparison.alpha_low,
    comparison.alpha_high,
    riskFree,
    hasBeta
  )
  const sameRisk = describeSameRisk(
    targetLabel,
    comparison.same_risk_return,
    comparison.same_risk_share,
    strategyAnnReturn,
    riskFree,
    hasBeta,
    hasAlpha
  )
  const capture = describeCapture(targetLabel, comparison.up_capture, comparison.down_capture)
  const alphaLayout = hasAlpha
    ? computeAlphaIntervalLayout(
        comparison.alpha!,
        comparison.alpha_low!,
        comparison.alpha_high!
      )
    : null

  return {
    target: targetLabel,
    movedWith,
    beyondThat,
    sameRisk,
    capture,
    alphaLayout,
  }
}
