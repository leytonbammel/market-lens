import React, { useState } from 'react'
import { useIsPrinting } from '../hooks/useIsPrinting.ts'

export interface MethodDisclosureProps {
  label?: string
  children: React.ReactNode
}

export default function MethodDisclosure({
  label = 'How this is calculated',
  children,
}: MethodDisclosureProps) {
  const isPrinting = useIsPrinting()
  const [userOpen, setUserOpen] = useState(false)

  return (
    <details
      className="method-disclosure"
      open={isPrinting || userOpen}
      onToggle={(event) => {
        if (!isPrinting) setUserOpen(event.currentTarget.open)
      }}
    >
      <summary className="method-disclosure-summary">{label}</summary>
      <div className="method-disclosure-body">{children}</div>
    </details>
  )
}
