import { describe, expect, it } from 'vitest'
import { BACKTEST_REFERENCE } from '../src/utils/backtest/reference.ts'
import {
  callAt,
  stepsOverParen,
  suggestions,
  tokenize,
  wordStartBeforeCaret,
} from '../src/utils/backtest/scriptAssist.ts'

describe('tokenize', () => {
  it('round-trips arbitrary inputs exactly', () => {
    const samples = [
      '',
      '   \n\t\n',
      '# just a comment',
      'x = "unclosed string\ny = 42',
      "a = 'escaped \\' quote' + \"double \\\" quote\"",
      'def gap(x, n=20):\n    return (x - sma(x, n)) / sma(x, n)\n',
      'enter(close > sma(close, 200) and not False)\nallocate("slots") # rule\n',
      'vals = [0.05, .5, 1e-5, 2.5E+3, 100]',
      'foo1 = close + volume * 2.0 # def return sma',
      'weird @#$% ^&* () [] {} : ; , .',
    ]
    for (const sample of samples) {
      const tokens = tokenize(sample)
      expect(tokens.map((t) => t.text).join('')).toBe(sample)
      let pos = 0
      for (const tok of tokens) {
        expect(tok.start).toBe(pos)
        expect(tok.end).toBe(pos + tok.text.length)
        pos = tok.end
      }
      expect(pos).toBe(sample.length)
    }
  })

  it('classifies comments, strings (including unclosed), numbers, keywords, known names, and other', () => {
    const script = [
      '# trend rule',
      'def helper(x, n=20):',
      '    return sma(x, n) if True else False',
      's = "SPY"',
      'u = "unclosed',
      'ok = close > 0.05 and not False or volume >= 1e3',
    ].join('\n')

    const tokens = tokenize(script)
    const byKind = (kind: string) => tokens.filter((t) => t.kind === kind).map((t) => t.text)

    expect(byKind('comment')).toEqual(['# trend rule'])
    expect(byKind('string')).toEqual(['"SPY"', '"unclosed'])
    expect(byKind('number')).toEqual(['20', '0.05', '1e3'])
    expect(byKind('keyword')).toEqual([
      'def',
      'return',
      'if',
      'True',
      'else',
      'False',
      'and',
      'not',
      'False',
      'or',
    ])
    expect(byKind('known')).toEqual(['sma', 'close', 'volume'])
  })

  it('recognizes all keywords and does not split identifiers containing digits', () => {
    const script = 'for i in foo1: if a and b or not c: return True else False'
    const tokens = tokenize(script)
    expect(tokens.filter((t) => t.kind === 'keyword').map((t) => t.text)).toEqual([
      'for',
      'in',
      'if',
      'and',
      'or',
      'not',
      'return',
      'True',
      'else',
      'False',
    ])
    expect(tokens.filter((t) => t.kind === 'number')).toEqual([])
  })

  it('recognizes every non-keyword BACKTEST_REFERENCE name as known', () => {
    const names = BACKTEST_REFERENCE.map((r) => r.name).filter((n) => n !== 'def')
    const tokens = tokenize(names.join(' '))
    const known = tokens.filter((t) => t.kind === 'known').map((t) => t.text)
    expect(known).toEqual(names)
  })
})

describe('suggestions', () => {
  it('requires at least 2 characters by default, or fewer with minChars option', () => {
    expect(suggestions('s', 1)).toEqual([])
    expect(suggestions('', 0)).toEqual([])
    expect(suggestions('s', 1, { minChars: 0 }).length).toBeGreaterThan(0)
    expect(suggestions('', 0, { minChars: 0 }).length).toBe(8)
    const sm = suggestions('sm', 2)
    expect(sm.some((item) => item.label === 'sma')).toBe(true)
  })

  it('returns nothing inside comments, inside strings, after a digit, or in the middle of a word', () => {
    expect(suggestions('# sm', 4)).toEqual([])
    expect(suggestions('"sm"', 3)).toEqual([])
    expect(suggestions('"sm', 3)).toEqual([])
    expect(suggestions("'sm'", 3)).toEqual([])
    expect(suggestions('12', 2)).toEqual([])
    expect(suggestions('12', 2, { minChars: 0 })).toEqual([])
    expect(suggestions('12sm', 4)).toEqual([])
    expect(suggestions('sma', 2)).toEqual([]) // caret in middle of word
  })

  it('returns nothing when the only match is exactly the word typed, unless a function still needs its bracket', () => {
    expect(suggestions('zscore', 6).map((i) => i.label)).toEqual(['zscore'])
    expect(suggestions('zscore(close, 5)', 6)).toEqual([])
    expect(suggestions('True', 4)).toEqual([])
    expect(suggestions('False', 5)).toEqual([])
    // 'return' also prefixes 'returns', so it still offers both
    expect(suggestions('return', 6).map((i) => i.label)).toEqual(['returns', 'return'])
  })

  it('orders prefix matches before contains matches, script names before reference, and caps at 8', () => {
    const script = [
      'sm_fast = sma(close, 20)',
      'def sm_gap(x, n=20):',
      '    return x - sma(x, n)',
      'x = sm',
    ].join('\n')
    const items = suggestions(script, script.length)
    expect(items.length).toBeLessThanOrEqual(8)
    expect(items[0].label).toBe('sm_gap')
    expect(items[0].detail).toBe('sm_gap(x, n=20)')
    expect(items[0].isFunction).toBe(true)
    expect(items[1].label).toBe('sm_fast')
    expect(items[1].detail).toBe('from this script')
    expect(items[1].isFunction).toBe(false)
    expect(items[2].label).toBe('sma')
    expect(items[2].detail).toBe('sma(x, n)')
    expect(items[2].isFunction).toBe(true)
  })

  it('suggests function parameters only inside that function', () => {
    const script = [
      'def gap(price_series, lookback=20):',
      '    return sma(pr',
      '',
      'y = pr',
    ].join('\n')

    const insideCaret = script.indexOf('sma(pr') + 'sma(pr'.length
    const inside = suggestions(script, insideCaret)
    expect(inside.some((i) => i.label === 'price_series' && i.detail === 'from this script')).toBe(
      true
    )

    const outside = suggestions(script, script.length)
    expect(outside.some((i) => i.label === 'price_series')).toBe(false)
  })

  it('includes True, False, and return keywords and case-insensitive matches', () => {
    expect(suggestions('tr', 2).some((i) => i.label === 'True')).toBe(true)
    expect(suggestions('fa', 2).some((i) => i.label === 'False')).toBe(true)
    expect(suggestions('ret', 3).some((i) => i.label === 'return')).toBe(true)
    expect(suggestions('SM', 2).some((i) => i.label === 'sma')).toBe(true)
  })

  it('includes substring matches after prefix matches', () => {
    const items = suggestions('short', 5)
    expect(items.map((i) => i.label)).toEqual(['enter_short', 'exit_short'])
  })
})

