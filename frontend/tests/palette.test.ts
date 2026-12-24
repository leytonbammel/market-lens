import { describe, expect, it } from 'vitest'
import {
  buildStaticPaletteItems,
  filterPaletteItems,
  groupPaletteItems,
  groupPaletteRuns,
  keepPaletteItems,
  mergeRemoteAssetItems,
  scorePaletteItem,
} from '../src/utils/palette.ts'
import { MAX_TICKERS } from '../src/utils/presets.ts'

describe('command palette utilities', () => {
  const baseItems = buildStaticPaletteItems({
    activeView: 'overview',
    resolvedTheme: 'dark',
    selectedTickers: ['SPY', 'GLD'],
    focusPair: { a: 'SPY', b: 'GLD' },
    watchlists: [
      {
        id: 'wl-1',
        name: 'Core Macro',
        tickers: ['SPY', 'TLT', 'FRED:DGS10'],
        tickerNames: {},
        portfolioWeights: {},
        savedAt: '2026-12-23T00:00:00.000Z',
      },
    ],
  })

  it('builds views, actions, presets, watchlists, and assets with active/added badges', () => {
    const overview = baseItems.find((i) => i.id === 'view:overview')
    expect(overview?.badge).toBe('Active')

    const pair = baseItems.find((i) => i.id === 'view:pair')
    expect(pair?.badge).toBeUndefined()

    const portfolio = baseItems.find((i) => i.id === 'view:portfolio')
    expect(portfolio?.title).toBe('Switch to Portfolio')
    expect(portfolio?.shortcut).toBe('5')

    const backtest = baseItems.find((i) => i.id === 'view:backtest')
    expect(backtest?.title).toBe('Switch to Backtest')
    expect(backtest?.shortcut).toBe('6')

    const theme = baseItems.find((i) => i.id === 'action:toggle-theme')
    expect(theme?.title).toBe('Switch to Light theme')

    const copy = baseItems.find((i) => i.id === 'action:copy-link')
    expect(copy?.payload).toEqual({ kind: 'action', action: 'copy-link' })

    const swap = baseItems.find((i) => i.id === 'action:swap-pair')
    expect(swap?.title).toContain('SPY ↔ GLD')

    const spy = baseItems.find((i) => i.id === 'asset:SPY')
    expect(spy?.badge).toBe('Added')

    const watchlist = baseItems.find((i) => i.id === 'watchlist:wl-1')
    expect(watchlist?.title).toBe('Load watchlist: Core Macro')
  })

  it('omits swap-pair when no focus pair is set and disables adding assets at MAX_TICKERS', () => {
    const tickers = Array.from({ length: MAX_TICKERS }, (_, i) => `T${i + 1}`)
    const fullItems = buildStaticPaletteItems({
      activeView: 'stats',
      resolvedTheme: 'light',
      selectedTickers: tickers,
      focusPair: null,
    })

    expect(fullItems.find((i) => i.id === 'action:swap-pair')).toBeUndefined()
    expect(fullItems.find((i) => i.id === 'action:toggle-theme')?.title).toBe(
      'Switch to Dark theme'
    )
    const addSpy = fullItems.find((i) => i.id === 'asset:SPY')
    expect(addSpy?.disabled).toBe(true)
  })

  it('returns curated default items when query is empty', () => {
    const emptyFiltered = filterPaletteItems(baseItems, '   ')
    expect(emptyFiltered.some((i) => i.group === 'view')).toBe(true)
    expect(emptyFiltered.some((i) => i.group === 'action')).toBe(true)
    expect(emptyFiltered.some((i) => i.group === 'preset')).toBe(true)
    expect(emptyFiltered.some((i) => i.group === 'asset')).toBe(true)
    // Shortcuts help is hidden until searched
    expect(emptyFiltered.find((i) => i.id === 'action:open-shortcuts')).toBeUndefined()
    // Already-added assets are not shown in the default empty asset suggestions
    expect(emptyFiltered.find((i) => i.id === 'asset:SPY')).toBeUndefined()
  })

  it('filters case-insensitively across views, actions, presets, and assets with multi-token queries', () => {
    const scannerMatches = filterPaletteItems(baseItems, 'scan')
    expect(scannerMatches[0]?.id).toBe('view:scanner')

    const themeMatches = filterPaletteItems(baseItems, 'light theme')
    expect(themeMatches[0]?.id).toBe('action:toggle-theme')

    const copyMatches = filterPaletteItems(baseItems, 'copy url')
    expect(copyMatches[0]?.id).toBe('action:copy-link')

    const presetMatches = filterPaletteItems(baseItems, 'us sec')
    expect(presetMatches[0]?.id).toBe('preset:us-sectors')

    const fredMatches = filterPaletteItems(baseItems, 'yield curve')
    expect(fredMatches.some((i) => i.id === 'asset:FRED:T10Y2Y')).toBe(true)

    const noMatches = filterPaletteItems(baseItems, 'zzznonexistentxyz')
    expect(noMatches).toEqual([])
  })

  it('ranks exact ticker matches above looser matches', () => {
    const btcMatches = filterPaletteItems(baseItems, 'btc-usd')
    expect(btcMatches[0]?.id).toBe('asset:BTC-USD')

    const exactScore = scorePaletteItem(
      baseItems.find((i) => i.id === 'asset:BTC-USD')!,
      'btc-usd'
    )
    const presetScore = scorePaletteItem(
      baseItems.find((i) => i.id === 'preset:crypto')!,
      'btc-usd'
    )
    expect(exactScore).toBeGreaterThan(presetScore)
  })

  it('merges remote search assets without duplicating existing tickers and preserves fuzzy query hits', () => {
    const merged = mergeRemoteAssetItems(
      baseItems,
      [
        { ticker: 'SPY', name: 'Duplicate SPY', type: 'etf' },
        { ticker: 'NVDA', name: 'NVIDIA Corporation', type: 'stock' },
        { ticker: 'GOOGL', name: 'Alphabet Inc.', type: 'stock' },
      ],
      ['SPY', 'GLD'],
      false,
      'google'
    )

    // SPY should not be duplicated
    expect(merged.filter((i) => i.id === 'asset:SPY')).toHaveLength(1)
    // NVDA added
    expect(merged.find((i) => i.id === 'asset:NVDA')?.subtitle).toBe('NVIDIA Corporation')
    // Fuzzy server hit GOOGL still passes filter for 'google'
    const googleHits = filterPaletteItems(merged, 'google')
    expect(googleHits.some((i) => i.id === 'asset:GOOGL')).toBe(true)
  })

  it('keeps FRED series that the server ranks above a ticker among the tickers', () => {
    const remote = [
      { ticker: 'USAR', name: 'USA Rare Earth' },
      { ticker: 'FRED:UNRATE', name: 'Unemployment Rate' },
      { ticker: 'ESR=F', name: 'Euro Short-Term' },
      { ticker: 'FRED:NROU', name: 'Noncyclical Rate of Unemployment' },
    ]
    const query = 'unemployment rate'
    const ids = filterPaletteItems(
      mergeRemoteAssetItems(baseItems, remote, [], false, query),
      query
    ).map((i) => i.id)
    expect(ids.indexOf('asset:FRED:UNRATE')).toBeLessThan(2)
    expect(ids[ids.length - 1]).toBe('asset:FRED:NROU')
  })

  it('keeps shown rows in place and lists later ones of the same group right below', () => {
    const item = (id: string) => baseItems.find((i) => i.id === id)!
    const [view, spy, gld, help] = [
      'view:pair', 'asset:SPY', 'asset:GLD', 'action:open-shortcuts',
    ].map(item)
    const kept = keepPaletteItems([view, spy, help], [gld, spy, help, view], 1)
    expect(kept.map((i) => i.id)).toEqual([view, spy, gld, help].map((i) => i.id))
    expect(groupPaletteRuns([spy, view, gld]).map((s) => s.items[0].id)).toEqual(
      [spy, view, gld].map((i) => i.id)
    )
  })

  it('ranks FRED search results below tickers unless the series id was typed', () => {
    const search = (query: string, remote: { ticker: string; name: string }[]) =>
      filterPaletteItems(mergeRemoteAssetItems(baseItems, remote, [], false, query), query)
        .filter((i) => i.group === 'asset')
        .map((i) => i.id.slice('asset:'.length))

    const bullion = [
      { ticker: 'IAU', name: 'iShares Bullion Trust' },
      { ticker: 'FRED:BULLION1', name: 'Bullion Fixing Price' },
      { ticker: 'FRED:X2', name: 'Bullion Imports' },
    ]
    expect(search('bullion', bullion)).toEqual(['IAU', 'FRED:BULLION1', 'FRED:X2'])

    const unrate = [
      { ticker: 'UNR', name: 'Unrated Bond Fund' },
      { ticker: 'FRED:UNRATE', name: 'Unemployment Rate' },
    ]
    expect(search('unrate', unrate)[0]).toBe('FRED:UNRATE')
    expect(search('fred:unrate', unrate)[0]).toBe('FRED:UNRATE')
  })

  it('groups filtered items in canonical section order when query is empty', () => {
    const sections = groupPaletteItems(filterPaletteItems(baseItems, ''), '')
    expect(sections.map((s) => s.group)).toEqual([
      'view',
      'action',
      'preset',
      'watchlist',
      'asset',
    ])
  })

  it('orders sections by best item score when a query is present so exact ticker Add beats presets/watchlists', () => {
    const spyFiltered = filterPaletteItems(baseItems, 'SPY')
    const spySections = groupPaletteItems(spyFiltered, 'SPY')
    expect(spySections[0]?.group).toBe('asset')
    expect(spySections[0]?.items[0]?.id).toBe('asset:SPY')
    expect(spySections.some((s) => s.group === 'preset')).toBe(true)
    expect(spySections.some((s) => s.group === 'watchlist')).toBe(true)

    const mergedWithAapl = mergeRemoteAssetItems(
      baseItems,
      [{ ticker: 'AAPL', name: 'Apple Inc.', type: 'stock' }],
      ['SPY', 'GLD'],
      false,
      'AAPL'
    )
    const aaplSections = groupPaletteItems(filterPaletteItems(mergedWithAapl, 'AAPL'), 'AAPL')
    expect(aaplSections[0]?.group).toBe('asset')
    expect(aaplSections[0]?.items[0]?.id).toBe('asset:AAPL')

    const presetSections = groupPaletteItems(filterPaletteItems(baseItems, 'crypto'), 'crypto')
    expect(presetSections[0]?.group).toBe('preset')
    expect(presetSections[0]?.items[0]?.id).toBe('preset:crypto')
  })
})
