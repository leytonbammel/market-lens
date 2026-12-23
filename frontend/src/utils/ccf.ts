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

export interface CCFLeadLagSummary {
  significant: boolean
  sentence: string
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
  data: CCFSummaryInput | null | undefined
): CCFLeadLagSummary {
  if (!data || data.n === 0 || !data.best) {
    return {
      significant: false,
      sentence: `Not enough overlapping observations to estimate a lead/lag relationship between ${a} and ${b}.`,
    }
  }

  const { best, bound, n } = data
  const corrText = formatSignedCorr(best.corr)

  if (bound === null || Math.abs(best.corr) < bound) {
    const boundText = bound !== null ? `±${bound.toFixed(3)}` : 'the significance threshold'
    return {
      significant: false,
      sentence: `No clear lead/lag relationship between ${a} and ${b} (peak ρ = ${corrText} at lag ${formatSignedLag(best.lag)} is within ${boundText}, n = ${n}).`,
    }
  }

  const boundText = `±${bound.toFixed(3)}`
  const absLag = Math.abs(best.lag)
  const unit = absLag === 1 ? 'period' : 'periods'
  const direction = best.corr >= 0 ? 'positively' : 'inversely'

  if (best.lag > 0) {
    return {
      significant: true,
      sentence: `${a} leads ${b} by ${absLag} ${unit}, moving ${direction} (peak ρ = ${corrText} vs ${boundText} bound, n = ${n}).`,
    }
  }

  if (best.lag < 0) {
    return {
      significant: true,
      sentence: `${b} leads ${a} by ${absLag} ${unit}, moving ${direction} (peak ρ = ${corrText} vs ${boundText} bound, n = ${n}).`,
    }
  }

  return {
    significant: true,
    sentence: `${a} and ${b} move contemporaneously with no lead/lag offset (peak ρ = ${corrText} at lag 0 vs ${boundText} bound, n = ${n}).`,
  }
}
