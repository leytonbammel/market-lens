export interface Coalescer {
  /** Run within `delayMs`; further requests before then share that run. */
  request: () => void
  /** Run now if anything is pending. */
  flush: () => void
  cancel: () => void
}

export function createCoalescer(run: () => void, delayMs: number): Coalescer {
  let timer: ReturnType<typeof setTimeout> | null = null

  const cancel = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  const flush = () => {
    if (timer === null) return
    cancel()
    run()
  }

  return {
    request: () => {
      if (timer === null) timer = setTimeout(flush, delayMs)
    },
    flush,
    cancel,
  }
}
