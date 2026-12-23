import { describe, expect, it } from 'vitest'
import type { StressCorrelationsResponse } from '../src/api/marketApi.ts'
import {
  computeStressDiffMatrix,
  formatStressDefinition,
  formatStressDirectionLabel,
  formatStressExclusionReason,
  formatStressReason,
  formatStressThreshold,
  getStressActiveValues,
  getStressBenchmarkOptions,
  getStressBenchmarkToLoad,
  getStressBenchmarkProblem,
  getStressPending,
  isHeatmapRegime,
  getStressCsvCorner,
  getStressOrderedTickers,
  getStressRegimeTitle,
} from '../src/utils/stress.ts'

function sampleStressResponse(
  overrides: Partial<StressCorrelationsResponse> = {}
): StressCorrelationsResponse {
  return {
    benchmark: 'SPY',
    benchmark_kind: 'price',
    benchmark_first: '2024-01-02',
    benchmark_last: '2025-12-31',
    stress_direction: 'fall',
    threshold: -0.0125,
    n_stress: 50,
    n_calm: 450,
    tickers: ['SPY', 'GLD', 'TLT'],
    excluded: [],
    stress: {
      SPY: { SPY: 1, GLD: 0.1, TLT: -0.2 },
      GLD: { SPY: 0.1, GLD: 1, TLT: null },
      TLT: { SPY: -0.2, GLD: null, TLT: 1 },
    },
    calm: {
      SPY: { SPY: 1, GLD: 0.25, TLT: 0.15 },
      GLD: { SPY: 0.25, GLD: 1, TLT: 0.05 },
      TLT: { SPY: 0.15, GLD: 0.05, TLT: 1 },
    },
    observations: {
      stress: {
        SPY: { SPY: 50, GLD: 48, TLT: 50 },
        GLD: { SPY: 48, GLD: 48, TLT: 12 },
        TLT: { SPY: 50, GLD: 12, TLT: 50 },
      },
      calm: {
        SPY: { SPY: 450, GLD: 440, TLT: 450 },
        GLD: { SPY: 440, GLD: 440, TLT: 440 },
        TLT: { SPY: 450, GLD: 440, TLT: 450 },
      },
    },
    reason: null,
    note: 'Splitting days by the benchmark shifts correlations by itself.',
    ...overrides,
  }
}

