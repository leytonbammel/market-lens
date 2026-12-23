import type { ScatterPoint } from '../api/marketApi.ts'

export interface RegressionSegment {
  x: [number, number]
  y: [number, number]
}

export function computeRegressionLine(
  points: readonly ScatterPoint[],
  alpha: number | null | undefined,
  beta: number | null | undefined
): RegressionSegment | null {
  if (
    points.length < 2 ||
    typeof alpha !== 'number' ||
    !Number.isFinite(alpha) ||
    typeof beta !== 'number' ||
    !Number.isFinite(beta)
  ) {
    return null
  }

  let minX = Infinity
  let maxX = -Infinity
  for (const pt of points) {
    if (!Number.isFinite(pt.x)) continue
    if (pt.x < minX) minX = pt.x
    if (pt.x > maxX) maxX = pt.x
  }

  if (!Number.isFinite(minX) || !Number.isFinite(maxX) || minX === maxX) {
    return null
  }

  const y1 = alpha + beta * minX
  const y2 = alpha + beta * maxX
  if (!Number.isFinite(y1) || !Number.isFinite(y2)) {
    return null
  }

  return {
    x: [minX, maxX],
    y: [y1, y2],
  }
}

export function formatRegressionBeta(beta: number | null | undefined): string {
  if (typeof beta !== 'number' || !Number.isFinite(beta)) return '—'
  const normalized = Math.abs(beta) < 0.0005 ? 0 : beta
  return normalized.toFixed(3)
}

export function formatRegressionAlpha(alpha: number | null | undefined): string {
  if (typeof alpha !== 'number' || !Number.isFinite(alpha)) return '—'
  const normalized = Math.abs(alpha) < 0.00005 ? 0 : alpha
  const prefix = normalized > 0 ? '+' : ''
  return `${prefix}${normalized.toFixed(4)}`
}

export function formatR2(r2: number | null | undefined): string {
  if (typeof r2 !== 'number' || !Number.isFinite(r2)) return '—'
  return `${(r2 * 100).toFixed(1)}%`
}
