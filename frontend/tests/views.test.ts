import { describe, expect, it } from 'vitest'
import {
  DEFAULT_VIEW,
  getNextTabIndex,
  isDashboardView,
  parseViewParam,
  VIEW_TABS,
} from '../src/utils/views.ts'

describe('views utilities', () => {
  it('validates dashboard views and exposes the four canonical tabs', () => {
    expect(DEFAULT_VIEW).toBe('overview')
    expect(VIEW_TABS.map((t) => t.id)).toEqual(['overview', 'pair', 'scanner', 'stats'])
    expect(VIEW_TABS.map((t) => t.shortcut)).toEqual(['1', '2', '3', '4'])

    expect(isDashboardView('overview')).toBe(true)
    expect(isDashboardView('pair')).toBe(true)
    expect(isDashboardView('scanner')).toBe(true)
    expect(isDashboardView('stats')).toBe(true)
    expect(isDashboardView('portfolio')).toBe(false)
    expect(isDashboardView('')).toBe(false)
    expect(isDashboardView(null)).toBe(false)
    expect(isDashboardView(123)).toBe(false)
  })

  it('parses view query values case-insensitively and rejects invalid values', () => {
    expect(parseViewParam('overview')).toBe('overview')
    expect(parseViewParam('PAIR')).toBe('pair')
    expect(parseViewParam('  Scanner  ')).toBe('scanner')
    expect(parseViewParam('Stats')).toBe('stats')
    expect(parseViewParam('')).toBeUndefined()
    expect(parseViewParam('unknown')).toBeUndefined()
    expect(parseViewParam(null)).toBeUndefined()
    expect(parseViewParam(undefined)).toBeUndefined()
  })

  it('computes WAI-ARIA tablist keyboard navigation with wrapping and Home/End', () => {
    expect(getNextTabIndex(0, 'ArrowRight', 4)).toBe(1)
    expect(getNextTabIndex(3, 'ArrowRight', 4)).toBe(0)
    expect(getNextTabIndex(0, 'ArrowLeft', 4)).toBe(3)
    expect(getNextTabIndex(2, 'ArrowLeft', 4)).toBe(1)
    expect(getNextTabIndex(2, 'Home', 4)).toBe(0)
    expect(getNextTabIndex(0, 'End', 4)).toBe(3)
    expect(getNextTabIndex(1, 'Enter', 4)).toBeNull()
    expect(getNextTabIndex(1, 'ArrowDown', 4)).toBeNull()
    expect(getNextTabIndex(0, 'ArrowRight', 0)).toBeNull()
  })
})
