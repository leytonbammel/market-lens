import { BACKTEST_REFERENCE, type FunctionRefItem } from './reference.ts'

export type ScriptTokenKind =
  | 'comment'
  | 'string'
  | 'number'
  | 'keyword'
  | 'known'
  | 'other'

export interface ScriptToken {
  kind: ScriptTokenKind
  text: string
  start: number
  end: number
}

export interface SuggestionItem {
  label: string
  detail: string
  summary: string
  isFunction: boolean
  source: 'script' | 'reference' | 'keyword'
}

export interface CallSignaturePart {
  before: string
  active: string
  after: string
}

export interface CallAtResult {
  name: string
  signature: string
  summary: string
  argIndex: number
  parts: CallSignaturePart | null
}

const KEYWORDS = new Set([
  'def',
  'return',
  'for',
  'in',
  'if',
  'else',
  'and',
  'or',
  'not',
  'True',
  'False',
])

const SUGGESTED_KEYWORDS: readonly SuggestionItem[] = [
  {
    label: 'True',
    detail: 'keyword',
    summary: 'Boolean true value.',
    isFunction: false,
    source: 'keyword',
  },
  {
    label: 'False',
    detail: 'keyword',
    summary: 'Boolean false value.',
    isFunction: false,
    source: 'keyword',
  },
  {
    label: 'return',
    detail: 'keyword',
    summary: 'Return a value from a helper function.',
    isFunction: false,
    source: 'keyword',
  },
]

const REFERENCE_BY_NAME = new Map<string, FunctionRefItem>()
const KNOWN_NAMES = new Set<string>()
const REFERENCE_SUGGESTIONS: SuggestionItem[] = []

for (const item of BACKTEST_REFERENCE) {
  REFERENCE_BY_NAME.set(item.name, item)
  if (!KEYWORDS.has(item.name)) {
    KNOWN_NAMES.add(item.name)
  }
  const isFunction = item.signature.startsWith(`${item.name}(`)
  REFERENCE_SUGGESTIONS.push({
    label: item.name,
    detail: item.signature,
    summary: item.summary,
    isFunction,
    source: 'reference',
  })
}

function isIdentStart(ch: string): boolean {
  const c = ch.charCodeAt(0)
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95
}

function isIdentPart(ch: string): boolean {
  const c = ch.charCodeAt(0)
  return (
    (c >= 65 && c <= 90) ||
    (c >= 97 && c <= 122) ||
    (c >= 48 && c <= 57) ||
    c === 95
  )
}

function isDigit(ch: string): boolean {
  const c = ch.charCodeAt(0)
  return c >= 48 && c <= 57
}

/**
 * Tokenize a backtest script into contiguous spans covering the exact input text.
 * Joining `tokens.map(t => t.text).join('')` always equals `text`.
 */
export function tokenize(text: string): ScriptToken[] {
  const tokens: ScriptToken[] = []
  const n = text.length
  let i = 0
  let otherStart = -1

  const flushOther = (end: number) => {
    if (otherStart !== -1 && end > otherStart) {
      tokens.push({
        kind: 'other',
        text: text.slice(otherStart, end),
        start: otherStart,
        end,
      })
      otherStart = -1
    }
  }

  while (i < n) {
    const ch = text[i]

    // Comment: '#' until newline (newline itself is not part of the comment)
    if (ch === '#') {
      flushOther(i)
      const start = i
      i += 1
      while (i < n && text[i] !== '\n') i += 1
      tokens.push({
        kind: 'comment',
        text: text.slice(start, i),
        start,
        end: i,
      })
      continue
    }

    // String: single or double quoted; unclosed strings end at the line end
    if (ch === '"' || ch === "'") {
      flushOther(i)
      const quote = ch
      const start = i
      i += 1
      while (i < n && text[i] !== '\n') {
        if (text[i] === '\\' && i + 1 < n && text[i + 1] !== '\n') {
          i += 2
          continue
        }
        if (text[i] === quote) {
          i += 1
          break
        }
        i += 1
      }
      tokens.push({
        kind: 'string',
        text: text.slice(start, i),
        start,
        end: i,
      })
      continue
    }

    // Identifier / keyword / known name
    if (isIdentStart(ch)) {
      const start = i
      i += 1
      while (i < n && isIdentPart(text[i])) i += 1
      const word = text.slice(start, i)
      if (KEYWORDS.has(word)) {
        flushOther(start)
        tokens.push({ kind: 'keyword', text: word, start, end: i })
      } else if (KNOWN_NAMES.has(word)) {
        flushOther(start)
        tokens.push({ kind: 'known', text: word, start, end: i })
      } else if (otherStart === -1) {
        otherStart = start
      }
      continue
    }

    // Number: digits or leading '.' followed by digit (not immediately after identifier char)
    if (isDigit(ch) || (ch === '.' && i + 1 < n && isDigit(text[i + 1]))) {
      flushOther(i)
      const start = i
      if (ch === '.') {
        i += 1
        while (i < n && isDigit(text[i])) i += 1
      } else {
        while (i < n && isDigit(text[i])) i += 1
        if (i < n && text[i] === '.' && (i + 1 >= n || !isIdentStart(text[i + 1]))) {
          i += 1
          while (i < n && isDigit(text[i])) i += 1
        }
      }
      // Optional exponent (e.g. 1e-5, 2.5E+3)
      if (i < n && (text[i] === 'e' || text[i] === 'E')) {
        let j = i + 1
        if (j < n && (text[j] === '+' || text[j] === '-')) j += 1
        if (j < n && isDigit(text[j])) {
          i = j + 1
          while (i < n && isDigit(text[i])) i += 1
        }
      }
      tokens.push({
        kind: 'number',
        text: text.slice(start, i),
        start,
        end: i,
      })
      continue
    }

    if (otherStart === -1) {
      otherStart = i
    }
    i += 1
  }

  flushOther(n)
  return tokens
}

