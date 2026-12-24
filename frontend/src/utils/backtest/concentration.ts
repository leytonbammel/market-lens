import type { ConcentrationResult } from '../../api/backtestApi.ts'
import { formatBacktestPct } from './results.ts'

export const CONCENTRATION_METHOD =
  'Each line leaves out its own best or worst days, as if it had not moved on them. Best and worst days often come close together, so read both sides.'

const yr = (v: number) => `${formatBacktestPct(v, 1, true)}/yr`

/** "Without its best 10 days the strategy returned +x%/yr instead of +y%/yr (Holding: ...)." */
export function describeBestDays(
  c: ConcentrationResult | null | undefined,
  count = 10
): string | null {
  const rows = c?.days
  if (!Array.isArray(rows)) return null
  const actual = rows.find((r) => r.count === 0)
  const cut = rows.find((r) => r.count === count)
  const a = actual?.without_best?.strategy
  const b = cut?.without_best?.strategy
  if (a === null || a === undefined || b === null || b === undefined) return null
  let text = `Without its best ${count} days the strategy returned ${yr(b)} instead of ${yr(a)}`
  const ha = actual?.without_best?.hold
  const hb = cut?.without_best?.hold
  if (ha !== null && ha !== undefined && hb !== null && hb !== undefined) {
    text += ` (Holding: ${yr(hb)} instead of ${yr(ha)})`
  }
  return `${text}.`
}

/** "The best 5 of 263 trades made 79% of the profit." and its cases. */
export function describeBestTrades(
  c: ConcentrationResult | null | undefined,
  count = 5
): string | null {
  const t = c?.trades
  if (!t) return null
  const best = t.best?.find((b) => b.count === count)
  if (!best || best.profit === null || t.profit === null || !Number.isFinite(t.profit)) return null
  const subject = `The best ${count} of ${t.count} trades`
  if (t.profit <= 0) {
    return `The trades lost money overall, so there is no share of profit to give. ${subject} ${best.profit < 0 ? 'lost' : 'made'} ${formatMoney(Math.abs(best.profit))}.`
  }
  if (best.profit > t.profit) {
    return `${subject} made more than the whole profit: the other trades lost money together.`
  }
  return `${subject} made ${Math.round((best.profit / t.profit) * 100)}% of the profit.`
}

function formatMoney(v: number): string {
  const text = Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 0 })
  return v < 0 ? `-${text}` : text
}
