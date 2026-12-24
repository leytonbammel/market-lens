import type { UploadedSeries } from './csvImport.ts'
import { CSV_SERIES_NAME, FRED_SERIES, MAX_TICKERS, PresetAsset, THEMED_PRESETS } from './presets.ts'
import { keepShown } from './search.ts'
import type { SavedStrategy } from './backtest/savedStrategies.ts'
import { BACKTEST_TEMPLATES } from './backtest/templates.ts'
import type { DashboardView } from './views.ts'
import { VIEW_TABS } from './views.ts'
import type { SavedWatchlist } from './watchlists.ts'

export type PaletteGroup =
  | 'view'
  | 'action'
  | 'strategy'
  | 'template'
  | 'preset'
  | 'watchlist'
  | 'asset'

export type PalettePayload =
  | { kind: 'view'; view: DashboardView }
  | { kind: 'preset'; presetId: string }
  | { kind: 'watchlist'; watchlistId: string }
  | { kind: 'bt-template'; templateId: string }
  | { kind: 'bt-strategy'; strategyId: string }
  | { kind: 'asset'; ticker: string; name: string }
  | {
      kind: 'action'
      action:
        | 'toggle-theme'
        | 'copy-link'
        | 'swap-pair'
        | 'open-shortcuts'
        | 'import-csv'
        | 'run-backtest'
    }

export interface PaletteItem {
  id: string
  group: PaletteGroup
  title: string
  subtitle?: string
  keywords: string[]
  shortcut?: string
  badge?: string
  disabled?: boolean
  showWhenEmpty?: boolean
  /** A weak FRED search result whose id was not typed: listed after every other match. */
  looseMatch?: boolean
  payload: PalettePayload
}

export interface PaletteSection {
  group: PaletteGroup
  label: string
  items: PaletteItem[]
}

export interface RemotePaletteAsset {
  ticker: string
  name: string
  type?: string
}

export interface BuildStaticPaletteOptions {
  activeView: DashboardView
  resolvedTheme: 'dark' | 'light'
  selectedTickers: string[]
  focusPair: { a: string; b: string } | null
  watchlists?: SavedWatchlist[]
  savedStrategies?: SavedStrategy[]
  uploads?: readonly UploadedSeries[]
}

export const PALETTE_GROUP_ORDER: readonly PaletteGroup[] = [
  'view',
  'action',
  'strategy',
  'template',
  'preset',
  'watchlist',
  'asset',
] as const

export const PALETTE_GROUP_LABELS: Record<PaletteGroup, string> = {
  view: 'Switch View',
  action: 'Actions',
  strategy: 'Saved Strategies',
  template: 'Backtest Templates',
  preset: 'Apply Preset',
  watchlist: 'Saved Watchlists',
  asset: 'Add Asset',
}

const GROUP_RANK: Record<PaletteGroup, number> = {
  view: 7,
  action: 6,
  strategy: 5,
  template: 4,
  preset: 3,
  watchlist: 2,
  asset: 1,
}

const KNOWN_ASSETS: PresetAsset[] = (() => {
  const seen = new Set<string>()
  const out: PresetAsset[] = []
  for (const item of [
    ...FRED_SERIES,
    ...THEMED_PRESETS.flatMap((preset) => preset.assets),
  ]) {
    if (seen.has(item.ticker)) continue
    seen.add(item.ticker)
    out.push(item)
  }
  return out
})()

const EMPTY_STATE_ASSET_LIMIT = 5

