import { describe, expect, it } from 'vitest'
import { describeHttpError } from '../src/utils/apiErrors.ts'
import { parseUploadError } from '../src/utils/csvImport.ts'
import { formatIngestionError } from '../src/utils/ingestion.ts'

describe('refused host header', () => {
  it('turns the refusal into an ALLOWED_HOSTS hint naming the host', () => {
    const hint = describeHttpError(400, 'Invalid host header', 'lens.example')
    expect(hint).toContain('ALLOWED_HOSTS')
    expect(hint).toContain('lens.example')
    expect(hint).not.toContain('HTTP 400')
  })

  it('leaves other errors as they were', () => {
    expect(describeHttpError(400, 'Bad request', 'x')).toBe('HTTP 400: Bad request')
    expect(describeHttpError(422, 'Invalid host header', 'x')).toBe('HTTP 422: Invalid host header')
    expect(describeHttpError(502, '', 'x')).toBe('HTTP 502')
  })

  it('reaches ingestion chips and the import dialog', () => {
    const message = describeHttpError(400, 'Invalid host header', 'lens.example')
    expect(formatIngestionError({ status: 400, message })).toBe(message)
    expect(formatIngestionError({ status: 400, message: 'HTTP 400: other' })).toMatch(/Invalid ticker/)
    expect(parseUploadError(400, 'Invalid host header').message).toContain('ALLOWED_HOSTS')
  })
})
