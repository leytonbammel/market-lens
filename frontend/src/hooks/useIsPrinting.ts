import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'

function readPrintMedia(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('print').matches
}

/**
 * Opens the print dialog once the page has its printed form. Charts redraw in promise
 * callbacks, which cannot run between a script's own `print()` call and the capture.
 */
export function printPage(): void {
  window.dispatchEvent(new Event('beforeprint'))
  window.setTimeout(() => {
    window.print()
    window.dispatchEvent(new Event('afterprint')) // some browsers send none
  }, 0)
}

/**
 * True while the browser is printing or emulating print media. The page is captured as soon as
 * the listeners return, so they must not leave the render for later.
 */
export function useIsPrinting(): boolean {
  const [isPrinting, setIsPrinting] = useState<boolean>(readPrintMedia)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const mq = window.matchMedia ? window.matchMedia('print') : null
    const onMediaChange = (event: MediaQueryListEvent) =>
      flushSync(() => setIsPrinting(event.matches))
    const onBeforePrint = () => flushSync(() => setIsPrinting(true))
    const onAfterPrint = () => setIsPrinting(readPrintMedia())

    mq?.addEventListener('change', onMediaChange)
    window.addEventListener('beforeprint', onBeforePrint)
    window.addEventListener('afterprint', onAfterPrint)
    return () => {
      mq?.removeEventListener('change', onMediaChange)
      window.removeEventListener('beforeprint', onBeforePrint)
      window.removeEventListener('afterprint', onAfterPrint)
    }
  }, [])

  return isPrinting
}
