import { describe, expect, it } from 'vitest'
import {
  computeRegressionLine,
  formatR2,
  formatRegressionAlpha,
  formatRegressionBeta,
} from '../src/utils/scatter.ts'

describe('scatter utils', () => {
  it('computes OLS regression line endpoints across observed x span', () => {
    const line = computeRegressionLine(
      [
        { date: '2025-01-02', x: -0.02, y: -0.01 },
        { date: '2025-01-03', x: 0.03, y: 0.04 },
        { date: '2025-01-06', x: 0.01, y: 0.01 },
      ],
      0.002,
      1.5
    )

    expect(line).not.toBeNull()
    expect(line!.x).toEqual([-0.02, 0.03])
    expect(line!.y[0]).toBeCloseTo(0.002 + 1.5 * -0.02, 10)
    expect(line!.y[1]).toBeCloseTo(0.002 + 1.5 * 0.03, 10)
  })

  it('returns null regression line when points are degenerate or parameters missing', () => {
    expect(computeRegressionLine([], 0, 1)).toBeNull()
    expect(
      computeRegressionLine(
        [
          { date: '2025-01-02', x: 0.01, y: 0.02 },
          { date: '2025-01-03', x: 0.01, y: 0.03 },
        ],
        0,
        1
      )
    ).toBeNull()
    expect(
      computeRegressionLine(
        [
          { date: '2025-01-02', x: 0.01, y: 0.02 },
          { date: '2025-01-03', x: 0.02, y: 0.03 },
        ],
        null,
        1
      )
    ).toBeNull()
  })

  it('formats beta, alpha, and R2 cleanly without negative zero', () => {
    expect(formatRegressionBeta(1.2346)).toBe('1.235')
    expect(formatRegressionBeta(-0.0001)).toBe('-0.0001')
    expect(formatRegressionBeta(-1e-12)).toBe('0.000')
    expect(formatRegressionBeta(null)).toBe('—')
    expect(formatRegressionAlpha(0.00124)).toBe('+0.0012')
    expect(formatRegressionAlpha(-0.0005)).toBe('-0.0005')
    expect(formatRegressionAlpha(-0.00001)).toBe('0.0000')
    expect(formatR2(0.642)).toBe('64.2%')
    expect(formatR2(null)).toBe('—')
  })
})
