import type {
  CorrelationMatrixResponse,
  DiversificationResponse,
} from '../api/marketApi.ts'

export interface DiversificationSummary {
  hasValue: boolean
  primaryText: string
  subheadText: string
  detailText: string
  emptyText: string
}

function formatSignedCorrValue(value: number): string {
  const prefix = value > 0 ? '+' : ''
  return `${prefix}${value.toFixed(2)}`
}

export function summarizeDiversification(
  data: DiversificationResponse | null | undefined
): DiversificationSummary {
  if (!data) {
    return {
      hasValue: false,
      primaryText: '—',
      subheadText: '',
      detailText: '',
      emptyText: 'Diversification requires at least 2 price assets with overlap.',
    }
  }

  const nAssets = data.n_assets
  const hasAvg = typeof data.avg_corr === 'number' && Number.isFinite(data.avg_corr)
  const hasBets =
    typeof data.effective_bets === 'number' && Number.isFinite(data.effective_bets)

  if (nAssets < 2) {
    return {
      hasValue: false,
      primaryText: '—',
      subheadText: `${nAssets} price ${nAssets === 1 ? 'asset' : 'assets'}`,
      detailText: '',
      emptyText: 'Need at least 2 price-kind assets (rates and index levels excluded).',
    }
  }

  const subheadText = `${nAssets} price assets`

  if (hasBets) {
    const avgPart = hasAvg ? `Avg ρ = ${formatSignedCorrValue(data.avg_corr!)}` : 'Price-only matrix'
    return {
      hasValue: true,
      primaryText: `${data.effective_bets!.toFixed(2)} eff. bets`,
      subheadText,
      detailText: `${avgPart} · max ${nAssets}`,
      emptyText: '',
    }
  }

  if (hasAvg) {
    return {
      hasValue: true,
      primaryText: `Avg ρ = ${formatSignedCorrValue(data.avg_corr!)}`,
      subheadText,
      detailText: `Eff. bets n/a (${
        data.reason === 'too_few_observations'
          ? `too few common obs for ${nAssets} assets`
          : 'some pairs do not overlap'
      })`,
      emptyText: '',
    }
  }

  return {
    hasValue: false,
    primaryText: '—',
    subheadText,
    detailText: '',
    emptyText: 'Not enough common observations to estimate diversification.',
  }
}

export interface PairInsight {
  a: string
  b: string
  value: number
  observations: number
  currentCorr: number | null
  priorCorr: number | null
}

export interface MatrixInsights {
  strongestPositive: PairInsight | null
  mostNegative: PairInsight | null
  biggestChange: PairInsight | null
}

export function computeMatrixInsights(
  data: Pick<CorrelationMatrixResponse, 'tickers' | 'matrix' | 'changes' | 'observations'> | null | undefined
): MatrixInsights {
  const empty: MatrixInsights = {
    strongestPositive: null,
    mostNegative: null,
    biggestChange: null,
  }
  if (!data || !Array.isArray(data.tickers) || data.tickers.length < 2) {
    return empty
  }

  const present = data.tickers.filter((t) => Boolean(data.matrix?.[t]))
  let strongestPositive: PairInsight | null = null
  let mostNegative: PairInsight | null = null
  let biggestChange: PairInsight | null = null

  for (let i = 0; i < present.length; i += 1) {
    const a = present[i]
    for (let j = i + 1; j < present.length; j += 1) {
      const b = present[j]
      const rho = data.matrix[a]?.[b]
      const delta = data.changes?.[a]?.[b]
      const obs = data.observations?.[a]?.[b] ?? 0

      if (typeof rho === 'number' && Number.isFinite(rho)) {
        if (
          rho > 0 &&
          (!strongestPositive ||
            rho > strongestPositive.value ||
            (rho === strongestPositive.value && obs > strongestPositive.observations))
        ) {
          strongestPositive = {
            a,
            b,
            value: rho,
            observations: obs,
            currentCorr: rho,
            priorCorr:
              typeof delta === 'number' && Number.isFinite(delta) ? rho - delta : null,
          }
        }

        if (
          rho < 0 &&
          (!mostNegative ||
            rho < mostNegative.value ||
            (rho === mostNegative.value && obs > mostNegative.observations))
        ) {
          mostNegative = {
            a,
            b,
            value: rho,
            observations: obs,
            currentCorr: rho,
            priorCorr:
              typeof delta === 'number' && Number.isFinite(delta) ? rho - delta : null,
          }
        }
      }

      if (typeof delta === 'number' && Number.isFinite(delta) && delta !== 0) {
        const absDelta = Math.abs(delta)
        const bestAbs = biggestChange ? Math.abs(biggestChange.value) : -1
        if (
          !biggestChange ||
          absDelta > bestAbs ||
          (absDelta === bestAbs && obs > biggestChange.observations)
        ) {
          const currentCorr =
            typeof rho === 'number' && Number.isFinite(rho) ? rho : null
          biggestChange = {
            a,
            b,
            value: delta,
            observations: obs,
            currentCorr,
            priorCorr: currentCorr !== null ? currentCorr - delta : null,
          }
        }
      }
    }
  }

  return { strongestPositive, mostNegative, biggestChange }
}
