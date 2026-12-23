import { describe, expect, it } from 'vitest'
import {
  getOverviewSections,
  getPairSections,
  getPortfolioSections,
} from '../src/utils/sections.ts'

describe('section navigation builders', () => {
  it('returns portfolio sections without holdout when no holdout is active', () => {
    expect(getPortfolioSections(false)).toEqual([
      { id: 'portfolio-weights', label: 'Weights' },
      { id: 'portfolio-growth', label: 'Growth & Benchmark' },
      { id: 'portfolio-calendar', label: 'Calendar' },
      { id: 'portfolio-risk', label: 'Risk' },
    ])
  })

  it('includes holdout link after weights when holdout is shown', () => {
    expect(getPortfolioSections(true)).toEqual([
      { id: 'portfolio-weights', label: 'Weights' },
      { id: 'portfolio-holdout', label: 'Holdout' },
      { id: 'portfolio-growth', label: 'Growth & Benchmark' },
      { id: 'portfolio-calendar', label: 'Calendar' },
      { id: 'portfolio-risk', label: 'Risk' },
    ])
  })

  it('returns the five pair analysis sections in visual order', () => {
    expect(getPairSections()).toEqual([
      { id: 'pair-series', label: 'Series' },
      { id: 'pair-rolling', label: 'Rolling' },
      { id: 'pair-scatter', label: 'Scatter' },
      { id: 'pair-ccf', label: 'CCF' },
      { id: 'pair-cointegration', label: 'Cointegration' },
    ])
  })

  it('returns the four overview sections in visual order', () => {
    expect(getOverviewSections()).toEqual([
      { id: 'overview-summary', label: 'Summary' },
      { id: 'overview-matrix', label: 'Matrix' },
      { id: 'overview-insights', label: 'Insights' },
      { id: 'overview-performance', label: 'Performance' },
    ])
  })
})
