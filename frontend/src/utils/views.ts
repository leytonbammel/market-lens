export type DashboardView = 'overview' | 'pair' | 'scanner' | 'stats' | 'portfolio' | 'backtest'

export const DEFAULT_VIEW: DashboardView = 'overview'

export interface ViewTabMeta {
  id: DashboardView
  label: string
  shortcut: '1' | '2' | '3' | '4' | '5' | '6'
  description: string
}

export const VIEW_TABS: readonly ViewTabMeta[] = [
  {
    id: 'overview',
    label: 'Overview',
    shortcut: '1',
    description: 'Correlation matrix, stress/calm regimes, highlights, and performance',
  },
  {
    id: 'pair',
    label: 'Pair',
    shortcut: '2',
    description: 'Pair series, rolling correlation & beta, scatter, CCF, and cointegration',
  },
  {
    id: 'scanner',
    label: 'Scanner',
    shortcut: '3',
    description: 'Pairwise lead/lag scanner across selected assets',
  },
  {
    id: 'stats',
    label: 'Stats',
    shortcut: '4',
    description: 'Sortable per-asset return, volatility, Sharpe, and drawdown table',
  },
  {
    id: 'portfolio',
    label: 'Portfolio',
    shortcut: '5',
    description: 'Weighted portfolio value, drawdown, and variance risk contributions',
  },
  {
    id: 'backtest',
    label: 'Backtest',
    shortcut: '6',
    description: 'Test rule-based or target-weight strategies on the selected assets',
  },
] as const

const VALID_VIEWS = new Set<string>(VIEW_TABS.map((tab) => tab.id))

export function isDashboardView(value: unknown): value is DashboardView {
  return typeof value === 'string' && VALID_VIEWS.has(value)
}

export function parseViewParam(raw: string | null | undefined): DashboardView | undefined {
  if (typeof raw !== 'string') return undefined
  const normalized = raw.trim().toLowerCase()
  return isDashboardView(normalized) ? normalized : undefined
}

/** WAI-ARIA tablist keyboard navigation: ArrowRight/ArrowLeft wrap; Home/End jump to ends. */
export function getNextTabIndex(
  currentIndex: number,
  key: string,
  count: number
): number | null {
  if (count <= 0) return null
  const clamped = Math.max(0, Math.min(count - 1, currentIndex))

  if (key === 'ArrowRight') {
    return (clamped + 1) % count
  }
  if (key === 'ArrowLeft') {
    return (clamped - 1 + count) % count
  }
  if (key === 'Home') {
    return 0
  }
  if (key === 'End') {
    return count - 1
  }
  return null
}
