const INVALID_HOST_RE = /invalid host header/i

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

export function describeHttpError(status: number, body: string, hostname?: string): string {
  return invalidHostHint(status, body, hostname) ?? (body ? `HTTP ${status}: ${body}` : `HTTP ${status}`)
}
