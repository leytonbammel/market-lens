import React from 'react'
import type { SectionLink } from '../utils/sections.ts'

export interface SectionNavProps {
  sections: ReadonlyArray<SectionLink>
  className?: string
  label?: string
}

export default function SectionNav({
  sections,
  className,
  label = 'Jump to section',
}: SectionNavProps) {
  if (sections.length === 0) return null

  const handleJump = (event: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    const target = document.getElementById(id)
    if (!target) return
    event.preventDefault()
    target.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <nav
      className={className ? `section-nav ${className}` : 'section-nav'}
      aria-label={label}
    >
      <span className="section-nav-label" aria-hidden="true">
        Sections
      </span>
      <div className="section-nav-links">
        {sections.map((section) => (
          <a
            key={section.id}
            href={`#${section.id}`}
            className="section-nav-link"
            onClick={(e) => handleJump(e, section.id)}
          >
            {section.label}
          </a>
        ))}
      </div>
    </nav>
  )
}