interface ScriptDefInfo {
  name: string
  signature: string
  params: string[]
  headerEnd: number
  bodyStart: number
  bodyEnd: number
  locals: string[]
}

interface ScriptSymbols {
  topVars: string[]
  defs: ScriptDefInfo[]
}

const SYMBOL_CACHE_MAX = 4
const symbolCache = new Map<string, ScriptSymbols>()

function parseDefParams(rawParams: string): string[] {
  const params: string[] = []
  let depth = 0
  let quote: string | null = null
  let current = ''

  const pushCurrent = () => {
    const trimmed = current.trim()
    if (!trimmed) return
    const eqIdx = trimmed.indexOf('=')
    const namePart = (eqIdx >= 0 ? trimmed.slice(0, eqIdx) : trimmed).trim()
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(namePart)) {
      params.push(namePart)
    }
  }

  for (let i = 0; i < rawParams.length; i += 1) {
    const ch = rawParams[i]
    if (quote) {
      if (ch === '\\' && i + 1 < rawParams.length) {
        current += ch + rawParams[i + 1]
        i += 1
        continue
      }
      if (ch === quote) quote = null
      current += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      current += ch
      continue
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      depth += 1
      current += ch
      continue
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      depth = Math.max(0, depth - 1)
      current += ch
      continue
    }
    if (ch === ',' && depth === 0) {
      pushCurrent()
      current = ''
      continue
    }
    current += ch
  }
  pushCurrent()
  return params
}

function extractScriptSymbols(text: string): ScriptSymbols {
  const cached = symbolCache.get(text)
  if (cached) return cached

  const topVars: string[] = []
  const topVarSet = new Set<string>()
  const defs: ScriptDefInfo[] = []
  const defSet = new Set<string>()

  const lines = text.split('\n')
  let offset = 0
  let currentDef: ScriptDefInfo | null = null
  let currentDefLocals = new Set<string>()

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx]
    const lineStart = offset
    const lineEnd = offset + line.length
    offset = lineEnd + 1

    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      if (currentDef) {
        currentDef.bodyEnd = lineEnd
      }
      continue
    }

    const indent = line.length - line.trimStart().length

    // Closing a def block when returning to column 0
    if (currentDef && indent === 0) {
      currentDef = null
      currentDefLocals = new Set<string>()
    }

    // Top-level def
    if (indent === 0) {
      const defMatch = /^def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*:(.*)$/.exec(trimmed)
      if (defMatch) {
        const fnName = defMatch[1]
        const rawParams = defMatch[2].trim()
        const rest = defMatch[3]
        const params = parseDefParams(rawParams)
        const colonPos = lineStart + line.indexOf(':')
        const info: ScriptDefInfo = {
          name: fnName,
          signature: `${fnName}(${rawParams})`,
          params,
          headerEnd: colonPos + 1,
          bodyStart: colonPos + 1,
          bodyEnd: lineEnd,
          locals: [],
        }
        if (!defSet.has(fnName)) {
          defSet.add(fnName)
          defs.push(info)
        }
        // Only treat subsequent indented lines as body if there's no single-line body
        if (rest.trim().length === 0 || rest.trim().startsWith('#')) {
          currentDef = info
          currentDefLocals = new Set<string>()
        }
        continue
      }

      const assignMatch = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/.exec(trimmed)
      if (assignMatch) {
        const varName = assignMatch[1]
        if (!KEYWORDS.has(varName) && !topVarSet.has(varName)) {
          topVarSet.add(varName)
          topVars.push(varName)
        }
      }
    } else if (currentDef) {
      currentDef.bodyEnd = lineEnd
      const assignMatch = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/.exec(trimmed)
      if (assignMatch) {
        const varName = assignMatch[1]
        if (
          !KEYWORDS.has(varName) &&
          !currentDefLocals.has(varName) &&
          !currentDef.params.includes(varName)
        ) {
          currentDefLocals.add(varName)
          currentDef.locals.push(varName)
        }
      }
    }
  }

  // If a def extends to the end of the file (including trailing newlines), extend bodyEnd
  if (currentDef) {
    currentDef.bodyEnd = text.length
  }

  const result: ScriptSymbols = { topVars, defs }
  if (symbolCache.size >= SYMBOL_CACHE_MAX) {
    const firstKey = symbolCache.keys().next().value
    if (firstKey !== undefined) symbolCache.delete(firstKey)
  }
  symbolCache.set(text, result)
  return result
}