export function buildStaticPaletteItems(
  options: BuildStaticPaletteOptions
): PaletteItem[] {
  const {
    activeView,
    resolvedTheme,
    selectedTickers,
    focusPair,
    watchlists = [],
    savedStrategies = [],
    uploads = [],
  } = options
  const selectedSet = new Set(selectedTickers)
  const isAtLimit = selectedTickers.length >= MAX_TICKERS

  const items: PaletteItem[] = []

  for (const tab of VIEW_TABS) {
    items.push({
      id: `view:${tab.id}`,
      group: 'view',
      title: `Switch to ${tab.label}`,
      subtitle: tab.description,
      keywords: ['view', 'tab', 'go', 'switch', tab.id, tab.label.toLowerCase()],
      shortcut: tab.shortcut,
      badge: activeView === tab.id ? 'Active' : undefined,
      showWhenEmpty: true,
      payload: { kind: 'view', view: tab.id },
    })
  }

  const nextTheme = resolvedTheme === 'dark' ? 'Light' : 'Dark'
  items.push({
    id: 'action:toggle-theme',
    group: 'action',
    title: `Switch to ${nextTheme} theme`,
    subtitle: `Toggle appearance (currently ${resolvedTheme})`,
    keywords: ['theme', 'dark', 'light', 'mode', 'toggle', 'appearance', 'color'],
    shortcut: 't',
    showWhenEmpty: true,
    payload: { kind: 'action', action: 'toggle-theme' },
  })

  items.push({
    id: 'action:copy-link',
    group: 'action',
    title: 'Copy shareable link',
    subtitle: 'Copy URL for the current assets, date range, window, and view',
    keywords: ['copy', 'link', 'url', 'share', 'clipboard'],
    showWhenEmpty: true,
    payload: { kind: 'action', action: 'copy-link' },
  })

  items.push({
    id: 'action:import-csv',
    group: 'action',
    title: 'Import CSV series',
    subtitle: 'Add your own date,value series, or delete an imported one',
    keywords: ['import', 'csv', 'upload', 'file', 'own', 'custom', 'series', 'delete'],
    showWhenEmpty: true,
    payload: { kind: 'action', action: 'import-csv' },
  })

  if (focusPair) {
    items.push({
      id: 'action:swap-pair',
      group: 'action',
      title: `Swap pair (${focusPair.a} ↔ ${focusPair.b})`,
      subtitle: `Flip focus pair to ${focusPair.b} vs ${focusPair.a}`,
      keywords: ['swap', 'flip', 'invert', 'pair', focusPair.a, focusPair.b],
      shortcut: 's',
      showWhenEmpty: true,
      payload: { kind: 'action', action: 'swap-pair' },
    })
  }

  items.push({
    id: 'action:run-backtest',
    group: 'action',
    title: 'Run backtest',
    subtitle: 'Open Backtest and run the current strategy',
    keywords: ['run', 'backtest', 'strategy', 'simulate', 'test'],
    showWhenEmpty: activeView === 'backtest',
    disabled: selectedTickers.length === 0,
    payload: { kind: 'action', action: 'run-backtest' },
  })

  items.push({
    id: 'action:open-shortcuts',
    group: 'action',
    title: 'Keyboard shortcuts',
    subtitle: 'View all keyboard shortcuts',
    keywords: ['help', 'shortcuts', 'keys', 'hotkeys'],
    shortcut: '?',
    showWhenEmpty: false,
    payload: { kind: 'action', action: 'open-shortcuts' },
  })

  for (const strat of savedStrategies) {
    items.push({
      id: `bt-strategy:${strat.id}`,
      group: 'strategy',
      title: `Open strategy: ${strat.name}`,
      subtitle: strat.kind === 'blocks' ? 'Saved Blocks strategy' : 'Saved Script strategy',
      keywords: [
        'strategy',
        'saved',
        'backtest',
        'open',
        strat.name.toLowerCase(),
        strat.kind,
      ],
      showWhenEmpty: activeView === 'backtest',
      payload: { kind: 'bt-strategy', strategyId: strat.id },
    })
  }

  for (const tpl of BACKTEST_TEMPLATES) {
    items.push({
      id: `bt-template:${tpl.id}`,
      group: 'template',
      title: `Backtest template: ${tpl.name}`,
      subtitle: tpl.summary,
      keywords: [
        'template',
        'backtest',
        'strategy',
        tpl.id,
        tpl.group.toLowerCase(),
        tpl.name.toLowerCase(),
        tpl.summary.toLowerCase(),
      ],
      showWhenEmpty: false,
      payload: { kind: 'bt-template', templateId: tpl.id },
    })
  }

  for (const preset of THEMED_PRESETS) {
    const tickerList = preset.assets.map((a) => a.ticker)
    items.push({
      id: `preset:${preset.id}`,
      group: 'preset',
      title: `Apply preset: ${preset.label}`,
      subtitle: tickerList.join(' · '),
      keywords: [
        'preset',
        'basket',
        'apply',
        preset.id,
        preset.label.toLowerCase(),
        preset.description.toLowerCase(),
        ...tickerList.map((t) => t.toLowerCase()),
      ],
      showWhenEmpty: true,
      payload: { kind: 'preset', presetId: preset.id },
    })
  }

  for (const wl of watchlists) {
    items.push({
      id: `watchlist:${wl.id}`,
      group: 'watchlist',
      title: `Load watchlist: ${wl.name}`,
      subtitle: wl.tickers.join(' · '),
      keywords: [
        'watchlist',
        'saved',
        'load',
        wl.name.toLowerCase(),
        ...wl.tickers.map((t) => t.toLowerCase()),
      ],
      showWhenEmpty: true,
      payload: { kind: 'watchlist', watchlistId: wl.id },
    })
  }

  let emptyShownAssets = 0
  const uploadedAssets: PresetAsset[] = uploads.map((item) => ({
    ticker: item.ticker,
    name: CSV_SERIES_NAME,
    type: 'csv',
  }))
  for (const asset of [...KNOWN_ASSETS, ...uploadedAssets]) {
    const isAdded = selectedSet.has(asset.ticker)
    const showWhenEmpty = !isAdded && emptyShownAssets < EMPTY_STATE_ASSET_LIMIT
    if (showWhenEmpty) {
      emptyShownAssets += 1
    }

    items.push({
      id: `asset:${asset.ticker}`,
      group: 'asset',
      title: `Add ${asset.ticker}`,
      subtitle: asset.name,
      keywords: [
        'add',
        'asset',
        'ticker',
        asset.ticker.toLowerCase(),
        asset.name.toLowerCase(),
        (asset.type ?? '').toLowerCase(),
      ].filter(Boolean),
      badge: isAdded ? 'Added' : asset.type ? asset.type.toUpperCase() : undefined,
      disabled: !isAdded && isAtLimit,
      showWhenEmpty,
      payload: { kind: 'asset', ticker: asset.ticker, name: asset.name },
    })
  }

  return items
}

