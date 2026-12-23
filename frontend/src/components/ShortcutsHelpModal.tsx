import React, { useEffect, useId, useRef } from 'react'

export interface ShortcutsHelpModalProps {
  open: boolean
  onClose: () => void
}

const SHORTCUTS: Array<{ keys: string[]; description: string }> = [
  { keys: ['/'], description: 'Focus asset search' },
  { keys: ['t'], description: 'Toggle light / dark theme' },
  { keys: ['s'], description: 'Swap active pair (A ↔ B)' },
  { keys: ['?'], description: 'Show or hide this shortcuts help' },
  { keys: ['↑', '↓', '←', '→', 'Enter'], description: 'Navigate heatmap cells and select pair (when focused)' },
  { keys: ['Esc'], description: 'Close open menus or dialogs' },
]

export default function ShortcutsHelpModal({ open, onClose }: ShortcutsHelpModalProps) {
  const titleId = useId()
  const closeBtnRef = useRef<HTMLButtonElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!open) return
    previousFocusRef.current = document.activeElement as HTMLElement | null
    closeBtnRef.current?.focus()

    return () => {
      previousFocusRef.current?.focus()
    }
  }, [open])

  if (!open) return null

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose()
        }
      }}
    >
      <div
        className="modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="modal-header">
          <h2 id={titleId} className="modal-title">
            Keyboard Shortcuts
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="Close keyboard shortcuts help"
          >
            Close
          </button>
        </div>

        <div className="modal-body">
          <dl className="shortcuts-list">
            {SHORTCUTS.map((item) => (
              <div key={item.description} className="shortcut-row">
                <dt className="shortcut-keys">
                  {item.keys.map((key) => (
                    <kbd key={key} className="kbd-key">
                      {key}
                    </kbd>
                  ))}
                </dt>
                <dd className="shortcut-desc">{item.description}</dd>
              </div>
            ))}
          </dl>
          <p className="descriptive-note">
            Shortcuts are ignored while typing in an input, select, or text field.
          </p>
        </div>
      </div>
    </div>
  )
}
