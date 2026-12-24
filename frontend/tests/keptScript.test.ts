import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultBlockStrategy } from '../src/utils/backtest/blocksMeta.ts'
import { BACKTEST_STORAGE_KEY } from '../src/utils/backtest/storage.ts'

const SCRIPT = '# mine\nenter(close > param("Days", 5, 1, 9))'

/** A freshly loaded backtest store, as after a page reload. */
async function loadStore(stored: Record<string, unknown> | null) {
  const items = new Map<string, string>()
  if (stored) items.set(BACKTEST_STORAGE_KEY, JSON.stringify({ state: stored, version: 0 }))
  const localStorage = {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  }
  vi.stubGlobal('localStorage', localStorage)
  vi.stubGlobal('window', { location: { search: '' }, localStorage })
  vi.resetModules()
  const { useBacktestStore } = await import('../src/store/useBacktestStore.ts')
  return { store: useBacktestStore, saved: () => JSON.parse(items.get(BACKTEST_STORAGE_KEY) ?? '{}').state }
}

async function converted() {
  const first = await loadStore(null)
  const st = first.store.getState()
  st.setScript(SCRIPT)
  st.setParam('Days', 7)
  const cur = first.store.getState().strategy
  first.store
    .getState()
    .applyConvertedBlocks({ strategyId: cur.id, script: cur.script, params: { ...cur.params } }, createDefaultBlockStrategy())
  return first
}

