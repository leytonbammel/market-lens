import React, { useMemo, useRef } from 'react'
import { useMarketStore } from '../store/useMarketStore.ts'
import { DashboardView, getNextTabIndex, VIEW_TABS } from '../utils/views.ts'

export interface ViewTabsProps {
  activeView: DashboardView
  onSelectView: (view: DashboardView) => void
  onOpenPalette: () => void
  paletteOpen: boolean
}

function getPaletteShortcutLabel(): string {
  if (typeof navigator === 'undefined') return 'Ctrl K'
  const platform = navigator.platform ?? navigator.userAgent ?? ''
  return /mac|iphone|ipad/i.test(platform) ? '⌘K' : 'Ctrl K'
}

export default function ViewTabs({
  activeView,
  onSelectView,
  onOpenPalette,
  paletteOpen,
}: ViewTabsProps) {
  const focusPair = useMarketStore((s) => s.focusPair)
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  const shortcutLabel = useMemo(() => getPaletteShortcutLabel(), [])

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    const nextIndex = getNextTabIndex(index, event.key, VIEW_TABS.length)
    if (nextIndex === null) return
    event.preventDefault()
    const nextTab = VIEW_TABS[nextIndex]
    if (!nextTab) return
    onSelectView(nextTab.id)
    tabRefs.current[nextIndex]?.focus()
  }

  return (
    <nav className="view-tabs-bar" aria-label="Workspace views">
      <div className="view-tabs-inner">
        <div
          className="view-tablist"
          role="tablist"
          aria-label="Dashboard views"
        >
          {VIEW_TABS.map((tab, index) => {
            const isSelected = tab.id === activeView
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[index] = el
                }}
                id={`view-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-controls={`view-panel-${tab.id}`}
                tabIndex={isSelected ? 0 : -1}
                className={isSelected ? 'view-tab is-active' : 'view-tab'}
                onClick={() => onSelectView(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, index)}
                title={`${tab.label} (${tab.shortcut}) — ${tab.description}`}
              >
                <span className="view-tab-label">{tab.label}</span>
                {tab.id === 'pair' && focusPair ? (
                  <span className="view-tab-pair mono">
                    {focusPair.a} × {focusPair.b}
                  </span>
                ) : null}
                <kbd className="view-tab-kbd" aria-hidden="true">
                  {tab.shortcut}
                </kbd>
              </button>
            )
          })}
        </div>

        <button
          type="button"
          className="btn btn-sm cmd-trigger"
          onClick={onOpenPalette}
          aria-haspopup="dialog"
          aria-expanded={paletteOpen}
          title={`Command palette (${shortcutLabel})`}
        >
          <span className="cmd-trigger-text">Commands</span>
          <kbd className="kbd-key">{shortcutLabel}</kbd>
          <span className="sr-only"> — open command palette</span>
        </button>
      </div>
    </nav>
  )
}