function isStringTokenClosed(tokenText: string): boolean {
  if (tokenText.length < 2) return false
  const quote = tokenText[0]
  if (tokenText[tokenText.length - 1] !== quote) return false
  let backslashes = 0
  for (let i = tokenText.length - 2; i >= 1 && tokenText[i] === '\\'; i -= 1) {
    backslashes += 1
  }
  return backslashes % 2 === 0
}

function isCaretInCommentOrString(text: string, caret: number): boolean {
  const tokens = tokenize(text)
  for (const tok of tokens) {
    if (tok.start > caret) break
    if (tok.kind === 'comment') {
      if (caret > tok.start && caret <= tok.end) return true
    } else if (tok.kind === 'string') {
      if (isStringTokenClosed(tok.text)) {
        if (caret > tok.start && caret < tok.end) return true
      } else {
        if (caret > tok.start && caret <= tok.end) return true
      }
    }
  }
  return false
}

export interface SuggestionsOptions {
  minChars?: number
}

/**
 * Compute autocomplete suggestions at `caret` in `text`.
 * By default requires at least 2 characters before the caret.
 */
export function suggestions(
  text: string,
  caret: number,
  options?: SuggestionsOptions
): SuggestionItem[] {
  const clamped = Math.max(0, Math.min(caret, text.length))
  const minChars = options?.minChars ?? 2

  // Nothing when the caret is in the middle of a word
  if (clamped < text.length && isIdentPart(text[clamped])) {
    return []
  }

  // Scan backwards for identifier / digit run directly before the caret
  let wordStart = clamped
  while (wordStart > 0 && isIdentPart(text[wordStart - 1])) {
    wordStart -= 1
  }
  const word = text.slice(wordStart, clamped)

  // Nothing after a digit (e.g. "12|" or "12sm|")
  if (word.length > 0 && isDigit(word[0])) {
    return []
  }

  if (word.length < minChars) {
    return []
  }

  // Nothing inside a comment or string
  if (isCaretInCommentOrString(text, clamped)) {
    return []
  }

  const symbols = extractScriptSymbols(text)
  const scriptItems: SuggestionItem[] = []
  const seenScript = new Set<string>()

  // Inside a function: its parameters and local assignments first
  const enclosingDef = symbols.defs.find(
    (d) => clamped >= d.bodyStart && clamped <= d.bodyEnd
  )
  if (enclosingDef) {
    for (const p of enclosingDef.params) {
      if (!seenScript.has(p)) {
        seenScript.add(p)
        scriptItems.push({
          label: p,
          detail: 'from this script',
          summary: `Parameter of ${enclosingDef.name}.`,
          isFunction: false,
          source: 'script',
        })
      }
    }
    for (const loc of enclosingDef.locals) {
      if (!seenScript.has(loc)) {
        seenScript.add(loc)
        scriptItems.push({
          label: loc,
          detail: 'from this script',
          summary: 'Variable from this script.',
          isFunction: false,
          source: 'script',
        })
      }
    }
  }

  for (const fn of symbols.defs) {
    if (!seenScript.has(fn.name)) {
      seenScript.add(fn.name)
      scriptItems.push({
        label: fn.name,
        detail: fn.signature,
        summary: 'Function from this script.',
        isFunction: true,
        source: 'script',
      })
    }
  }

  for (const v of symbols.topVars) {
    if (!seenScript.has(v)) {
      seenScript.add(v)
      scriptItems.push({
        label: v,
        detail: 'from this script',
        summary: 'Variable from this script.',
        isFunction: false,
        source: 'script',
      })
    }
  }

  const builtIns: SuggestionItem[] = [...REFERENCE_SUGGESTIONS, ...SUGGESTED_KEYWORDS]
  const q = word.toLowerCase()

  const prefixScript: SuggestionItem[] = []
  const prefixBuiltin: SuggestionItem[] = []
  const containsScript: SuggestionItem[] = []
  const containsBuiltin: SuggestionItem[] = []

  const seenLabels = new Set<string>()

  for (const item of scriptItems) {
    const lower = item.label.toLowerCase()
    if (q === '' || lower.startsWith(q)) {
      prefixScript.push(item)
      seenLabels.add(item.label)
    } else if (lower.includes(q)) {
      containsScript.push(item)
      seenLabels.add(item.label)
    }
  }

  for (const item of builtIns) {
    if (seenLabels.has(item.label)) continue
    const lower = item.label.toLowerCase()
    if (q === '' || lower.startsWith(q)) {
      prefixBuiltin.push(item)
      seenLabels.add(item.label)
    } else if (lower.includes(q)) {
      containsBuiltin.push(item)
      seenLabels.add(item.label)
    }
  }

  const combined = [
    ...prefixScript,
    ...prefixBuiltin,
    ...containsScript,
    ...containsBuiltin,
  ]

  // Nothing left to complete: the only match is the word typed, and it needs no bracket
  if (
    word.length > 0 &&
    combined.length === 1 &&
    combined[0].label === word &&
    (!combined[0].isFunction || text[clamped] === '(')
  ) {
    return []
  }

  return combined.slice(0, 8)
}

