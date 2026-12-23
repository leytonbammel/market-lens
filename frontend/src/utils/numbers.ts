const NOISE = 1e-9

/**
 * `decimals` places, or more where they would hide a small value: rates may be stored as
 * decimals, so 0.0425 (4.25%) must not read 0.04.
 */
export function formatSmall(value: number, decimals: number, significant = 3): string {
  const abs = Math.abs(value)
  if (abs < NOISE) return (0).toFixed(decimals)
  if (abs >= 0.1) return value.toFixed(decimals)
  const short = String(Number(value.toPrecision(significant)))
  if (short.includes('e')) return short
  const places = short.length - short.indexOf('.') - 1
  return places < decimals ? value.toFixed(decimals) : short
}
