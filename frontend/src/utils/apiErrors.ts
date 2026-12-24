const INVALID_HOST_RE = /invalid host header/i

export const UNREACHABLE_MESSAGE =
  'Unable to reach the server. Check your connection and try again.'
const UNAVAILABLE_MESSAGE = 'The server could not answer. It may be restarting, so try again soon.'

function currentHostname(): string {
  return typeof window === 'undefined' ? '' : window.location.hostname
}

/** What to do when the API refuses the address in the browser, or null for other errors. */
export function invalidHostHint(
  status: number,
  body: string,
  hostname: string = currentHostname()
): string | null {
  if (status !== 400 || !INVALID_HOST_RE.test(body)) return null
  const name = hostname ? `"${hostname}"` : 'the address in your browser'
  return `The server does not accept requests for this address. Add ${name} to ALLOWED_HOSTS in .env, then run "docker compose up -d" again with the same options.`
}

/** The hint above when that is what `error` says, else null. */
export function hostHintFrom(error: unknown): string | null {
  return error instanceof Error && error.message.includes('ALLOWED_HOSTS') ? error.message : null
}

const FIELD_LABELS: Readonly<Record<string, string>> = {
  capital: 'Starting money',
  fee: 'Fee',
  slippage: 'Slippage',
  fixed_fee: 'Fixed fee per trade',
  asset_costs: 'Costs per asset',
  fill: 'Fill timing',
  max_leverage: 'Max exposure',
  allow_short: 'Allow short positions',
  borrow_rate: 'Borrow rate',
  deposit: 'Monthly deposit',
  holdout: 'Out-of-sample share',
  script: 'Strategy script',
  params: 'Parameters',
  tickers: 'Selected assets',
  start: 'Start date',
  end: 'End date',
  benchmark: 'Benchmark',
  base: 'Base currency',
  rf: 'Risk-free rate',
  grid: 'Parameter sweep values',
}

function humanizeField(loc: readonly unknown[]): string {
  const parts = loc
    .map((p) => (typeof p === 'string' || typeof p === 'number' ? String(p) : ''))
    .filter((p) => p && p !== 'body' && p !== 'query' && p !== 'path' && p !== 'settings')
  if (parts.length === 0) return 'Request'

  const first = parts[0]
  const label =
    FIELD_LABELS[first] ??
    first.replace(/_/g, ' ').replace(/^\w/, (ch) => ch.toUpperCase())

  if (parts.length >= 2 && (first === 'asset_costs' || first === 'params' || first === 'grid')) {
    return `${label} (${parts[1]})`
  }
  return label
}

function cleanValidationMessage(raw: string): string {
  let msg = raw.trim().replace(/^Value error,\s*/i, '')
  if (/^Input should be\b/i.test(msg)) {
    msg = msg.replace(/^Input should be\b/i, 'must be')
  } else if (/^(?:String|List|Dictionary) should have\b/i.test(msg)) {
    msg = msg.replace(/^(?:String|List|Dictionary) should have\b/i, 'must have')
  } else if (/^Field required$/i.test(msg)) {
    msg = 'is required'
  } else if (msg.length > 0) {
    msg = msg[0].toLowerCase() + msg.slice(1)
  }
  return msg.endsWith('.') ? msg : `${msg}.`
}

/** Turn FastAPI/Pydantic JSON error bodies into readable sentences naming the field. */
export function formatApiValidationError(status: number, body: string): string | null {
  const trimmed = body.trim()
  if (!trimmed.startsWith('{')) return null
  try {
    const parsed = JSON.parse(trimmed) as { detail?: unknown }
    if (typeof parsed.detail === 'string' && parsed.detail.trim()) {
      const text = parsed.detail.trim()
      return status === 422 ? text : null
    }
    if (Array.isArray(parsed.detail) && parsed.detail.length > 0) {
      const sentences: string[] = []
      for (const item of parsed.detail) {
        if (!item || typeof item !== 'object') continue
        const rec = item as { loc?: unknown; msg?: unknown }
        const field = Array.isArray(rec.loc) ? humanizeField(rec.loc) : 'Request'
        const msg = typeof rec.msg === 'string' && rec.msg.trim() ? cleanValidationMessage(rec.msg) : 'is not valid.'
        const sentence = `${field} ${msg}`
        if (!sentences.includes(sentence)) sentences.push(sentence)
      }
      if (sentences.length > 0) return sentences.join(' ')
    }
    if (status === 422) {
      return 'Some settings are outside the allowed limits.'
    }
  } catch {
    return null
  }
  return null
}

export function describeHttpError(status: number, body: string, hostname?: string): string {
  // A proxy answers for a stopped server with an empty body, its status text or an HTML page.
  if (status >= 500 && !body.trim().startsWith('{')) return `${UNAVAILABLE_MESSAGE} (HTTP ${status})`
  const hostHint = invalidHostHint(status, body, hostname)
  if (hostHint) return hostHint
  const validation = formatApiValidationError(status, body)
  if (validation) return validation
  return body ? `HTTP ${status}: ${body}` : `HTTP ${status}`
}
