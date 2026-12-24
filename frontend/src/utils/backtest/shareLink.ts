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
export const MAX_INFLATED_BYTES = 200_000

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

/**
 * Pipe `input` through a TransformStream while reading concurrently to avoid
 * backpressure deadlocks in browsers, stopping early if output exceeds `maxBytes`.
 */
async function transformBytesCapped(
  stream: TransformStream<Uint8Array, Uint8Array>,
  input: Uint8Array,
  maxBytes: number
): Promise<Uint8Array | null> {
  const writer = stream.writable.getWriter()
  const reader = stream.readable.getReader()

  const writePromise = (async () => {
    try {
      await writer.write(input)
      await writer.close()
    } catch {
      // Reader may have cancelled early (e.g. cap exceeded or corrupt stream)
    }
  })()

  const chunks: Uint8Array[] = []
  let total = 0
  let exceeded = false

  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (value) {
        total += value.byteLength
        if (total > maxBytes) {
          exceeded = true
          await reader.cancel().catch(() => {})
          await writer.abort().catch(() => {})
          break
        }
        chunks.push(value)
      }
    }
  } catch {
    await writer.abort().catch(() => {})
    await writePromise
    return null
  }

  await writePromise
  if (exceeded) return null

  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

async function compressDeflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null
  try {
    const cs = new CompressionStream('deflate-raw') as unknown as TransformStream<
      Uint8Array,
      Uint8Array
    >
    return await transformBytesCapped(cs, bytes, MAX_INFLATED_BYTES)
  } catch {
    return null
  }
}

async function decompressDeflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null
  try {
    const ds = new DecompressionStream('deflate-raw') as unknown as TransformStream<
      Uint8Array,
      Uint8Array
    >
    return await transformBytesCapped(ds, bytes, MAX_INFLATED_BYTES)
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
      script:
        payload.strategy.kind === 'script'
          ? payload.strategy.script.slice(0, MAX_SCRIPT_LENGTH)
          : undefined,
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
      const bytes = base64UrlToBytes(token)
      rawBytes = (await decompressDeflateRaw(bytes)) ?? bytes
    }
    if (!rawBytes || rawBytes.byteLength > MAX_INFLATED_BYTES) return null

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
    if (rawKind === 'blocks' && blocks === null) return null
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
