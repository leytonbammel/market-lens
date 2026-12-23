import { describe, expect, it } from 'vitest'
import { keepForSamePair, keepForSameBasket } from '../src/utils/placeholder.ts'

const query = (...queryKey: unknown[]) => ({ queryKey })

describe('placeholder data', () => {
  it('keeps pair data across range changes but never under another pair', () => {
    const keep = keepForSamePair<string>('SPY', 'GLD')
    expect(keep('old', query('ccf', 'SPY', 'GLD', '2024-01-01'))).toBe('old')
    expect(keep('old', query('ccf', 'GLD', 'SPY', '2024-01-01'))).toBeUndefined()
    expect(keep('old', query('ccf', 'SPY', 'TLT', '2024-01-01'))).toBeUndefined()
    expect(keep('old', undefined)).toBeUndefined()
  })

  it('keeps basket data when assets are added or removed, not when the basket is replaced', () => {
    const keep = keepForSameBasket<string>(['SPY', 'GLD'])
    expect(keep('old', query('m', ['SPY']))).toBe('old')
    expect(keep('old', query('m', ['SPY', 'GLD', 'TLT']))).toBe('old')
    expect(keep('old', query('m', ['SPY', 'TLT']))).toBeUndefined()
    expect(keep('old', query('m', []))).toBeUndefined()
  })
})