/**
 * Split a function signature into (before, active, after) for the given 0-based argIndex.
 */
function splitSignatureArg(signature: string, argIndex: number): CallSignaturePart | null {
  const openIdx = signature.indexOf('(')
  const closeIdx = signature.lastIndexOf(')')
  if (openIdx === -1 || closeIdx <= openIdx) return null

  const inside = signature.slice(openIdx + 1, closeIdx)
  if (!inside.trim()) return null

  const spans: Array<{ start: number; end: number; text: string }> = []
  let quote: string | null = null
  let segStart = 0

  const addSpan = (rawStart: number, rawEnd: number) => {
    let s = rawStart
    let e = rawEnd
    while (s < e && (inside[s] === ' ' || inside[s] === '[')) s += 1
    while (e > s && (inside[e - 1] === ' ' || inside[e - 1] === ']' || inside[e - 1] === '[')) e -= 1
    if (e > s) {
      spans.push({ start: openIdx + 1 + s, end: openIdx + 1 + e, text: inside.slice(s, e) })
    }
  }

  for (let i = 0; i < inside.length; i += 1) {
    const ch = inside[i]
    if (quote) {
      if (ch === '\\' && i + 1 < inside.length) {
        i += 1
        continue
      }
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === ',') {
      addSpan(segStart, i)
      segStart = i + 1
    }
  }
  addSpan(segStart, inside.length)

  if (spans.length === 0) return null

  let targetIdx = argIndex
  if (targetIdx >= spans.length) {
    if (spans[spans.length - 1].text === '...') {
      targetIdx = spans.length - 1
    } else {
      return null
    }
  }

  const span = spans[targetIdx]
  return {
    before: signature.slice(0, span.start),
    active: signature.slice(span.start, span.end),
    after: signature.slice(span.end),
  }
}

interface BracketFrame {
  kind: '(' | '[' | '{'
  name: string | null
  argIndex: number
}

/**
 * Find the innermost open function call surrounding `caret` and the 0-based
 * index of the current argument. Returns null when there is none or the name is unknown.
 */
