import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BlocksResponse } from '../src/api/backtestApi.ts'
import { useBacktestStore } from '../src/store/useBacktestStore.ts'
import { compileBlocks } from '../src/utils/backtest/blocks.ts'
import { createDefaultBlockStrategy } from '../src/utils/backtest/blocksMeta.ts'
import {
  CONVERT_TIMEOUT_MS,
  LESS_DATA_REASON,
  paramsToAsk,
  NETWORK_REASON,
  NOT_THE_SAME_REASON,
  scriptToBlocks,
} from '../src/utils/backtest/scriptToBlocks.ts'

const good = (mark: string | null, over: Record<string, unknown> = {}): BlocksResponse => ({
  ok: true,
  error: null,
  blocks: createDefaultBlockStrategy(),
  reason: null,
  mark,
  plots: false,
  ...over,
})

describe('scriptToBlocks', () => {
  it('accepts blocks when both marks are equal, and posts the compiled script without params', async () => {
    const post = vi.fn().mockResolvedValueOnce(good('m', { plots: true })).mockResolvedValueOnce(good('m'))
    const res = await scriptToBlocks('enter(close > 1)', { Days: 50 }, post)
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.plots).toBe(true)
    expect(post).toHaveBeenCalledTimes(2)
    expect(post.mock.calls[0][0]).toEqual({ script: 'enter(close > 1)', params: { Days: 50 } })
    expect(post.mock.calls[1][0]).toEqual({
      script: compileBlocks(createDefaultBlockStrategy()),
      params: {},
    })
  })

  it('refuses when the marks differ', async () => {
    const post = vi.fn().mockResolvedValueOnce(good('a')).mockResolvedValueOnce(good('b'))
    expect(await scriptToBlocks('s', {}, post)).toMatchObject({ ok: false, reason: NOT_THE_SAME_REASON })
  })

  it('refuses when a mark is missing', async () => {
    expect((await scriptToBlocks('s', {}, vi.fn().mockResolvedValueOnce(good(null)))).ok).toBe(false)
    const post = vi.fn().mockResolvedValueOnce(good('a')).mockResolvedValueOnce(good(null))
    expect(await scriptToBlocks('s', {}, post)).toMatchObject({ ok: false, reason: NOT_THE_SAME_REASON })
  })

  it('gives the API reason when there are no blocks', async () => {
    const post = vi.fn().mockResolvedValue(good(null, { blocks: null, reason: 'It uses a custom function.' }))
    expect(await scriptToBlocks('s', {}, post)).toEqual({
      ok: false,
      kind: 'refused',
      reason: 'It uses a custom function.',
    })
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('refuses blocks that are not valid', async () => {
    const bad = { ...createDefaultBlockStrategy(), enter: { op: 'all', items: [] } }
    for (const blocks of [bad, { nonsense: true }, 'x']) {
      const post = vi.fn().mockResolvedValue(good('m', { blocks }))
      const res = await scriptToBlocks('s', {}, post)
      expect(res).toMatchObject({ ok: false, reason: NOT_THE_SAME_REASON })
      expect(post).toHaveBeenCalledTimes(1)
    }
  })

  it('reports a script error with its line', async () => {
    const post = vi.fn().mockResolvedValue({ ok: false, error: { message: 'Bad name', line: 3, column: 1 } })
    expect(await scriptToBlocks('s', {}, post)).toEqual({
      ok: false,
      kind: 'script',
      reason: 'Line 3: Bad name',
    })
  })

  it('reports a network failure on its own, in either call', async () => {
    const first = await scriptToBlocks('s', {}, vi.fn().mockRejectedValue(new Error('down')))
    expect(first).toEqual({ ok: false, kind: 'network', reason: NETWORK_REASON })
    const post = vi.fn().mockResolvedValueOnce(good('m')).mockRejectedValueOnce(new Error('down'))
    expect(await scriptToBlocks('s', {}, post)).toMatchObject({ ok: false, kind: 'network' })
  })
})

describe('converting a script in the store', () => {
  beforeEach(() => {
    const st = useBacktestStore.getState()
    st.setScript('enter(close > param("Days", 5, 1, 9))')
    st.setParam('Days', 7)
    st.setStrategyName('Mine')
  })

  it('undo brings back the exact script and parameter values', () => {
    const before = useBacktestStore.getState().strategy
    const from = { strategyId: before.id, script: before.script, params: { ...before.params } }
    expect(from.params).toEqual({ Days: 7 })
    const blocks = createDefaultBlockStrategy()
    expect(useBacktestStore.getState().applyConvertedBlocks(from, blocks)).toBe(true)
    const mid = useBacktestStore.getState().strategy
    expect(mid).toMatchObject({ kind: 'blocks', name: 'Mine', params: {}, script: compileBlocks(blocks) })
    expect(useBacktestStore.getState().undoConvertedScript()).toBe(true)
    const after = useBacktestStore.getState().strategy
    expect(after).toMatchObject({ kind: 'script', blocks: null, script: from.script, params: { Days: 7 }, name: 'Mine' })
    expect(useBacktestStore.getState().convertedScriptUndo).toBeNull()
  })

  it('drops the answer when the script or the parameters changed', () => {
    const s = useBacktestStore.getState().strategy
    const from = { strategyId: s.id, script: s.script, params: { ...s.params } }
    useBacktestStore.getState().setParam('Days', 8)
    expect(useBacktestStore.getState().applyConvertedBlocks(from, createDefaultBlockStrategy())).toBe(false)
    useBacktestStore.getState().setScript('enter(close > 2)')
    expect(useBacktestStore.getState().applyConvertedBlocks(from, createDefaultBlockStrategy())).toBe(false)
    expect(useBacktestStore.getState().strategy.kind).toBe('script')
  })

  it('does not undo once the blocks were edited', () => {
    const s = useBacktestStore.getState().strategy
    const from = { strategyId: s.id, script: s.script, params: { ...s.params } }
    useBacktestStore.getState().applyConvertedBlocks(from, createDefaultBlockStrategy())
    useBacktestStore.getState().setBlocks({ ...createDefaultBlockStrategy(), rebalance: 'monthly' })
    expect(useBacktestStore.getState().undoConvertedScript()).toBe(false)
    expect(useBacktestStore.getState().strategy.kind).toBe('blocks')
  })

  it('keeps the script as a saved script, also after a block edit, and clears it on undo', () => {
    const s = useBacktestStore.getState().strategy
    const from = { strategyId: s.id, script: s.script, params: { ...s.params } }
    useBacktestStore.getState().applyConvertedBlocks(from, createDefaultBlockStrategy())
    expect(useBacktestStore.getState().strategy.keptScript).toEqual({ script: from.script, params: from.params })
    useBacktestStore.getState().setBlocks({ ...createDefaultBlockStrategy(), rebalance: 'monthly' })
    expect(useBacktestStore.getState().strategy.keptScript).toEqual({ script: from.script, params: from.params })
    useBacktestStore.getState().restoreSavedScript()
    expect(useBacktestStore.getState().strategy.script).toBe(from.script)

    useBacktestStore.getState().applyConvertedBlocks(from, createDefaultBlockStrategy())
    useBacktestStore.getState().undoConvertedScript()
    expect(useBacktestStore.getState().strategy.keptScript ?? null).toBeNull()
  })

  it('starts the block history afresh on conversion', () => {
    const s = useBacktestStore.getState().strategy
    useBacktestStore.setState({
      blockHistory: { [s.id]: { past: [createDefaultBlockStrategy()], future: [createDefaultBlockStrategy()] } },
    })
    const from = { strategyId: s.id, script: s.script, params: { ...s.params } }
    useBacktestStore.getState().applyConvertedBlocks(from, createDefaultBlockStrategy())
    expect(useBacktestStore.getState().blockHistory[s.id]).toEqual({ past: [], future: [] })
  })
})

describe('paramsToAsk', () => {
  it('uses resolved values only for the current, valid check', () => {
    const resolved = { Days: 9 }
    const stored = { Days: 7 }
    expect(paramsToAsk(true, true, resolved, stored)).toBe(resolved)
    expect(paramsToAsk(false, true, resolved, stored)).toBe(stored)
    expect(paramsToAsk(true, false, resolved, stored)).toBe(stored)
  })
})

describe('scriptToBlocks limits and reasons', () => {
  afterEach(() => vi.useRealTimers())

  it('ends a hanging request as a network failure after 15 seconds', async () => {
    vi.useFakeTimers()
    let aborted = false
    const post = vi.fn((_req: unknown, signal?: AbortSignal) => {
      signal?.addEventListener('abort', () => (aborted = true))
      return new Promise<BlocksResponse>(() => {})
    })
    const pending = scriptToBlocks('s', {}, post)
    await vi.advanceTimersByTimeAsync(CONVERT_TIMEOUT_MS - 1)
    expect(aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(await pending).toEqual({ ok: false, kind: 'network', reason: NETWORK_REASON })
    expect(aborted).toBe(true)
  })

  it('says what may differ when marks differ and the script plots or loads a series', async () => {
    for (const [script, plots] of [['plot(close)', false], ['enter(series("FRED:X") > 1)', false], ['s', true]] as const) {
      const post = vi.fn().mockResolvedValueOnce(good('a', { plots })).mockResolvedValueOnce(good('b'))
      expect(await scriptToBlocks(script, {}, post)).toMatchObject({ ok: false, reason: LESS_DATA_REASON })
    }
    const post = vi.fn().mockResolvedValueOnce(good('a')).mockResolvedValueOnce(good('b'))
    expect(await scriptToBlocks('enter(close > 1)', {}, post)).toMatchObject({ reason: NOT_THE_SAME_REASON })
  })
})
