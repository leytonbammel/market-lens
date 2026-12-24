import { describe, expect, it } from 'vitest'
import type { BacktestSuccessResponse, CompactMetrics, StressGroup } from '../src/api/backtestApi.ts'
import { defaultSweepGrid, evaluateHoldUpChecklist, summarizeStressGroup } from '../src/utils/backtest/holdUp.ts'

const metrics = (ann: number) =>
  ({ total_return: 1, ann_return: ann, ann_vol: 0.1, sharpe: 1, max_drawdown: -0.1, trades: 4 }) as CompactMetrics

const rolling = (strategy: number[], hold: number[]) => {
  const stats = { worst: 0, median: 0.1, best: 0.2, loss_share: 0 }
  const result = {
    comparisons: [], split: null, resampled: null, timing: null,
    rolling_year: { dates: strategy.map(String), strategy, hold, ahead_share: 0, summary: { strategy: stats, hold: stats } },
  } as unknown as BacktestSuccessResponse
  return evaluateHoldUpChecklist({ result, stress: null, sweep: null }).find((i) => i.id === 'rolling_year')
}

describe('hold-up wording', () => {
  it('says "stayed at" when both returns read the same', () => {
    const costs = (ann: number) =>
      summarizeStressGroup({ id: 'costs', rows: [{ label: '5× the costs', ...metrics(ann) }] } as StressGroup, metrics(0.108))
    expect(costs(0.1081)).toBe('With 5× the costs the yearly return stayed at 10.8%.')
    expect(costs(0.107)).toBe('With 5× the costs the yearly return fell from 10.8% to 10.7%.')
    expect(costs(0.12)).toContain('rose from 10.8% to 12.0%')
  })

  it('does not mark a strategy that is Holding as failing to beat it', () => {
    expect(rolling([0.1, 0.12], [0.1001, 0.12])).toMatchObject({ status: 'mixed' })
    expect(rolling([0.1, 0.12], [0.1001, 0.12])?.detail).toContain('About the same as Holding')
    expect(rolling([0.1, 0.12], [0.1, 0.13])).toMatchObject({ status: 'did_not' })
  })

  it('has a default sweep only for strategies with parameters', () => {
    const param = (name: string, value: number) => ({ name, default: value, min: 5, max: 300, step: 5, whole: true, value })
    expect(defaultSweepGrid([])).toBeNull()
    const grid = defaultSweepGrid([param('A', 50), param('B', 100), param('C', 9)], 4)!
    expect(Object.keys(grid)).toEqual(['A', 'B'])
    expect(grid.A).toContain(50)
    expect(grid.A.length * grid.B.length).toBeLessThanOrEqual(144)
  })
})
