import { describe, expect, it } from 'vitest'
import { describeHttpError, hostHintFrom } from '../src/utils/apiErrors.ts'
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
    expect(describeHttpError(404, '', 'x')).toBe('HTTP 404')
  })

  it('is picked out of an error, for places with their own general message', () => {
    const message = describeHttpError(400, 'Invalid host header', 'lens.example')
    expect(hostHintFrom(new Error(message))).toBe(message)
    expect(hostHintFrom(new Error('HTTP 502'))).toBeNull()
    expect(hostHintFrom(null)).toBeNull()
  })

  it('reaches ingestion chips and the import dialog', () => {
    const message = describeHttpError(400, 'Invalid host header', 'lens.example')
    expect(formatIngestionError({ status: 400, message })).toBe(message)
    expect(formatIngestionError({ status: 400, message: 'HTTP 400: other' })).toMatch(/Invalid ticker/)
    expect(parseUploadError(400, 'Invalid host header').message).toContain('ALLOWED_HOSTS')
  })
})

it('explains a stopped server in words, but keeps a reason the API gave', () => {
  expect(describeHttpError(500, '')).toMatch(/could not answer.*HTTP 500/)
  expect(describeHttpError(502, '<html>Bad Gateway</html>')).toMatch(/could not answer.*HTTP 502/)
  expect(describeHttpError(503, '{"detail":"busy"}')).toContain('busy')
})