describe('stress correlation utilities', () => {
  it('computes Stress - Calm difference matrix and preserves nulls on sparse pairs', () => {
    const data = sampleStressResponse()
    const diff = computeStressDiffMatrix(data.tickers, data.stress, data.calm)
    expect(diff.SPY.SPY).toBe(0)
    expect(diff.SPY.GLD).toBe(-0.15)
    expect(diff.SPY.TLT).toBe(-0.35)
    expect(diff.GLD.TLT).toBeNull()

    expect(getStressActiveValues(data, 'stress').SPY.GLD).toBe(0.1)
    expect(getStressActiveValues(data, 'calm').SPY.GLD).toBe(0.25)
    expect(getStressActiveValues(data, 'stress_diff').SPY.GLD).toBe(-0.15)
  })

  it('returns empty active values and empty ordered tickers when matrices are null', () => {
    const empty = sampleStressResponse({
      stress: null,
      calm: null,
      observations: null,
      reason: 'too_few_stress_days',
      n_stress: 12,
    })
    expect(getStressActiveValues(empty, 'stress')).toEqual({})
    expect(getStressOrderedTickers(empty, ['TLT', 'SPY', 'GLD'], true)).toEqual([])
  })

  it('orders stress tickers using matrix cluster order when clustered is enabled', () => {
    const data = sampleStressResponse()
    expect(getStressOrderedTickers(data, ['TLT', 'GLD', 'SPY'], true)).toEqual([
      'TLT',
      'GLD',
      'SPY',
    ])
    expect(getStressOrderedTickers(data, ['TLT', 'GLD', 'SPY'], false)).toEqual([
      'SPY',
      'GLD',
      'TLT',
    ])
  })

  it('labels stress direction accurately from stress_direction and formats price vs rate thresholds', () => {
    expect(formatStressDirectionLabel('fall')).toContain('falls')
    expect(formatStressDirectionLabel('rise')).toContain('rises')

    expect(formatStressThreshold(-0.0125, 'fall', 'price')).toBe('≤ -1.25% log return')
    expect(formatStressThreshold(0.082, 'rise', 'price')).toBe('≥ +8.20% log return')
    expect(formatStressThreshold(0.185, 'rise', 'rate')).toBe('≥ +0.185 level change')
    expect(formatStressThreshold(-0.09, 'fall', 'rate')).toBe('≤ -0.090 level change')
    expect(formatStressThreshold(null, 'fall', 'price')).toBeNull()

    const vixDef = formatStressDefinition(
      sampleStressResponse({
        benchmark: '^VIX',
        benchmark_kind: 'price',
        stress_direction: 'rise',
        threshold: 0.095,
        n_stress: 25,
        n_calm: 225,
      })
    )
    expect(vixDef).toContain('^VIX')
    expect(vixDef).toContain('rises')
    expect(vixDef).toContain('≥ +9.50% log return')
    expect(vixDef).toContain('25 stress / 225 calm')

    const hySpreadDef = formatStressDefinition(
      sampleStressResponse({
        benchmark: 'FRED:BAMLH0A0HYM2',
        benchmark_kind: 'rate',
        stress_direction: 'rise',
        threshold: 0.14,
        n_stress: 30,
        n_calm: 270,
      })
    )
    expect(hySpreadDef).toContain('rises')
    expect(hySpreadDef).toContain('level change')
  })

  it('gives the dates the benchmark data really covers', () => {
    expect(formatStressDefinition(sampleStressResponse())).toContain('data 2024-01-02 to 2025-12-31')
    expect(
      formatStressDefinition(sampleStressResponse({ benchmark_first: null, benchmark_last: null }))
    ).not.toContain('data ')
  })

  it('loads the benchmark only when a split is shown and the basket does not load it', () => {
    const basket = ['XLK', 'XLF']
    expect(getStressBenchmarkToLoad('stress', basket, 'SPY')).toBe('SPY')
    expect(getStressBenchmarkToLoad('stress_diff', basket, '^VIX')).toBe('^VIX')
    expect(getStressBenchmarkToLoad('all', basket, 'SPY')).toBeNull()
    expect(getStressBenchmarkToLoad('stress', ['SPY', 'XLF'], 'SPY')).toBeNull()
    expect(getStressBenchmarkToLoad('stress', basket, 'CSV:fund')).toBeNull()
    expect(getStressBenchmarkToLoad('stress', ['XLK'], 'SPY')).toBeNull() // no matrix to split
  })

  it('knows when an empty split is only waiting for data', () => {
    const empty = (reason: StressCorrelationsResponse['reason']) =>
      sampleStressResponse({ reason, stress: null, calm: null, observations: null })
    expect(getStressPending(empty('benchmark_no_data'), ['SPY', 'GLD'])).toEqual(['SPY'])
    expect(getStressPending(empty('too_few_stress_days'), ['SPY'])).toEqual(['SPY'])
    expect(getStressPending(empty('benchmark_no_data'), ['GLD'])).toEqual([])
    expect(getStressPending(empty('benchmark_low_frequency'), ['SPY'])).toEqual([])
    expect(getStressPending(sampleStressResponse(), ['SPY'])).toEqual([])
    const one = sampleStressResponse({ tickers: ['GLD'], excluded: [{ ticker: 'TLT', reason: 'no_data' }] })
    expect(getStressPending(one, ['TLT'])).toEqual(['TLT'])
    expect(getStressPending(one, [])).toEqual([])
  })

  it('reports a benchmark that failed to load, which has no chip of its own', () => {
    const status = (state: 'ok' | 'error' | 'no_data', detail: string | null) => ({
      state,
      detail,
      jobId: null,
      startedAt: 0,
    })
    expect(getStressBenchmarkProblem('SPY', status('error', 'Yahoo is down.'))).toBe(
      'SPY failed to load: Yahoo is down.'
    )
    expect(getStressBenchmarkProblem('SPY', status('no_data', null))).toMatch(/SPY.*no data/i)
    expect(getStressBenchmarkProblem('SPY', status('ok', null))).toBeNull()
    expect(getStressBenchmarkProblem('SPY', undefined)).toBeNull()
  })

  it('explains a missing benchmark without asking to add it to the basket', () => {
    expect(formatStressReason('benchmark_no_data', 'SPY', 0)).not.toContain('basket')
    expect(formatStressReason('benchmark_no_data', 'CSV:fund', 0)).toMatch(/import/i)
  })

  it('validates stored and shared regimes', () => {
    expect(['all', 'stress', 'calm', 'stress_diff'].every(isHeatmapRegime)).toBe(true)
    expect(isHeatmapRegime('panic')).toBe(false)
    expect(isHeatmapRegime(undefined)).toBe(false)
  })

  it('explains every null-matrix reason and exclusion reason without claiming stress inflation', () => {
    const reasons = [
      formatStressReason('too_few_stress_days', 'SPY', 14),
      formatStressReason('benchmark_no_data', '^VIX', 0),
      formatStressReason('benchmark_low_frequency', 'FRED:CPIAUCSL', 0),
      formatStressReason('benchmark_constant', 'CASH', 0),
    ]
    expect(reasons[0]).toContain('14')
    expect(reasons[0]).toContain('20')
    expect(reasons[1]).toContain('^VIX')
    expect(reasons[2]).toContain('daily')
    expect(reasons[3]).toContain('constant')
    for (const msg of reasons) {
      expect(msg.toLowerCase()).not.toContain('spike')
      expect(msg.toLowerCase()).not.toContain('inflat')
    }

    expect(formatStressExclusionReason('low_frequency')).toContain('daily')
    expect(formatStressExclusionReason('no_data')).toContain('no data')
  })

  it('groups benchmark options without duplicates and builds neutral regime titles/CSV headers', () => {
    const groups = getStressBenchmarkOptions(['SPY', 'GLD', 'TLT'], 'SPY')
    expect(groups.selected).toEqual(['SPY', 'GLD', 'TLT'])
    expect(groups.common).not.toContain('SPY')
    expect(groups.common).toContain('^VIX')
    expect(groups.common).toContain('FRED:BAMLH0A0HYM2')

    const customBench = getStressBenchmarkOptions(['GLD', 'TLT'], 'QQQ')
    expect(customBench.common[0]).toBe('QQQ')

    expect(getStressRegimeTitle('stress', 'SPY')).toBe('Stress-Day Correlations (SPY)')
    expect(getStressRegimeTitle('calm', 'SPY')).toBe('Calm-Day Correlations (SPY)')
    expect(getStressRegimeTitle('stress_diff', 'SPY')).toBe(
      'Stress − Calm Correlation Difference (SPY)'
    )
    expect(getStressCsvCorner('stress_diff', 'SPY')).toBe('Ticker (Stress - Calm vs SPY)')
  })
})
