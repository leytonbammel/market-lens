import { useEffect, useState } from 'react'

function readPrintMedia(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('print').matches
}

/** True while the browser is printing or emulating print media. */
export function useIsPrinting(): boolean {
  const [isPrinting, setIsPrinting] = useState<boolean>(readPrintMedia)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const mq = window.matchMedia ? window.matchMedia('print') : null
    const onMediaChange = (event: MediaQueryListEvent) => setIsPrinting(event.matches)
    const onBeforePrint = () => setIsPrinting(true)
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
