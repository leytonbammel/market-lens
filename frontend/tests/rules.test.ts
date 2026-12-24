import { describe, expect, it } from 'vitest'
import {
  formatRuleLabel,
  formatRuleName,
  formatRuleShare,
  normalizeRules,
  RULES_METHOD_LINE,
} from '../src/utils/backtest/rules.ts'
import { DASH } from '../src/utils/backtest/results.ts'

describe('backtest rules formatting and naming', () => {
  it('formats shares across edge cases', () => {
    expect(formatRuleShare(0)).toBe('0%')
    expect(formatRuleShare(0.004)).toBe('under 1%')
    expect(formatRuleShare(0.01)).toBe('1%')
    expect(formatRuleShare(0.426)).toBe('43%')
    expect(formatRuleShare(0.99)).toBe('99%')
    expect(formatRuleShare(0.996)).toBe('over 99%')
    expect(formatRuleShare(1)).toBe('100%')
    expect(formatRuleShare(null)).toBe(DASH)
    expect(formatRuleShare(undefined)).toBe(DASH)
    expect(formatRuleShare(Number.NaN)).toBe(DASH)
  })

  it('names all four rule types in plain words', () => {
    expect(formatRuleName('enter')).toBe('Enter')
    expect(formatRuleName('exit')).toBe('Exit')
    expect(formatRuleName('enter_short')).toBe('Enter short')
    expect(formatRuleName('exit_short')).toBe('Exit short')
  })

  it('formats rule labels for both joins and without parts', () => {
    expect(
      formatRuleLabel({
        rule: 'enter',
        join: 'and',
        parts: [
          { text: 'close > sma(close, 200)', share: 0.64 },
          { text: 'rsi(close, 14) < 30', share: 0.12 },
        ],
      })
    ).toBe('Enter: all of these')

    expect(
      formatRuleLabel({
        rule: 'exit',
        join: 'or',
        parts: [
          { text: 'close < sma(close, 200)', share: 0.36 },
          { text: 'rsi(close, 14) > 70', share: 0.08 },
        ],
      })
    ).toBe('Exit: any of these')

    expect(
      formatRuleLabel({
        rule: 'enter_short',
        join: null,
        parts: [],
      })
    ).toBe('Enter short')

    expect(
      formatRuleLabel({
        rule: 'exit_short',
        join: 'and',
        parts: [],
      })
    ).toBe('Exit short')
  })

  it('treats missing or null rules field as an empty list', () => {
    expect(normalizeRules(undefined)).toEqual([])
    expect(normalizeRules(null)).toEqual([])
    expect(normalizeRules([])).toEqual([])
    expect(
      normalizeRules([{ rule: 'enter', share: 0.5, join: null, parts: [] }])
    ).toHaveLength(1)
  })

  it('uses plain, non-advice method wording', () => {
    expect(RULES_METHOD_LINE).toBe(
      "Counted over every asset's trading days in the test. A rule can be true on days when nothing happens, for example while the asset is already held."
    )
  })
})
