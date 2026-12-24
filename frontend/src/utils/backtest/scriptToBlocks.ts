import type { BlocksResponse, CheckRequest } from '../../api/backtestApi.ts'
import { compileBlocks, sanitizeBlocks, validateBlocks, type BlockStrategy } from './blocks.ts'

export type PostBlocks = (request: CheckRequest) => Promise<BlocksResponse>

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
  if (second.mark !== first.mark) return notTheSame()
  return { ok: true, blocks, plots: first.plots === true }
}
