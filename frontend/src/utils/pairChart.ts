export type SeriesKind = 'price' | 'rate'

export function isSingleAxisPair(aKind: SeriesKind, bKind: SeriesKind): boolean {
  return aKind === 'price' && bKind === 'price'
}

function parseUtcDayMs(isoDate: string): number | null {
  const parts = isoDate.split('-')
  if (parts.length !== 3) return null
  const ms = Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
  return Number.isNaN(ms) ? null : ms
}

export function hasWeekendDates(dates: string[]): boolean {
  for (const d of dates) {
    const ms = parseUtcDayMs(d)
    if (ms === null) continue
    const day = new Date(ms).getUTCDay()
    if (day === 0 || day === 6) return true
  }
  return false
}

export function isLowFrequencyDates(dates: string[]): boolean {
  if (dates.length < 3) return false
  const gaps: number[] = []
  for (let i = 1; i < dates.length; i += 1) {
    const prev = parseUtcDayMs(dates[i - 1])
    const curr = parseUtcDayMs(dates[i])
    if (prev !== null && curr !== null && curr > prev) {
      gaps.push((curr - prev) / 86_400_000)
    }
  }
  if (gaps.length === 0) return false
  gaps.sort((x, y) => x - y)
  const mid = Math.floor(gaps.length / 2)
  const median = gaps.length % 2 === 1 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2
  return median > 5
}

export function shouldHideWeekends(dates: string[]): boolean {
  return dates.length >= 2 && !hasWeekendDates(dates) && !isLowFrequencyDates(dates)
}