export function callAt(text: string, caret: number): CallAtResult | null {
  const clamped = Math.max(0, Math.min(caret, text.length))
  if (clamped === 0) return null

  const stack: BracketFrame[] = []
  let i = 0
  let prevWord: string | null = null
  let prevPrevWord: string | null = null

  while (i < clamped) {
    const ch = text[i]

    // Skip comments
    if (ch === '#') {
      while (i < clamped && text[i] !== '\n') i += 1
      continue
    }

    // Skip strings (unclosed ends at newline)
    if (ch === '"' || ch === "'") {
      const quote = ch
      i += 1
      while (i < clamped && text[i] !== '\n') {
        if (text[i] === '\\' && i + 1 < clamped && text[i + 1] !== '\n') {
          i += 2
          continue
        }
        if (text[i] === quote) {
          i += 1
          break
        }
        i += 1
      }
      prevPrevWord = prevWord
      prevWord = null
      continue
    }

    // Identifier
    if (isIdentStart(ch)) {
      const start = i
      i += 1
      while (i < text.length && isIdentPart(text[i])) i += 1
      if (i <= clamped) {
        prevPrevWord = prevWord
        prevWord = text.slice(start, i)
      }
      continue
    }

    // Whitespace (spaces/tabs keep prevWord so `sma (` still resolves; newlines reset)
    if (ch === ' ' || ch === '\t') {
      i += 1
      continue
    }
    if (ch === '\n' || ch === '\r') {
      prevPrevWord = null
      prevWord = null
      i += 1
      continue
    }

    if (ch === '(') {
      const isCallName =
        prevWord !== null &&
        !KEYWORDS.has(prevWord) &&
        prevPrevWord !== 'def'
      stack.push({
        kind: '(',
        name: isCallName ? prevWord : null,
        argIndex: 0,
      })
      prevPrevWord = null
      prevWord = null
      i += 1
      continue
    }

    if (ch === '[' || ch === '{') {
      stack.push({ kind: ch, name: null, argIndex: 0 })
      prevPrevWord = null
      prevWord = null
      i += 1
      continue
    }

    if (ch === ',') {
      if (stack.length > 0) {
        stack[stack.length - 1].argIndex += 1
      }
      prevPrevWord = null
      prevWord = null
      i += 1
      continue
    }

    if (ch === ')' || ch === ']' || ch === '}') {
      if (stack.length > 0) {
        stack.pop()
      }
      prevPrevWord = null
      prevWord = null
      i += 1
      continue
    }

    prevPrevWord = null
    prevWord = null
    i += 1
  }

  // Find innermost call frame (ignoring grouping parens / brackets)
  let callFrame: BracketFrame | null = null
  for (let s = stack.length - 1; s >= 0; s -= 1) {
    if (stack[s].kind === '(' && stack[s].name !== null) {
      callFrame = stack[s]
      break
    }
  }

  if (!callFrame || !callFrame.name) return null

  const refItem = REFERENCE_BY_NAME.get(callFrame.name)
  if (refItem && refItem.signature.startsWith(`${refItem.name}(`)) {
    return {
      name: refItem.name,
      signature: refItem.signature,
      summary: refItem.summary,
      argIndex: callFrame.argIndex,
      parts: splitSignatureArg(refItem.signature, callFrame.argIndex),
    }
  }

  // Also check script-defined functions (`def f(...)`)
  const symbols = extractScriptSymbols(text)
  const defFn = symbols.defs.find((d) => d.name === callFrame.name)
  if (defFn) {
    return {
      name: defFn.name,
      signature: defFn.signature,
      summary: 'Function from this script.',
      argIndex: callFrame.argIndex,
      parts: splitSignatureArg(defFn.signature, callFrame.argIndex),
    }
  }

  return null
}

/**
 * Find the start offset of the identifier directly before `caret`.
 */
export function wordStartBeforeCaret(text: string, caret: number): number {
  const clamped = Math.max(0, Math.min(caret, text.length))
  let start = clamped
  while (start > 0 && isIdentPart(text[start - 1])) {
    start -= 1
  }
  return start
}

/** Whether a typed ")" should step over the one after the caret: it is there already and the line is balanced. */
export function stepsOverParen(text: string, caret: number): boolean {
  if (text[caret] !== ')' || isCaretInCommentOrString(text, caret)) return false
  const from = text.lastIndexOf('\n', caret - 1) + 1
  const to = text.indexOf('\n', caret)
  let depth = 0
  for (const tok of tokenize(text.slice(from, to === -1 ? text.length : to))) {
    if (tok.kind !== 'other') continue
    for (const ch of tok.text) {
      if (ch === '(') depth += 1
      else if (ch === ')') depth -= 1
    }
  }
  return depth === 0
}