export function mergeRemoteAssetItems(
  baseItems: readonly PaletteItem[],
  remoteAssets: readonly RemotePaletteAsset[],
  selectedTickers: readonly string[],
  isAtLimit = selectedTickers.length >= MAX_TICKERS,
  matchedQuery?: string
): PaletteItem[] {
  if (remoteAssets.length === 0) return [...baseItems]

  const existingTickers = new Set<string>()
  for (const item of baseItems) {
    if (item.payload.kind === 'asset') {
      existingTickers.add(item.payload.ticker.toUpperCase())
    }
  }

  const selectedSet = new Set(selectedTickers)
  const merged = [...baseItems]
  const typedSeriesId = (matchedQuery ?? '').trim().toUpperCase().replace(/^FRED:/, '')
  const extraQueryTokens = matchedQuery
    ? matchedQuery
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean)
    : []

  const isFredTicker = (ticker: string) => ticker.trim().toUpperCase().startsWith('FRED:')
  // The server lists a FRED series above a ticker only for a strong match.
  const lastTickerIndex = remoteAssets.reduce(
    (last, asset, index) => (isFredTicker(asset.ticker) ? last : index),
    -1
  )

  for (const [index, asset] of remoteAssets.entries()) {
    const cleanTicker = asset.ticker.trim()
    if (!cleanTicker) continue
    const key = cleanTicker.toUpperCase()
    if (existingTickers.has(key)) continue
    existingTickers.add(key)

    const isAdded = selectedSet.has(cleanTicker)
    merged.push({
      id: `asset:${cleanTicker}`,
      group: 'asset',
      title: `Add ${cleanTicker}`,
      subtitle: asset.name,
      keywords: [
        'add',
        'asset',
        'ticker',
        cleanTicker.toLowerCase(),
        asset.name.toLowerCase(),
        (asset.type ?? '').toLowerCase(),
        ...extraQueryTokens,
      ].filter(Boolean),
      badge: isAdded ? 'Added' : asset.type ? asset.type.toUpperCase() : undefined,
      disabled: !isAdded && isAtLimit,
      showWhenEmpty: false,
      looseMatch:
        isFredTicker(key) && key !== `FRED:${typedSeriesId}` && index > lastTickerIndex,
      payload: { kind: 'asset', ticker: cleanTicker, name: asset.name },
    })
  }

  return merged
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function scorePaletteItem(item: PaletteItem, rawQuery: string): number {
  const normalized = rawQuery.trim().toLowerCase()
  if (!normalized) return 1

  const tokens = normalized.split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return 1

  const titleLower = item.title.toLowerCase()
  const subtitleLower = (item.subtitle ?? '').toLowerCase()
  const tickerLower =
    item.payload.kind === 'asset' ? item.payload.ticker.toLowerCase() : ''
  const keywordsLower = item.keywords.map((k) => k.toLowerCase())

  let totalScore = 0

  for (const token of tokens) {
    let tokenScore = 0

    if (tickerLower && tickerLower === token) {
      tokenScore = 120
    } else if (tickerLower && tickerLower.startsWith(token)) {
      tokenScore = 95
    } else if (titleLower === token) {
      tokenScore = 110
    } else if (titleLower.startsWith(token)) {
      tokenScore = 85
    } else if (new RegExp(`(?:^|[\\s:./_-])${escapeRegExp(token)}`).test(titleLower)) {
      tokenScore = 70
    } else if (titleLower.includes(token)) {
      tokenScore = 50
    } else if (subtitleLower.startsWith(token)) {
      tokenScore = 45
    } else if (
      subtitleLower &&
      new RegExp(`(?:^|[\\s:./_-])${escapeRegExp(token)}`).test(subtitleLower)
    ) {
      tokenScore = 38
    } else if (subtitleLower.includes(token)) {
      tokenScore = 28
    } else if (keywordsLower.some((k) => k === token)) {
      tokenScore = 35
    } else if (keywordsLower.some((k) => k.startsWith(token))) {
      tokenScore = 24
    } else if (keywordsLower.some((k) => k.includes(token))) {
      tokenScore = 15
    }

    if (tokenScore === 0) {
      return 0
    }
    totalScore += tokenScore
  }

  if (item.looseMatch) return 1

  // Exact full-query bonus on ticker or title
  if (tickerLower && tickerLower === normalized) {
    totalScore += 50
  } else if (titleLower.includes(normalized)) {
    totalScore += 20
  }

  return totalScore
}

