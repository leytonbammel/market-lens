import type { RuleActivity, RuleName } from '../../api/backtestApi.ts'
import { DASH } from './results.ts'

export const RULES_METHOD_LINE =
  "Counted over every asset's trading days in the test. A rule can be true on days when nothing happens, for example while the asset is already held."

const RULE_NAMES: Record<RuleName, string> = {
  enter: 'Enter',
  exit: 'Exit',
  enter_short: 'Enter short',
  exit_short: 'Exit short',
}

export function normalizeRules(rules: RuleActivity[] | null | undefined): RuleActivity[] {
  return Array.isArray(rules) ? rules : []
}

export function formatRuleName(rule: RuleName | string): string {
  if (rule in RULE_NAMES) {
    return RULE_NAMES[rule as RuleName]
  }
  const clean = rule.replace(/_/g, ' ').trim()
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : rule
}

export function formatRuleLabel(rule: Pick<RuleActivity, 'rule' | 'join' | 'parts'>): string {
  const name = formatRuleName(rule.rule)
  const hasParts = Array.isArray(rule.parts) && rule.parts.length > 0
  if (!hasParts || !rule.join) return name
  if (rule.join === 'and') return `${name}: all of these`
  if (rule.join === 'or') return `${name}: any of these`
  return name
}

export function formatRuleShare(share: number | null | undefined): string {
  if (share === null || share === undefined || !Number.isFinite(share)) return DASH
  if (share === 0) return '0%'
  if (share > 0 && share < 0.01) return 'under 1%'
  if (share > 0.99 && share < 1) return 'over 99%'
  return `${Math.round(share * 100)}%`
}
