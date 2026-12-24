export interface SectionLink {
  id: string
  label: string
}

export function getPortfolioSections(hasHoldout: boolean): SectionLink[] {
  const sections: SectionLink[] = [{ id: 'portfolio-weights', label: 'Weights' }]
  if (hasHoldout) {
    sections.push({ id: 'portfolio-holdout', label: 'Holdout' })
  }
  sections.push(
    { id: 'portfolio-growth', label: 'Growth & Benchmark' },
    { id: 'portfolio-calendar', label: 'Calendar' },
    { id: 'portfolio-risk', label: 'Risk' }
  )
  return sections
}

export function getPairSections(): SectionLink[] {
  return [
    { id: 'pair-series', label: 'Series' },
    { id: 'pair-rolling', label: 'Rolling' },
    { id: 'pair-scatter', label: 'Scatter' },
    { id: 'pair-ccf', label: 'CCF' },
    { id: 'pair-cointegration', label: 'Cointegration' },
  ]
}

export function getOverviewSections(): SectionLink[] {
  return [
    { id: 'overview-summary', label: 'Summary' },
    { id: 'overview-matrix', label: 'Matrix' },
    { id: 'overview-insights', label: 'Insights' },
    { id: 'overview-performance', label: 'Performance' },
  ]
}

export interface SectionClickEventLike {
  button: number
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
  defaultPrevented: boolean
}

export function shouldHandleSectionJump(event: SectionClickEventLike): boolean {
  if (event.defaultPrevented) return false
  if (event.button !== 0) return false
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return false
  return true
}

export function getSectionScrollBehavior(prefersReducedMotion: boolean): ScrollBehavior {
  return prefersReducedMotion ? 'auto' : 'smooth'
}
