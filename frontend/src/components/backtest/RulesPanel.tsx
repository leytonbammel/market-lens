import React from 'react'
import type { RuleActivity } from '../../api/backtestApi.ts'
import {
  formatRuleLabel,
  formatRuleShare,
  normalizeRules,
  RULES_METHOD_LINE,
} from '../../utils/backtest/rules.ts'

export interface RulesPanelProps {
  rules: RuleActivity[] | null | undefined
}

export default function RulesPanel({ rules }: RulesPanelProps) {
  const rows = normalizeRules(rules)
  if (rows.length === 0) return null

  return (
    <div className="bt-rules-panel">
      <h3 className="bt-section-title">How often each rule was true</h3>
      <div
        className="table-scroll"
        role="region"
        aria-label="How often each rule was true"
        tabIndex={0}
      >
        <table className="stats-table bt-rules-table">
          <caption className="sr-only">
            Share of trading days on which each strategy rule and condition was true
          </caption>
          <thead>
            <tr>
              <th scope="col">Rule or condition</th>
              <th scope="col" className="is-num bt-rules-col-share">
                Share of days true
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((rule) => {
              const parts = Array.isArray(rule.parts) ? rule.parts : []
              return (
                <React.Fragment key={rule.rule}>
                  <tr className="bt-rule-row">
                    <th scope="row" className="bt-rule-name">
                      {formatRuleLabel(rule)}
                    </th>
                    <td className="is-num mono bt-rule-share">
                      {formatRuleShare(rule.share)}
                    </td>
                  </tr>
                  {parts.map((part, idx) => (
                    <tr key={`${rule.rule}-part-${idx}`} className="bt-rule-part-row">
                      <th scope="row" className="bt-rule-part mono">
                        {part.text}
                      </th>
                      <td className="is-num mono bt-rule-share">
                        {formatRuleShare(part.share)}
                      </td>
                    </tr>
                  ))}
                </React.Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="bt-footnote">{RULES_METHOD_LINE}</p>
    </div>
  )
}