describe('the kept script', () => {
  beforeEach(() => vi.unstubAllGlobals())

  it('survives a reload and restores script and parameters', async () => {
    const first = await converted()
    first.store.getState().setBlocks({ ...createDefaultBlockStrategy(), rebalance: 'monthly' })
    const second = await loadStore(first.saved())
    expect(second.store.getState().strategy.keptScript).toEqual({ script: SCRIPT, params: { Days: 7 } })
    second.store.getState().restoreSavedScript()
    expect(second.store.getState().strategy).toMatchObject({ kind: 'script', script: SCRIPT, params: { Days: 7 } })
  })

  it('loads stored data from before it existed, and ignores a broken one', async () => {
    const first = await converted()
    const saved = first.saved()
    delete saved.strategy.keptScript
    expect((await loadStore(saved)).store.getState().strategy.keptScript ?? null).toBeNull()
    saved.strategy.keptScript = { script: 5, params: 'x' }
    expect((await loadStore(saved)).store.getState().strategy.keptScript ?? null).toBeNull()
  })

  it('comes back with undo of a template pick', async () => {
    const { store } = await converted()
    const { getTemplateById } = await import('../src/utils/backtest/templates.ts')
    const tpl = getTemplateById('buy_and_hold') ?? (await import('../src/utils/backtest/templates.ts')).BACKTEST_TEMPLATES[1]
    store.getState().applyTemplate(tpl, [], 'Loaded template')
    expect(store.getState().strategy.keptScript ?? null).toBeNull()
    store.getState().restoreReplacedDraft()
    expect(store.getState().strategy.keptScript).toEqual({ script: SCRIPT, params: { Days: 7 } })
  })

  it('stays after Edit as script, and restores the script and parameters', async () => {
    const { store } = await converted()
    store.getState().convertBlocksToScript()
    expect(store.getState().strategy.keptScript).toEqual({ script: SCRIPT, params: { Days: 7 } })
    store.getState().restoreSavedScript()
    expect(store.getState().strategy).toMatchObject({ kind: 'script', script: SCRIPT, params: { Days: 7 } })
  })

  it('is not pushed out by the script the blocks wrote', async () => {
    const { store } = await converted()
    store.getState().convertBlocksToScript()
    store.getState().restoreBlocksFromUndo()
    expect(store.getState().strategy.keptScript).toEqual({ script: SCRIPT, params: { Days: 7 } })
  })

  it('is saved with the strategy and opened again, but not exported', async () => {
    const { store } = await converted()
    const saved = await import('../src/utils/backtest/savedStrategies.ts')
    const { strategy, settings, benchmark } = store.getState()
    const entry = saved.toSavedStrategy(strategy, settings, benchmark)
    const read = saved.parseSavedStrategies(
      JSON.stringify({ format: 'marketlens-strategies', version: 1, strategies: [entry] })
    )
    const again = read[0] ?? saved.sanitizeSavedStrategy(JSON.parse(JSON.stringify(entry)))
    const draft = saved.savedStrategyToDraft(again!)
    store.getState().loadDraft(draft.strategy, draft.settings, draft.benchmark)
    store.getState().restoreSavedScript()
    expect(store.getState().strategy).toMatchObject({ script: SCRIPT, params: { Days: 7 } })
    expect(saved.exportStrategiesJson([entry])).not.toContain('# mine')
  })

  const KEPT = { script: SCRIPT, params: { Days: 7 } }
  const convertCurrent = (store: Awaited<ReturnType<typeof loadStore>>['store']) => {
    const cur = store.getState().strategy
    return store
      .getState()
      .applyConvertedBlocks({ strategyId: cur.id, script: cur.script, params: { ...cur.params } }, createDefaultBlockStrategy())
  }

  it('is not replaced when the generated script is converted again', async () => {
    const { store } = await converted()
    store.getState().convertBlocksToScript()
    expect(convertCurrent(store)).toBe(true)
    expect(store.getState().strategy.keptScript).toEqual(KEPT)
    store.getState().undoConvertedScript()
    expect(store.getState().strategy.keptScript).toEqual(KEPT)
  })

  it('survives a reload between "Edit as script" and fresh blocks', async () => {
    const first = await converted()
    first.store.getState().convertBlocksToScript()
    const { store } = await loadStore(first.saved())
    store.getState().switchToBlocksFromScript()
    expect(store.getState().strategy.keptScript).toEqual(KEPT)
  })

  it('does not offer a generated or an empty script as the user\'s own', async () => {
    const { store } = await loadStore(null)
    store.getState().setBlocks(createDefaultBlockStrategy())
    store.getState().convertBlocksToScript()
    store.getState().restoreBlocksFromUndo()
    expect(store.getState().strategy.keptScript ?? null).toBeNull()
    const second = (await converted()).store
    second.getState().convertBlocksToScript()
    second.getState().setScript('  ')
    second.getState().switchToBlocksFromScript()
    expect(second.getState().strategy.keptScript).toEqual(KEPT)
  })

  it('can still be undone after a second template in a row', async () => {
    const { store } = await loadStore(null)
    store.getState().setScript(SCRIPT)
    const name = store.getState().strategy.name
    const { BACKTEST_TEMPLATES: all } = await import('../src/utils/backtest/templates.ts')
    store.getState().applyTemplate(all[1], [], 'Loaded first')
    store.getState().applyTemplate(all[2], [], 'Loaded second')
    expect(store.getState().replacedDraftUndo?.label).toBe(`Loaded second. Undo brings back "${name}"`)
    const saved = store.getState().strategy
    store.getState().loadDraft({ ...saved, id: 'x' }, store.getState().settings, null, 'Opened "x"')
    store.getState().restoreReplacedDraft()
    expect(store.getState().strategy.script).toBe(SCRIPT)
    expect(store.getState().dirty).toBe(true)
  })

  it('survives two handoffs from Portfolio, and block undo stays within the last one', async () => {
    const { store } = await loadStore(null)
    const { buildPortfolioWeightStrategy } = await import('../src/utils/backtest/portfolioWeights.ts')
    store.getState().setScript(SCRIPT)
    const hand = (a: number) => {
      const { settings, benchmark, loadDraft } = store.getState()
      loadDraft(buildPortfolioWeightStrategy({ A: a, B: 100 - a }), settings, benchmark, 'Loaded weights')
    }
    hand(70)
    hand(60)
    expect(store.getState().replacedDraftUndo?.strategy.script).toBe(SCRIPT)
    store.getState().setBlocks({ ...store.getState().strategy.blocks!, rebalance: 'weekly' })
    hand(50)
    store.getState().undoBlocks()
    expect(store.getState().strategy.blocks?.mix.weights).toEqual({ A: 50, B: 50 })
  })

  it('keeps a generated script whose parameters the user tuned, unless there is one of their own', async () => {
    const { store } = await loadStore(null)
    store.getState().setBlocks(createDefaultBlockStrategy())
    store.getState().convertBlocksToScript()
    const script = store.getState().strategy.script
    store.getState().setParam('Days', 60)
    store.getState().switchToBlocksFromScript()
    expect(store.getState().strategy.keptScript).toEqual({ script, params: { Days: 60 }, generated: true })
    store.getState().convertBlocksToScript()
    store.getState().setParam('Days', 90)
    store.getState().switchToBlocksFromScript()
    expect(store.getState().strategy.keptScript?.params).toEqual({ Days: 90 })
    const second = (await converted()).store
    second.getState().convertBlocksToScript()
    second.getState().setParam('Days', 60)
    second.getState().switchToBlocksFromScript()
    expect(second.getState().strategy.keptScript).toEqual(KEPT)
  })

  it('still knows a restored generated script from one the user wrote', async () => {
    const { store } = await loadStore(null)
    const tuneAndReturn = (days: number) => {
      store.getState().convertBlocksToScript()
      store.getState().setParam('Days', days)
      store.getState().switchToBlocksFromScript()
    }
    store.getState().setBlocks(createDefaultBlockStrategy())
    tuneAndReturn(60)
    store.getState().setBlocks({ ...createDefaultBlockStrategy(), rebalance: 'monthly' })
    store.getState().convertBlocksToScript()
    store.getState().switchToBlocksFromScript()
    store.getState().restoreSavedScript()
    store.getState().switchToBlocksFromScript()
    store.getState().setBlocks({ ...createDefaultBlockStrategy(), rebalance: 'monthly' })
    tuneAndReturn(90)
    expect(store.getState().strategy.keptScript).toMatchObject({ params: { Days: 90 }, generated: true })
  })

  it('gives every selected asset a share in own weights', async () => {
    const { getTemplateById, resolveTemplateForTickers } = await import('../src/utils/backtest/templates.ts')
    const tickers = Array.from({ length: 12 }, (_, i) => `T${i}`)
    const weights = Object.values(resolveTemplateForTickers(getTemplateById('own-weights')!, tickers).blocks!.mix.weights!)
    expect(weights).toHaveLength(12)
    expect(weights.reduce((a, b) => a + b, 0)).toBe(100)
  })
})
