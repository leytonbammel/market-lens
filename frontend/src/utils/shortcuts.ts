export type ShortcutAction =
  | 'focus-search'
  | 'toggle-theme'
  | 'swap-pair'
  | 'toggle-help'
  | 'close-help'
  | 'toggle-palette'
  | 'close-palette'
  | 'view-overview'
  | 'view-pair'
  | 'view-scanner'
  | 'view-stats'
  | 'view-portfolio'
  | 'view-backtest'

export interface KeyboardEventLike {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey?: boolean
  repeat?: boolean
  target: EventTarget | null
}

interface ElementLike {
  tagName?: string
  isContentEditable?: boolean
  getAttribute?: (name: string) => string | null
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false
  const el = target as ElementLike
  if (el.isContentEditable) return true
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : ''
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (typeof el.getAttribute === 'function') {
    const contentEditable = el.getAttribute('contenteditable')
    if (contentEditable === '' || contentEditable === 'true') return true
  }
  return false
}

export function matchGlobalShortcut(
  event: KeyboardEventLike,
  helpOpen: boolean,
  paletteOpen = false
): ShortcutAction | null {
  if (event.repeat) {
    return null
  }

  // Ctrl/Cmd+K works everywhere (including inside inputs) to toggle the command palette.
  if (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === 'k'
  ) {
    return 'toggle-palette'
  }

  if (event.ctrlKey || event.metaKey || event.altKey) {
    return null
  }

  if (event.key === 'Escape') {
    if (paletteOpen) return 'close-palette'
    return helpOpen ? 'close-help' : null
  }

  if (paletteOpen) {
    return null
  }

  if (isEditableTarget(event.target)) {
    return null
  }

  if (event.key === '?') {
    return 'toggle-help'
  }

  if (helpOpen) {
    return null
  }

  if (event.key === '/') {
    return 'focus-search'
  }

  const lower = event.key.toLowerCase()
  if (lower === 't' && !event.shiftKey) {
    return 'toggle-theme'
  }

  if (lower === 's' && !event.shiftKey) {
    return 'swap-pair'
  }

  if (!event.shiftKey) {
    if (event.key === '1') return 'view-overview'
    if (event.key === '2') return 'view-pair'
    if (event.key === '3') return 'view-scanner'
    if (event.key === '4') return 'view-stats'
    if (event.key === '5') return 'view-portfolio'
    if (event.key === '6') return 'view-backtest'
  }

  return null
}
