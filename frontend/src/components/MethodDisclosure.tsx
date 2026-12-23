import React from 'react'

export interface MethodDisclosureProps {
  label?: string
  children: React.ReactNode
}

export default function MethodDisclosure({
  label = 'How this is calculated',
  children,
}: MethodDisclosureProps) {
  return (
    <details className="method-disclosure">
      <summary className="method-disclosure-summary">{label}</summary>
      <div className="method-disclosure-body">{children}</div>
    </details>
  )
}