describe('callAt', () => {
  it('finds the innermost open call and argument index', () => {
    const text = 'enter(close > sma(close, 200))'
    expect(callAt(text, text.indexOf('sma(') + 4)).toMatchObject({
      name: 'sma',
      signature: 'sma(x, n)',
      argIndex: 0,
      parts: { before: 'sma(', active: 'x', after: ', n)' },
    })
    expect(callAt(text, text.indexOf('200'))).toMatchObject({
      name: 'sma',
      argIndex: 1,
      parts: { before: 'sma(x, ', active: 'n', after: ')' },
    })
    expect(callAt(text, text.length - 1)).toMatchObject({
      name: 'enter',
      argIndex: 0,
    })
    expect(callAt(text, text.length)).toBeNull()
  })

  it('skips strings, comments, and nested brackets across lines', () => {
    const text = [
      'plot(',
      '    sma(close, 20), # ignore , ( ) here',
      '    "a, b (c)"',
      ')',
    ].join('\n')
    const atString = text.indexOf('"a, b') + 4
    expect(callAt(text, atString)).toMatchObject({
      name: 'plot',
      argIndex: 1,
      parts: { before: 'plot(x, ', active: '"name"', after: ')' },
    })

    const nestedBrackets = 'where([1, 2, 3], close, 0)'
    expect(callAt(nestedBrackets, nestedBrackets.indexOf('close'))).toMatchObject({
      name: 'where',
      argIndex: 1,
      parts: { before: 'where(cond, ', active: 'a', after: ', b)' },
    })
  })

  it('returns null for unknown function names, grouping parens, or def headers', () => {
    expect(callAt('unknown_fn(close, ', 18)).toBeNull()
    expect(callAt('enter(unknown_fn(close, ', 24)).toBeNull()
    expect(callAt('(close + 1', 10)).toBeNull()
    expect(callAt('def gap(x, ', 11)).toBeNull()
  })

  it('handles optional args and variadic signatures', () => {
    expect(callAt('drawdown(close, ', 16)).toMatchObject({
      name: 'drawdown',
      argIndex: 1,
      parts: { before: 'drawdown(x[, ', active: 'n', after: '])' },
    })
    expect(callAt('min(a, b, c, ', 13)).toMatchObject({
      name: 'min',
      argIndex: 3,
      parts: { before: 'min(a, b, ', active: '...', after: ')' },
    })
  })

  it('resolves script-defined helper functions', () => {
    const text = 'def gap(x, n=20):\n    return x\n\ny = gap(close, '
    expect(callAt(text, text.length)).toMatchObject({
      name: 'gap',
      signature: 'gap(x, n=20)',
      argIndex: 1,
      parts: { before: 'gap(x, ', active: 'n=20', after: ')' },
    })
  })
})

describe('wordStartBeforeCaret', () => {
  it('returns start offset of identifier before caret', () => {
    expect(wordStartBeforeCaret('enter(sm', 8)).toBe(6)
    expect(wordStartBeforeCaret('sma(', 4)).toBe(4)
  })
})

describe('stepsOverParen', () => {
  const at = (marked: string) => stepsOverParen(marked.replace('|', ''), marked.indexOf('|'))
  it('steps over a closing bracket only when the line is balanced', () => {
    expect(at('sma(close|)')).toBe(true)
    expect(at('enter(sma(close, 5|))\nexit(')).toBe(true)
    expect(at('enter(sma(close|)')).toBe(false) // one is still missing
    expect(at('sma(close|')).toBe(false)
    expect(at('plot(close, "a|)")')).toBe(false)
    expect(at('plot("(", close|)')).toBe(true)
  })
})

describe('the current argument of a signature with optional parts', () => {
  it('is shown without the bracket that opens the optional part', () => {
    expect(callAt('drawdown(', 9)?.parts?.active).toBe('x')
    for (const item of BACKTEST_REFERENCE) {
      for (const commas of ['', ',', ',,', ',,,', ',,,,']) {
        const text = `${item.name}(${commas}`
        expect(callAt(text, text.length)?.parts?.active ?? '').not.toMatch(/[[\]]/)
      }
    }
  })
})
