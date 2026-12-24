import type { BlocksResponse, CheckRequest } from '../../api/backtestApi.ts'
import { compileBlocks, sanitizeBlocks, validateBlocks, type BlockStrategy } from './blocks.ts'

export type PostBlocks = (request: CheckRequest, signal?: AbortSignal) => Promise<BlocksResponse>

export const CONVERT_TIMEOUT_MS = 15_000
export const LESS_DATA_REASON =
  'Blocks would load less price history or fewer series than this script, so results could differ.'

/**
 * The parameter values to ask with: the checked, resolved ones only when the check belongs to the
 * script as it is now (it may still be the answer for the previous script), else the stored ones.
 */
export function paramsToAsk(
  checkIsCurrent: boolean,
  checkOk: boolean,
  resolved: Record<string, number>,
  stored: Record<string, number>
): Record<string, number> {
  return checkIsCurrent && checkOk ? resolved : stored
}

export type ScriptToBlocksResult =
  | { ok: true; blocks: BlockStrategy; plots: boolean }
  | { ok: false; kind: 'refused' | 'script' | 'network'; reason: string }

export const NOT_THE_SAME_REASON = 'Blocks cannot say exactly the same as this script.'
export const NETWORK_REASON =
  'Could not reach the server to check the script. Your script is unchanged. Try again.'

function scriptErrorReason(error: { message: string; line: number | null }): string {
  return error.line !== null ? `Line ${error.line}: ${error.message}` : error.message
}

const notTheSame = (): ScriptToBlocksResult => ({
  ok: false,
  kind: 'refused',
  reason: NOT_THE_SAME_REASON,
})

/**
 * Ask for the script as blocks, then check that the blocks ask for exactly the same:
 * compile them, post the result and compare the two marks. Blocks that fail the check are never returned.
 */
export async function scriptToBlocks(
  script: string,
  params: Record<string, number>,
  rawPost: PostBlocks,
  timeoutMs = CONVERT_TIMEOUT_MS
): Promise<ScriptToBlocksResult> {
  // One limit for both calls: a hanging request ends as a network failure.
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error('timeout'))
    }, timeoutMs)
  })
  timeout.catch(() => undefined)
  const post: PostBlocks = (request) => Promise.race([rawPost(request, controller.signal), timeout])
  try {
    return await convert(script, params, post)
  } finally {
    clearTimeout(timer)
  }
}

async function convert(
  script: string,
  params: Record<string, number>,
  post: PostBlocks
): Promise<ScriptToBlocksResult> {
  let first: BlocksResponse
  try {
    first = await post({ script, params })
  } catch {
    return { ok: false, kind: 'network', reason: NETWORK_REASON }
  }
  if (!first.ok) {
    return { ok: false, kind: 'script', reason: scriptErrorReason(first.error) }
  }
  if (first.blocks === null || first.blocks === undefined) {
    return {
      ok: false,
      kind: 'refused',
      reason: first.reason && first.reason.trim() ? first.reason : NOT_THE_SAME_REASON,
    }
  }
  if (first.mark === null || first.mark === undefined) return notTheSame()

  const blocks = sanitizeBlocks(first.blocks)
  if (!blocks) return notTheSame()
  let compiled: string
  try {
    if (validateBlocks(blocks).length > 0) return notTheSame()
    compiled = compileBlocks(blocks)
  } catch {
    return notTheSame()
  }

  let second: BlocksResponse
  try {
    second = await post({ script: compiled, params: {} })
  } catch {
    return { ok: false, kind: 'network', reason: NETWORK_REASON }
  }
  if (!second.ok || second.mark === null || second.mark === undefined) return notTheSame()
  if (second.mark !== first.mark) {
    const loadsMore = first.plots === true || /\bseries\s*\(/.test(script) || /\bplot\s*\(/.test(script)
    return loadsMore
      ? { ok: false, kind: 'refused', reason: LESS_DATA_REASON }
      : notTheSame()
  }
  return { ok: true, blocks, plots: first.plots === true }
}
