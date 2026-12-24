import { describeMix, type RunMix } from '../../utils/backtest/mix.ts'
import { formatBacktestNumber, formatBacktestPct } from '../../utils/backtest/results.ts'

/** What the ticked runs would have done together, and how alike they moved. */
export default function RunMixPanel({ mix }: { mix: RunMix }) {
  return (
    <section className="bt-run-mix" aria-label="Runs together">
      <h3>Together</h3>
      <p className="bt-holdup-explain">
        Equal parts of each run, set back to equal every month, from{' '}
        <span className="mono">{mix.start}</span> to <span className="mono">{mix.end}</span> (the
        days all of them share). Moving money between them is not charged. {describeMix(mix)}
      </p>
      <div className="bt-table-wrap">
        <table className="bt-table">
          <thead>
            <tr>
              <th scope="col">Run</th>
              <th scope="col" className="is-num">Yearly</th>
              <th scope="col" className="is-num">Volatility</th>
              <th scope="col" className="is-num">Worst fall</th>
            </tr>
          </thead>
          <tbody>
            {[...mix.runs, mix.mix].map((row) => (
              <tr key={row.id}>
                <th scope="row">{row.name}</th>
                <td className="is-num mono">{formatBacktestPct(row.annualReturn, 1, true)}</td>
                <td className="is-num mono">{formatBacktestPct(row.volatility)}</td>
                <td className="is-num mono">{formatBacktestPct(row.worstFall)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="bt-holdup-explain">
        Correlation of daily moves (1: the same, 0: unrelated):{' '}
        {mix.pairs.map((p, i) => (
          <span key={i}>
            {i ? '; ' : ''}
            {p.a} and {p.b} <span className="mono">{formatBacktestNumber(p.correlation)}</span>
          </span>
        ))}
        .
      </p>
    </section>
  )
}
