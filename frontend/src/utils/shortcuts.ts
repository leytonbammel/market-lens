export type ShortcutAction =
  | 'focus-search'
  | 'toggle-theme'
  | 'swap-pair'
  | 'toggle-help'
  | 'close-help'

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
  helpOpen: boolean
): ShortcutAction | null {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) {
    return null
  }

  if (event.key === 'Escape') {
    return helpOpen ? 'close-help' : null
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

  return null
}
