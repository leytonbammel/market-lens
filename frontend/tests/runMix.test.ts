import { describe, expect, it } from 'vitest'
import { describeMix, mixRuns } from '../src/utils/backtest/mix.ts'

const days = Array.from({ length: 400 }, (_, i) =>
  new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10)
)
const wave = (sign: number) => days.map((_, i) => 100 * (1 + sign * 0.1 * Math.sin(i / 9)))
const run = (id: string, equity: number[], dates = days) => ({ id, name: id, dates, equity })

describe('mixRuns', () => {
  it('leaves two identical runs as they are', () => {
    const mix = mixRuns([run('a', wave(1)), run('b', wave(1))])!
    expect(mix.pairs[0].correlation).toBeCloseTo(1, 9)
    expect(mix.mix.annualReturn).toBeCloseTo(mix.runs[0].annualReturn, 9)
    expect(mix.mix.worstFall).toBeCloseTo(mix.runs[0].worstFall, 9)
    expect(mix.mix.volatility).toBeCloseTo(mix.runs[0].volatility, 9)
  })

  it('resets to equal parts on the first shared day of each month', () => {
    const a = days.map((_, i) => 100 * 1.002 ** i)
    const b = days.map(() => 100)
    const mix = mixRuns([run('a', a), run('b', b)])!
    let value = 100
    let from = 0
    days.forEach((d, i) => {
      if (i && d.slice(0, 7) !== days[i - 1].slice(0, 7)) {
        value *= (1.002 ** (i - from) + 1) / 2
        from = i
      }
    })
    value *= (1.002 ** (days.length - 1 - from) + 1) / 2
    expect(mix.values[days.length - 1]).toBeCloseTo(value, 6)
    expect(mix.pairs[0].correlation).toBeNull()
  })

  it('says when the mix fell less than every run', () => {
    const mix = mixRuns([run('a', wave(1)), run('b', wave(-1))])!
    expect(mix.pairs[0].correlation).toBeLessThan(-0.9)
    expect(describeMix(mix)).toContain('less than any of these runs alone')
  })

  it('uses only shared dates and refuses too few, a wipe-out or a single run', () => {
    const mix = mixRuns([run('a', wave(1)), run('b', wave(1).slice(100), days.slice(100))])!
    expect(mix.start).toBe(days[100])
    expect(mix.runs[0].annualReturn).toBeCloseTo(mix.runs[1].annualReturn, 9)
    expect(mixRuns([run('a', wave(1)), run('b', wave(1).slice(350), days.slice(350))])).toBeNull()
    expect(mixRuns([run('a', wave(1)), run('b', wave(1).map((v, i) => (i > 300 ? 0 : v)))])).toBeNull()
    expect(mixRuns([run('a', wave(1))])).toBeNull()
  })
})
