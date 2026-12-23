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

export function describeHttpError(status: number, body: string, hostname?: string): string {
  // A proxy answers for a stopped server with an empty body, its status text or an HTML page.
  if (status >= 500 && !body.trim().startsWith('{')) return `${UNAVAILABLE_MESSAGE} (HTTP ${status})`
  return invalidHostHint(status, body, hostname) ?? (body ? `HTTP ${status}: ${body}` : `HTTP ${status}`)
}
