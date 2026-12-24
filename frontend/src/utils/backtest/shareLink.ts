import {
  DEFAULT_BACKTEST_SETTINGS,
  type BacktestSettings,
} from '../../api/backtestApi.ts'
import { compileBlocks, sanitizeBlocks } from './blocks.ts'
import {
  MAX_SCRIPT_LENGTH,
  MAX_STRATEGY_NAME_LENGTH,
  sanitizeBacktestSettings,
  sanitizeBenchmark,
  sanitizeParams,
  type Strategy,
  type StrategyKind,
} from './storage.ts'

export const STRATEGY_URL_PARAM = 'strategy'
export const MAX_SHARE_URL_LENGTH = 6144 // 6 kB

export interface SharedStrategyPayload {
  strategy: Strategy
  settings: BacktestSettings
  benchmark: string | null
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

async function compressDeflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null
  try {
    const cs = new CompressionStream('deflate-raw')
    const writer = cs.writable.getWriter()
    await writer.write(bytes as unknown as BufferSource)
    await writer.close()
    const buf = await new Response(cs.readable).arrayBuffer()
    return new Uint8Array(buf)
  } catch {
    return null
  }
}

async function decompressDeflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null
  try {
    const ds = new DecompressionStream('deflate-raw')
    const writer = ds.writable.getWriter()
    await writer.write(bytes as unknown as BufferSource)
    await writer.close()
    const buf = await new Response(ds.readable).arrayBuffer()
    return new Uint8Array(buf)
  } catch {
    return null
  }
}

export async function encodeSharedStrategy(payload: SharedStrategyPayload): Promise<string> {
  const compact = {
    v: 1,
    s: {
      name: payload.strategy.name.slice(0, MAX_STRATEGY_NAME_LENGTH),
      kind: payload.strategy.kind,
      script: payload.strategy.kind === 'script' ? payload.strategy.script.slice(0, MAX_SCRIPT_LENGTH) : undefined,
      blocks: payload.strategy.kind === 'blocks' ? payload.strategy.blocks : undefined,
      params: payload.strategy.params,
    },
    cfg: payload.settings,
    b: payload.benchmark,
  }
  const rawBytes = new TextEncoder().encode(JSON.stringify(compact))
  const compressed = await compressDeflateRaw(rawBytes)
  if (compressed && compressed.length < rawBytes.length) {
    return `r.${bytesToBase64Url(compressed)}`
  }
  return `p.${bytesToBase64Url(rawBytes)}`
}

export async function decodeSharedStrategy(token: string): Promise<SharedStrategyPayload | null> {
  if (!token || token.length > MAX_SHARE_URL_LENGTH * 2) return null
  try {
    let rawBytes: Uint8Array | null = null
    if (token.startsWith('r.')) {
      const compressed = base64UrlToBytes(token.slice(2))
      rawBytes = await decompressDeflateRaw(compressed)
    } else if (token.startsWith('p.')) {
      rawBytes = base64UrlToBytes(token.slice(2))
    } else {
      // Try deflate-raw first, then plain UTF-8
      const bytes = base64UrlToBytes(token)
      rawBytes = (await decompressDeflateRaw(bytes)) ?? bytes
    }
    if (!rawBytes || rawBytes.byteLength > 200_000) return null

    const parsed: unknown = JSON.parse(new TextDecoder().decode(rawBytes))
    if (!parsed || typeof parsed !== 'object') return null
    const rec = parsed as Record<string, unknown>
    const rawStrat = (rec.s ?? rec.strategy) as Record<string, unknown> | undefined
    if (!rawStrat || typeof rawStrat !== 'object') return null

    const name =
      typeof rawStrat.name === 'string' && rawStrat.name.trim()
        ? rawStrat.name.trim().slice(0, MAX_STRATEGY_NAME_LENGTH)
        : 'Shared strategy'
    const rawKind: StrategyKind = rawStrat.kind === 'blocks' ? 'blocks' : 'script'
    const blocks = rawStrat.blocks !== undefined ? sanitizeBlocks(rawStrat.blocks) : null
    const kind: StrategyKind = rawKind === 'blocks' && blocks !== null ? 'blocks' : 'script'
    const script =
      kind === 'blocks' && blocks !== null
        ? compileBlocks(blocks)
        : typeof rawStrat.script === 'string'
          ? rawStrat.script.slice(0, MAX_SCRIPT_LENGTH)
          : ''

    if (!script.trim()) return null

    const strategy: Strategy = {
      id: `shared-${Date.now().toString(36)}`,
      name,
      kind,
      script,
      blocks: kind === 'blocks' ? blocks : null,
      params: sanitizeParams(rawStrat.params),
    }

    const settings = sanitizeBacktestSettings(rec.cfg ?? rec.settings ?? DEFAULT_BACKTEST_SETTINGS)
    const benchmark = sanitizeBenchmark(rec.b !== undefined ? rec.b : rec.benchmark)

    return { strategy, settings, benchmark }
  } catch {
    return null
  }
}

export async function buildStrategyShareUrl(
  baseUrl: string,
  payload: SharedStrategyPayload
): Promise<{ ok: true; url: string } | { ok: false; length: number; error: string }> {
  const token = await encodeSharedStrategy(payload)
  const url = new URL(baseUrl)
  url.searchParams.set('view', 'backtest')
  url.searchParams.set(STRATEGY_URL_PARAM, token)
  const href = url.toString()
  if (href.length > MAX_SHARE_URL_LENGTH) {
    return {
      ok: false,
      length: href.length,
      error: `This link is ${(href.length / 1024).toFixed(1)} kB (limit is 6 kB). Export the strategy as a JSON file instead.`,
    }
  }
  return { ok: true, url: href }
}
