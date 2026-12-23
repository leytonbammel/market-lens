import { describe, expect, it } from 'vitest'
import { formatAnnVol, formatLevel, formatSignedChange, formatSignedPercent } from '../src/utils/assetStats.ts'
import { formatHeatmapCellText } from '../src/utils/heatmap.ts'
import { formatFixed, formatSigned, formatSmall } from '../src/utils/numbers.ts'
import { formatStressThreshold } from '../src/utils/stress.ts'

describe('small numbers, such as rates quoted as decimals', () => {
  it('keeps the usual decimals unless they would hide the value', () => {
    expect(formatSmall(1.2346, 3)).toBe('1.235')
    expect(formatSmall(-0.25, 3)).toBe('-0.250')
    expect(formatSmall(0.05, 2)).toBe('0.05')
    expect(formatSmall(0.01254, 2)).toBe('0.0125')
    expect(formatSmall(-0.000312, 3)).toBe('-0.000312')
    expect(formatSmall(0, 3)).toBe('0.000')
    expect(formatSmall(-1e-12, 3)).toBe('0.000')
    expect(formatSmall(0.0999, 1)).toBe('0.0999')
  })

  it('shows decimal rates usefully in the stats table and stress notes', () => {
    expect(formatLevel(0.0425)).toBe('0.0425')
    expect(formatSignedChange(-0.0125, 'rate')).toBe('-0.0125')
    expect(formatAnnVol(0.0134, 'rate')).toBe('0.0134 lvl')
    expect(formatStressThreshold(-0.00125, 'fall', 'rate')).toBe('≤ -0.00125 level change')
  })
})

describe('rounded numbers', () => {
  it('never shows a sign on a value that rounds to zero', () => {
    expect(formatFixed(-0.004, 2)).toBe('0.00')
    expect(formatFixed(-0.006, 2)).toBe('-0.01')
    expect(formatSigned(0.004, 2)).toBe('0.00')
    expect(formatSigned(-0.004, 2)).toBe('0.00')
    expect(formatSigned(0.5, 2)).toBe('+0.50')
    expect(formatSigned(-0.5, 1)).toBe('-0.5')
    expect(formatSignedPercent(-0.0004)).toBe('0.0%')
    expect(formatHeatmapCellText(-0.0012, 'corr')).toBe('0.00')
  })
})
