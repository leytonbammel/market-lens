import {
  DEFAULT_BACKTEST_SETTINGS,
  type BacktestSettings,
} from '../../api/backtestApi.ts'
import type { StorageLike } from '../watchlists.ts'
import { compileBlocks, sanitizeBlocks, type BlockStrategy } from './blocks.ts'
import {
  MAX_SCRIPT_LENGTH,
  MAX_STRATEGY_NAME_LENGTH,
  sanitizeBacktestSettings,
  sanitizeBenchmark,
  sanitizeParams,
  type Strategy,
  type StrategyKind,
  sanitizeKeptScript,
  type KeptScript,
} from './storage.ts'

export const SAVED_STRATEGIES_STORAGE_KEY = 'marketlens-strategies-v1'
export const SAVED_STRATEGIES_BACKUP_KEY = `${SAVED_STRATEGIES_STORAGE_KEY}:backup`
export const MAX_SAVED_STRATEGIES = 50
export const MAX_IMPORT_BYTES = 1_048_576 // 1 MB

export interface SavedStrategy {
  id: string
  name: string
  kind: StrategyKind
  script: string
  blocks: BlockStrategy | null
  params: Record<string, number>
  settings: BacktestSettings
  benchmark: string | null
  savedAt: string
  /** The user's own script from before it became blocks. Never exported. */
  keptScript?: KeptScript
  generatedScript?: string
}

export interface SavedStrategyMutationResult {
  ok: boolean
  strategies: SavedStrategy[]
  saved?: SavedStrategy
  error: string | null
}

export interface StrategyImportResult {
  ok: boolean
  imported: SavedStrategy[]
  strategies: SavedStrategy[]
  skipped: number
  error: string | null
}

export function normalizeStrategyName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, MAX_STRATEGY_NAME_LENGTH)
}

