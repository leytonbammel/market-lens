import { useMemo, useState } from 'react'
import type { PortfolioResponse } from '../api/marketApi.ts'
import { formatSignedPercent, getSignedTone } from '../utils/assetStats.ts'
import { formatSigned } from '../utils/numbers.ts'
import {
  buildCalendarReturnRows,
  getCalendarVisibility,
  type CalendarPeriod,
} from '../utils/portfolio.ts'
import Card, { type CardProps } from './Card.tsx'
import MethodDisclosure from './MethodDisclosure.tsx'

function numberClass(value: number | null): string {
  return `is-num mono tone-${getSignedTone(value)}`
}

type CardState = Pick<
  CardProps,
  'id' | 'status' | 'loadingMessage' | 'emptyMessage' | 'errorMessage' | 'onRetry' | 'updating'
>

export default function CalendarReturnsCard({
  data,
  ...card
}: CardState & { data: PortfolioResponse | undefined }) {
  const [period, setPeriod] = useState<CalendarPeriod>('monthly')
  const [showAll, setShowAll] = useState(false)
  const hasMonths = (data?.calendar_returns.monthly.length ?? 0) > 0
  const shown = hasMonths ? period : 'yearly'
  const rows = useMemo(() => (data ? buildCalendarReturnRows(data, shown) : []), [data, shown])
  const visibility = getCalendarVisibility(rows.length, shown, showAll)
  // From the answer, which may still be about the previous benchmark.
  const benchmark = data?.benchmark && !data.benchmark.reason ? data.benchmark.ticker : null
  const isReady = card.status === 'ready'
  const noun = shown === 'monthly' ? 'month' : 'year'
  const count = rows.length > 0 ? `, ${rows.length} ${noun}${rows.length === 1 ? '' : 's'}` : ''
  const hasGap = benchmark !== null && rows.some((row) => row.benchmark === null)
  const hasOtherDates = rows.some((row) => row.benchmarkSpan && row.benchmarkSpan !== row.span)

  return (
    <Card
      {...card}
      title="Calendar Returns"
      subtitle={`Portfolio${benchmark ? ` and ${benchmark}` : ''}${count}, newest first`}
      status={isReady && rows.length === 0 ? 'empty' : card.status}
      emptyMessage={
        isReady ? 'The range is too short for a calendar return.' : card.emptyMessage
      }
      actions={
        isReady && hasMonths ? (
          <div className="segmented" role="group" aria-label="Calendar return period">
            {(['monthly', 'yearly'] as const).map((item) => (
              <button
                key={item}
                type="button"
                className="segmented-btn"
                aria-pressed={shown === item}
                onClick={() => {
                  setPeriod(item)
                  setShowAll(false)
                }}
              >
                {item === 'monthly' ? 'Monthly' : 'Yearly'}
              </button>
            ))}
          </div>
        ) : null
      }
    >
      <div
        className="table-scroll calendar-table-scroll"
        role="region"
        aria-label={`${shown === 'monthly' ? 'Monthly' : 'Yearly'} returns`}
        tabIndex={0}
      >
        <table className="stats-table scanner-table">
          <thead>
            <tr>
              <th scope="col">{shown === 'monthly' ? 'Month' : 'Year'}</th>
              <th scope="col" className="is-num">
                Portfolio
              </th>
              {benchmark && (
                <>
                  <th scope="col" className="is-num">
                    {benchmark}
                  </th>
                  <th scope="col" className="is-num" title="Portfolio minus benchmark between the benchmark's dates, in percentage points">
                    Diff (pp)
                  </th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => (
              <tr
                key={row.period}
                className={idx >= visibility.visibleCount ? 'calendar-row-extra' : undefined}
              >
                <td className="mono" title={row.span}>
                  {row.label}
                  {row.partial && <span className="calendar-partial"> partial</span>}
                </td>
                <td className={numberClass(row.portfolio)}>{formatSignedPercent(row.portfolio)}</td>
                {benchmark && (
                  <>
                    <td className={numberClass(row.benchmark)} title={row.benchmarkSpan ?? undefined}>
                      {formatSignedPercent(row.benchmark)}
                    </td>
                    <td className={numberClass(row.difference)} title={row.benchmarkSpan ?? undefined}>
                      {row.difference === null ? '—' : formatSigned(row.difference * 100, 1)}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {visibility.canToggle && (
        <div className="calendar-expand-bar">
          <span className="calendar-expand-summary">{visibility.summaryText}</span>
          <button
            type="button"
            className="btn btn-sm"
            aria-expanded={showAll}
            onClick={() => setShowAll((prev) => !prev)}
          >
            {visibility.buttonLabel}
          </button>
        </div>
      )}
      {(hasGap || hasOtherDates) && (
        <p className="table-footnote">
          {hasGap ? `A dash means ${benchmark} has no return for about the same dates.` : ''}
          {hasGap && hasOtherDates ? ' ' : ''}
          {hasOtherDates
            ? `In some rows ${benchmark} starts or ends on other dates than the portfolio. Diff compares both between ${benchmark}'s dates, so it can differ from the gap between the columns.`
            : ''}
        </p>
      )}
      <MethodDisclosure>
        <p>
          Each return runs from the last value of the previous {noun} to the last value of this
          one. Partial: the data covers only part of it.
          {data?.frequency === 'weekly'
            ? ' With weekly data, a period ends with its last week.'
            : ''}
        </p>
      </MethodDisclosure>
    </Card>
  )
}
