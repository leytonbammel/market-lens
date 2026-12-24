export const DATE_PRESETS = ['1M', '6M', '1Y', '2Y', '5Y', 'MAX'] as const

/** The earliest date the app accepts, which stands for "everything the provider has". */
export const EARLIEST_DATE = '1900-01-01'

export type DatePreset = (typeof DATE_PRESETS)[number]
export type DatePresetMode = DatePreset | 'custom'

export interface DateRange {
  start: string
  end: string
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export function formatIsoDate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function todayIso(now: Date = new Date()): string {
  return formatIsoDate(now)
}

export function isValidIsoDate(value: string): boolean {
  const match = ISO_DATE_RE.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const dt = new Date(Date.UTC(year, month - 1, day))
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  )
}

function subtractMonthsFromIso(isoDate: string, months: number): string {
  const match = ISO_DATE_RE.exec(isoDate)
  if (!match) return isoDate
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])

  const totalMonths = year * 12 + (month - 1) - months
  const targetYear = Math.floor(totalMonths / 12)
  const targetMonth = ((totalMonths % 12) + 12) % 12 + 1
  const maxDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate()
  const targetDay = Math.min(day, maxDay)

  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`
}

const PRESET_MONTHS: Record<Exclude<DatePreset, 'MAX'>, number> = {
  '1M': 1,
  '6M': 6,
  '1Y': 12,
  '2Y': 24,
  '5Y': 60,
}

export function resolvePresetRange(preset: DatePreset, today: string = todayIso()): DateRange {
  return {
    start: preset === 'MAX' ? EARLIEST_DATE : subtractMonthsFromIso(today, PRESET_MONTHS[preset]),
    end: today,
  }
}

export function resolveDateRange(
  preset: DatePresetMode,
  customRange: DateRange | null | undefined,
  today: string = todayIso()
): DateRange {
  if (preset === 'custom' && customRange) {
    const normalized = normalizeCustomRange(customRange.start, customRange.end, today)
    if (normalized) return normalized
  }
  const activePreset: DatePreset = preset === 'custom' ? '2Y' : preset
  return resolvePresetRange(activePreset, today)
}

export function isCommitableDateRange(
  start: string,
  end: string,
  maxDate?: string
): boolean {
  if (!isValidIsoDate(start) || !isValidIsoDate(end)) return false
  const startYear = Number(start.slice(0, 4))
  const endYear = Number(end.slice(0, 4))
  if (startYear < 1900 || endYear < 1900) return false
  if (start > end) return false
  if (maxDate && isValidIsoDate(maxDate) && end > maxDate) return false
  return true
}

/** A usable custom range with a future end pulled back to today, or null. */
export function normalizeCustomRange(
  start: string,
  end: string,
  today: string = todayIso()
): DateRange | null {
  if (!isValidIsoDate(end)) return null
  const cappedEnd = end > today ? today : end
  return isCommitableDateRange(start, cappedEnd, today) ? { start, end: cappedEnd } : null
}

export function inferPresetFromRange(
  start: string,
  end: string,
  today: string = todayIso()
): DatePresetMode {
  if (end !== today) return 'custom'
  for (const preset of DATE_PRESETS) {
    if (resolvePresetRange(preset, today).start === start) {
      return preset
    }
  }
  return 'custom'
}

export function formatPresetLabel(preset: DatePreset): string {
  return preset === 'MAX' ? 'Max' : preset
}

/** "2020-01-02 to 2026-12-24", or "all available data to 2026-12-24" for the longest range. */
export function formatRequestedRange(start: string, end: string): string {
  return start <= EARLIEST_DATE ? `all available data to ${end}` : `${start} to ${end}`
}

export function formatRangeToggleLabel(
  preset: DatePresetMode,
  range: DateRange,
  windowDays: number
): string {
  const span = preset === 'custom' ? `${range.start}–${range.end}` : formatPresetLabel(preset)
  return `${span} · ${windowDays}d`
}