export function filterPaletteItems(
  items: readonly PaletteItem[],
  query: string
): PaletteItem[] {
  const trimmed = query.trim()
  if (!trimmed) {
    return items.filter((item) => item.showWhenEmpty !== false)
  }

  const scored: Array<{ item: PaletteItem; score: number; index: number }> = []
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    const score = scorePaletteItem(item, trimmed)
    if (score > 0) {
      scored.push({ item, score, index: i })
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    const groupDiff = GROUP_RANK[b.item.group] - GROUP_RANK[a.item.group]
    if (groupDiff !== 0) return groupDiff
    return a.index - b.index
  })

  return scored.map((entry) => entry.item)
}

export function groupPaletteItems(
  items: readonly PaletteItem[],
  query = ''
): PaletteSection[] {
  const byGroup = new Map<PaletteGroup, PaletteItem[]>()
  const seenOrder: PaletteGroup[] = []

  for (const item of items) {
    const list = byGroup.get(item.group)
    if (list) {
      list.push(item)
    } else {
      byGroup.set(item.group, [item])
      seenOrder.push(item.group)
    }
  }

  // With a query, items are already score-sorted, so first appearance reflects the best item score.
  const groupOrder = query.trim() ? seenOrder : PALETTE_GROUP_ORDER

  const sections: PaletteSection[] = []
  for (const group of groupOrder) {
    const groupItems = byGroup.get(group)
    if (groupItems && groupItems.length > 0) {
      sections.push({
        group,
        label: PALETTE_GROUP_LABELS[group],
        items: groupItems,
      })
    }
  }
  return sections
}

/** `keepShown` for the palette: rows that join the highlighted one's group go right below it. */
export function keepPaletteItems(
  shown: readonly PaletteItem[],
  next: readonly PaletteItem[],
  highlightedIndex: number
): PaletteItem[] {
  const items = keepShown(shown, next, highlightedIndex, (item) => item.id)
  if (highlightedIndex < 0 || highlightedIndex >= items.length) return items
  const kept = items.slice(0, highlightedIndex + 1)
  const rest = items.slice(highlightedIndex + 1)
  const { group } = kept[highlightedIndex]
  return [
    ...kept,
    ...rest.filter((item) => item.group === group),
    ...rest.filter((item) => item.group !== group),
  ]
}

/** Sections of neighbouring items, in the given order: a group can come up twice. */
export function groupPaletteRuns(items: readonly PaletteItem[]): PaletteSection[] {
  const sections: PaletteSection[] = []
  for (const item of items) {
    const last = sections[sections.length - 1]
    if (last?.group === item.group) last.items.push(item)
    else sections.push({ group: item.group, label: PALETTE_GROUP_LABELS[item.group], items: [item] })
  }
  return sections
}
