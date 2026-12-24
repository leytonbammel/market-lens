import { useEffect, useLayoutEffect, useState } from 'react'
import { ThemeMode, useMarketStore } from '../store/useMarketStore.ts'
import { useIsPrinting } from './useIsPrinting.ts'

export type ResolvedTheme = 'dark' | 'light'

export interface ChartTokens {
  theme: ResolvedTheme
  page: string
  surface: string
  raised: string
  textPrimary: string
  textMuted: string
  grid: string
  axis: string
  border: string
  accent: string
  series: [string, string, string, string, string]
  corrNeg: string
  corrMid: string
  corrPos: string
  statusGood: string
  statusWarning: string
  statusCritical: string
  fontSans: string
  fontMono: string
}

function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || !window.matchMedia) return 'dark'
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

export function resolveTheme(mode: ThemeMode, systemTheme: ResolvedTheme): ResolvedTheme {
  return mode === 'system' ? systemTheme : mode
}

export function useResolvedTheme(): {
  resolvedTheme: ResolvedTheme
  themeMode: ThemeMode
  toggleTheme: () => void
} {
  const themeMode = useMarketStore((s) => s.themeMode)
  const setThemeMode = useMarketStore((s) => s.setThemeMode)
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(getSystemTheme)

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-color-scheme: light)')
    const onChange = (e: MediaQueryListEvent) => {
      setSystemTheme(e.matches ? 'light' : 'dark')
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const resolvedTheme = resolveTheme(themeMode, systemTheme)

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme
  }, [resolvedTheme])

  const toggleTheme = () => {
    setThemeMode(resolvedTheme === 'dark' ? 'light' : 'dark')
  }

  return { resolvedTheme, themeMode, toggleTheme }
}

function readVar(styles: CSSStyleDeclaration, name: string, fallback: string): string {
  const val = styles.getPropertyValue(name).trim()
  return val || fallback
}

export function readChartTokens(theme: ResolvedTheme): ChartTokens {
  const isLight = theme === 'light'
  const styles =
    typeof window !== 'undefined' ? getComputedStyle(document.documentElement) : null

  const v = (name: string, fallback: string) => (styles ? readVar(styles, name, fallback) : fallback)

  return {
    theme,
    page: v('--bg-page', isLight ? '#f9f9f9' : '#0b0b0b'),
    surface: v('--bg-surface', isLight ? '#ffffff' : '#191919'),
    raised: v('--bg-raised', isLight ? '#f1f1f1' : '#222222'),
    textPrimary: v('--text-primary', isLight ? '#191919' : '#efefef'),
    textMuted: v('--text-muted', isLight ? '#666666' : '#9c9c9c'),
    grid: v('--chart-grid', isLight ? '#e7e7e7' : '#303030'),
    axis: v('--chart-axis', isLight ? '#c2c2c2' : '#474747'),
    border: v('--border', isLight ? '#e2e2e2' : '#2e2e2e'),
    accent: v('--accent', isLight ? '#257de0' : '#338ced'),
    series: [
      v('--series-1', isLight ? '#257de0' : '#338ced'),
      v('--series-2', isLight ? '#f47230' : '#e76624'),
      v('--series-3', isLight ? '#00b894' : '#00a888'),
      v('--series-4', isLight ? '#f2a600' : '#d28e05'),
      v('--series-5', isLight ? '#ee7fac' : '#e24d8b'),
    ],
    corrNeg: v('--corr-neg', '#eb6263'),
    corrMid: v('--corr-mid', isLight ? '#efefef' : '#383838'),
    corrPos: v('--corr-pos', '#338ced'),
    statusGood: v('--status-good', '#0aac23'),
    statusWarning: v('--status-warning', '#fbb315'),
    statusCritical: v('--status-critical', '#dc3c3d'),
    fontSans: v('--font-sans', 'system-ui, sans-serif'),
    fontMono: v('--font-mono', 'ui-monospace, monospace'),
  }
}

export function useChartTokens(): ChartTokens {
  const { resolvedTheme } = useResolvedTheme()
  const isPrinting = useIsPrinting()
  const effectiveTheme: ResolvedTheme = isPrinting ? 'light' : resolvedTheme
  const [tokens, setTokens] = useState<ChartTokens>(() => readChartTokens(effectiveTheme))

  // A layout effect, because a print captures the page before other effects have rendered.
  useLayoutEffect(() => {
    const root = document.documentElement
    // Print styles do not apply yet when printing starts, so read the light theme's own.
    root.dataset.theme = effectiveTheme
    setTokens(readChartTokens(effectiveTheme))
    root.dataset.theme = resolvedTheme
  }, [resolvedTheme, effectiveTheme])

  return tokens
}
