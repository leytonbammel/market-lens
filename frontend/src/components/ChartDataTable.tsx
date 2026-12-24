import React from 'react'
import type { ChartAlternativeData } from '../utils/chartAlt.ts'

export interface ChartDataTableProps {
  alt: ChartAlternativeData | null
  toggleLabel?: string
}

/**
 * Keyboard- and screen-reader-accessible text + table alternative for a chart.
 * Kept collapsed by default (and hidden in print) so the terminal layout stays dense.
 */
export default function ChartDataTable({ alt, toggleLabel }: ChartDataTableProps) {
  if (!alt || alt.rows.length === 0) return null

  const label =
    toggleLabel ?? `View data table (${alt.rows.length} ${alt.rows.length === 1 ? 'row' : 'rows'})`

  return (
    <details className="chart-alt">
      <summary className="chart-alt-summary">{label}</summary>
      <div className="chart-alt-body">
        <p className="chart-alt-desc">{alt.summary}</p>
        <div
          className="table-scroll chart-alt-scroll"
          role="region"
          aria-label={alt.caption}
          tabIndex={0}
        >
          <table className="stats-table compact-table">
            <caption className="sr-only">{alt.caption}</caption>
            <thead>
              <tr>
                {alt.columns.map((col) => (
                  <th
                    key={col.key}
                    scope="col"
                    className={col.align === 'right' ? 'is-num' : undefined}
                  >
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {alt.rows.map((row) => (
                <tr key={row.id}>
                  {alt.columns.map((col, colIdx) => {
                    const classes = [
                      col.align === 'right' ? 'is-num' : '',
                      col.mono ? 'mono' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')
                    const content = row.cells[col.key] ?? '—'
                    if (colIdx === 0) {
                      return (
                        <th key={col.key} scope="row" className={classes || undefined}>
                          {content}
                        </th>
                      )
                    }
                    return (
                      <td key={col.key} className={classes || undefined}>
                        {content}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {alt.footnote ? <p className="table-footnote">{alt.footnote}</p> : null}
      </div>
    </details>
  )
}