export function generateStrategyId(): string {
  return `st-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

export function makeUniqueStrategyName(
  desired: string,
  existing: readonly SavedStrategy[],
  excludeId?: string
): string {
  const base = normalizeStrategyName(desired) || 'Untitled strategy'
  const used = new Set(
    existing
      .filter((s) => s.id !== excludeId)
      .map((s) => s.name.toLowerCase())
  )
  if (!used.has(base.toLowerCase())) return base
  for (let i = 2; i < 500; i += 1) {
    const suffix = ` (${i})`
    const candidate = `${base.slice(0, MAX_STRATEGY_NAME_LENGTH - suffix.length)}${suffix}`
    if (!used.has(candidate.toLowerCase())) return candidate
  }
  return `${base.slice(0, MAX_STRATEGY_NAME_LENGTH - 6)} (${Date.now().toString(36).slice(-3)})`
}

export function sanitizeSavedStrategy(raw: unknown): SavedStrategy | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const rec = raw as Record<string, unknown>
  const name = typeof rec.name === 'string' ? normalizeStrategyName(rec.name) : ''
  if (!name) return null

  const id =
    typeof rec.id === 'string' && rec.id.trim()
      ? rec.id.trim().slice(0, 64)
      : generateStrategyId()

  const rawKind: StrategyKind = rec.kind === 'blocks' ? 'blocks' : 'script'
  const blocks = rec.blocks !== undefined ? sanitizeBlocks(rec.blocks) : null
  if (rawKind === 'blocks' && blocks === null) return null
  const kind: StrategyKind = rawKind === 'blocks' && blocks !== null ? 'blocks' : 'script'

  const script =
    kind === 'blocks' && blocks !== null
      ? compileBlocks(blocks)
      : typeof rec.script === 'string'
        ? rec.script.slice(0, MAX_SCRIPT_LENGTH)
        : ''

  if (!script.trim()) return null

  const params = sanitizeParams(rec.params)
  const settings = sanitizeBacktestSettings(rec.settings ?? DEFAULT_BACKTEST_SETTINGS)
  const benchmark = sanitizeBenchmark(rec.benchmark)
  const savedAt =
    typeof rec.savedAt === 'string' && rec.savedAt ? rec.savedAt : new Date(0).toISOString()

  const kept = sanitizeKeptScript(rec.keptScript)
  return {
    id,
    name,
    kind,
    script,
    blocks: kind === 'blocks' ? blocks : null,
    params,
    settings,
    benchmark,
    savedAt,
    ...(kept ? { keptScript: kept } : {}),
    ...(typeof rec.generatedScript === 'string' && rec.generatedScript
      ? { generatedScript: rec.generatedScript.slice(0, MAX_SCRIPT_LENGTH) }
      : {}),
  }
}

export interface ParsedSavedStrategies {
  valid: SavedStrategy[]
  unreadable: unknown[]
  corruptRaw: string | null
}

export function parseSavedStrategiesWithUnreadable(
  raw: string | null | undefined
): ParsedSavedStrategies {
  if (!raw) return { valid: [], unreadable: [], corruptRaw: null }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return { valid: [], unreadable: [], corruptRaw: raw }
    const valid: SavedStrategy[] = []
    const unreadable: unknown[] = []
    const seenIds = new Set<string>()
    for (const item of parsed) {
      const clean = sanitizeSavedStrategy(item)
      if (!clean) {
        unreadable.push(item)
        continue
      }
      if (seenIds.has(clean.id)) continue
      if (valid.length >= MAX_SAVED_STRATEGIES) {
        unreadable.push(item)
        continue
      }
      seenIds.add(clean.id)
      valid.push(clean)
    }
    return { valid, unreadable, corruptRaw: null }
  } catch {
    return { valid: [], unreadable: [], corruptRaw: raw }
  }
}

export function parseSavedStrategies(raw: string | null | undefined): SavedStrategy[] {
  return parseSavedStrategiesWithUnreadable(raw).valid
}

export function toSavedStrategy(
  strategy: Strategy,
  settings: BacktestSettings,
  benchmark: string | null,
  nowIso = new Date().toISOString(),
  idOverride?: string
): SavedStrategy {
  const kept = sanitizeKeptScript(strategy.keptScript)
  return {
    id: idOverride ?? strategy.id,
    name: normalizeStrategyName(strategy.name) || 'Untitled strategy',
    kind: strategy.kind,
    script: strategy.script.slice(0, MAX_SCRIPT_LENGTH),
    blocks: strategy.kind === 'blocks' && strategy.blocks ? JSON.parse(JSON.stringify(strategy.blocks)) : null,
    params: sanitizeParams(strategy.params),
    settings: sanitizeBacktestSettings(settings),
    benchmark: sanitizeBenchmark(benchmark),
    savedAt: nowIso,
    ...(kept ? { keptScript: kept } : {}),
    ...(strategy.generatedScript ? { generatedScript: strategy.generatedScript } : {}),
  }
}

export function savedStrategyToDraft(saved: SavedStrategy): {
  strategy: Strategy
  settings: BacktestSettings
  benchmark: string | null
} {
  return {
    strategy: {
      id: saved.id,
      name: saved.name,
      kind: saved.kind,
      script: saved.script,
      blocks: saved.blocks ? (JSON.parse(JSON.stringify(saved.blocks)) as BlockStrategy) : null,
      params: { ...saved.params },
      ...(saved.keptScript ? { keptScript: saved.keptScript } : {}),
      ...(saved.generatedScript ? { generatedScript: saved.generatedScript } : {}),
    },
    settings: { ...saved.settings },
    benchmark: saved.benchmark,
  }
}

export function isStrategyDirty(
  current: { strategy: Strategy; settings: BacktestSettings; benchmark: string | null },
  saved: SavedStrategy | null
): boolean {
  if (!saved) return true
  if (normalizeStrategyName(current.strategy.name) !== saved.name) return true
  if (current.strategy.kind !== saved.kind) return true
  if (current.strategy.script !== saved.script) return true
  if (current.benchmark !== saved.benchmark) return true
  if (JSON.stringify(current.settings) !== JSON.stringify(saved.settings)) return true
  if (JSON.stringify(current.strategy.params) !== JSON.stringify(saved.params)) return true
  if (current.strategy.kind === 'blocks') {
    if (JSON.stringify(current.strategy.blocks) !== JSON.stringify(saved.blocks)) return true
  }
  return false
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function loadSavedStrategiesStateFromStorage(
  storage: StorageLike | null = getDefaultStorage()
): ParsedSavedStrategies {
  if (!storage) return { valid: [], unreadable: [], corruptRaw: null }
  try {
    return parseSavedStrategiesWithUnreadable(storage.getItem(SAVED_STRATEGIES_STORAGE_KEY))
  } catch {
    return { valid: [], unreadable: [], corruptRaw: null }
  }
}

export function loadSavedStrategiesFromStorage(
  storage: StorageLike | null = getDefaultStorage()
): SavedStrategy[] {
  return loadSavedStrategiesStateFromStorage(storage).valid
}

export function saveStrategiesToStorage(
  strategies: readonly SavedStrategy[],
  storage: StorageLike | null = getDefaultStorage(),
  unreadable: readonly unknown[] = [],
  corruptRaw: string | null = null
): boolean {
  if (!storage) return false
  try {
    if (corruptRaw !== null) {
      const existingBackup = storage.getItem(SAVED_STRATEGIES_BACKUP_KEY)
      if (!existingBackup) {
        storage.setItem(SAVED_STRATEGIES_BACKUP_KEY, corruptRaw)
      }
    }
    const payload = [...strategies.slice(0, MAX_SAVED_STRATEGIES), ...unreadable]
    storage.setItem(SAVED_STRATEGIES_STORAGE_KEY, JSON.stringify(payload))
    return true
  } catch {
    return false
  }
}

export function upsertSavedStrategy(
  existing: readonly SavedStrategy[],
  entry: SavedStrategy,
  mode: 'overwrite' | 'new'
): { list: SavedStrategy[]; saved: SavedStrategy } | { error: string } {
  const idx = mode === 'overwrite' ? existing.findIndex((s) => s.id === entry.id) : -1
  if (idx >= 0) {
    const cleanName = makeUniqueStrategyName(entry.name, existing, entry.id)
    const updated: SavedStrategy = { ...entry, name: cleanName }
    const next = [updated, ...existing.filter((_, i) => i !== idx)]
    return { list: next, saved: updated }
  }
  if (existing.length >= MAX_SAVED_STRATEGIES) {
    return {
      error: `You can save at most ${MAX_SAVED_STRATEGIES} strategies. Delete one before saving a new copy.`,
    }
  }
  const newId = generateStrategyId()
  const cleanName = makeUniqueStrategyName(entry.name, existing)
  const created: SavedStrategy = { ...entry, id: newId, name: cleanName }
  return { list: [created, ...existing], saved: created }
}

export function renameSavedStrategy(
  existing: readonly SavedStrategy[],
  id: string,
  newName: string,
  nowIso = new Date().toISOString()
): SavedStrategy[] {
  const target = existing.find((s) => s.id === id)
  if (!target) return [...existing]
  const clean = normalizeStrategyName(newName)
  if (!clean) return [...existing]
  const unique = makeUniqueStrategyName(clean, existing, id)
  return existing.map((s) => (s.id === id ? { ...s, name: unique, savedAt: nowIso } : s))
}

export function duplicateSavedStrategy(
  existing: readonly SavedStrategy[],
  id: string,
  nowIso = new Date().toISOString()
): { list: SavedStrategy[]; created: SavedStrategy } | { error: string } {
  const target = existing.find((s) => s.id === id)
  if (!target) return { error: 'Strategy not found.' }
  if (existing.length >= MAX_SAVED_STRATEGIES) {
    return { error: `You can save at most ${MAX_SAVED_STRATEGIES} strategies.` }
  }
  const copyName = makeUniqueStrategyName(`${target.name} copy`, existing)
  const created: SavedStrategy = {
    ...JSON.parse(JSON.stringify(target)),
    id: generateStrategyId(),
    name: copyName,
    savedAt: nowIso,
  }
  return { list: [created, ...existing], created }
}

export function deleteSavedStrategy(
  existing: readonly SavedStrategy[],
  id: string
): SavedStrategy[] {
  return existing.filter((s) => s.id !== id)
}

export function exportStrategiesJson(strategies: readonly SavedStrategy[]): string {
  return JSON.stringify(
    {
      format: 'marketlens-strategies',
      version: 1,
      exportedAt: new Date().toISOString(),
      // These files are for sharing: leave out an earlier script that the page no longer shows.
      strategies: strategies.map((strategy) => ({
        ...strategy,
        keptScript: undefined,
        generatedScript: undefined,
      })),
    },
    null,
    2
  )
}

export function importStrategiesJson(
  rawText: string,
  existing: readonly SavedStrategy[],
  nowIso = new Date().toISOString()
): StrategyImportResult {
  const byteSize = new TextEncoder().encode(rawText).byteLength
  if (byteSize > MAX_IMPORT_BYTES) {
    return {
      ok: false,
      imported: [],
      strategies: [...existing],
      skipped: 0,
      error: 'File is larger than 1 MB. Split it into smaller files before importing.',
    }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch {
    return {
      ok: false,
      imported: [],
      strategies: [...existing],
      skipped: 0,
      error: 'Could not read JSON file. Check that it is valid JSON.',
    }
  }

  let rawList: unknown[] = []
  if (Array.isArray(parsed)) {
    rawList = parsed
  } else if (parsed && typeof parsed === 'object') {
    const rec = parsed as Record<string, unknown>
    if (Array.isArray(rec.strategies)) {
      rawList = rec.strategies
    } else if (typeof rec.name === 'string' && (typeof rec.script === 'string' || rec.blocks)) {
      rawList = [rec]
    }
  }

  if (rawList.length === 0) {
    return {
      ok: false,
      imported: [],
      strategies: [...existing],
      skipped: 0,
      error: 'No strategies were found in this file.',
    }
  }

  let list = [...existing]
  const imported: SavedStrategy[] = []
  let skipped = 0

  for (const rawItem of rawList) {
    if (list.length >= MAX_SAVED_STRATEGIES) {
      skipped += 1
      continue
    }
    const clean = sanitizeSavedStrategy(rawItem)
    if (!clean) {
      skipped += 1
      continue
    }
    const uniqueName = makeUniqueStrategyName(clean.name, list)
    const entry: SavedStrategy = {
      ...clean,
      id: generateStrategyId(),
      name: uniqueName,
      savedAt: nowIso,
    }
    list = [entry, ...list]
    imported.push(entry)
  }

  if (imported.length === 0) {
    return {
      ok: false,
      imported: [],
      strategies: [...existing],
      skipped,
      error:
        existing.length >= MAX_SAVED_STRATEGIES
          ? `Library is full (${MAX_SAVED_STRATEGIES} strategies). Delete one before importing.`
          : 'No valid strategies could be imported from this file.',
    }
  }

  return {
    ok: true,
    imported,
    strategies: list,
    skipped,
    error: null,
  }
}
