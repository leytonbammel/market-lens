import { describe, expect, it } from 'vitest'
import { isEditableTarget, matchGlobalShortcut } from '../src/utils/shortcuts.ts'

describe('global keyboard shortcuts', () => {
  const bodyTarget = { tagName: 'BODY', isContentEditable: false } as unknown as EventTarget
  const inputTarget = { tagName: 'INPUT', isContentEditable: false } as unknown as EventTarget
  const editableTarget = { tagName: 'DIV', isContentEditable: true } as unknown as EventTarget

  it('detects editable targets reliably', () => {
    expect(isEditableTarget(inputTarget)).toBe(true)
    expect(isEditableTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true)
    expect(isEditableTarget({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(true)
    expect(isEditableTarget(editableTarget)).toBe(true)
    expect(isEditableTarget(bodyTarget)).toBe(false)
    expect(isEditableTarget(null)).toBe(false)
  })

  it('matches /, t, s, and ? when outside editable elements', () => {
    expect(
      matchGlobalShortcut(
        { key: '/', ctrlKey: false, metaKey: false, altKey: false, target: bodyTarget },
        false
      )
    ).toBe('focus-search')

    expect(
      matchGlobalShortcut(
        { key: 't', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: bodyTarget },
        false
      )
    ).toBe('toggle-theme')

    expect(
      matchGlobalShortcut(
        { key: 's', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: bodyTarget },
        false
      )
    ).toBe('swap-pair')

    expect(
      matchGlobalShortcut(
        { key: '?', ctrlKey: false, metaKey: false, altKey: false, shiftKey: true, target: bodyTarget },
        false
      )
    ).toBe('toggle-help')
  })

  it('ignores shortcuts inside inputs or with ctrl/meta/alt modifiers', () => {
    expect(
      matchGlobalShortcut(
        { key: 't', ctrlKey: false, metaKey: false, altKey: false, target: inputTarget },
        false
      )
    ).toBeNull()

    expect(
      matchGlobalShortcut(
        { key: '?', ctrlKey: false, metaKey: false, altKey: false, shiftKey: true, target: editableTarget },
        false
      )
    ).toBeNull()

    expect(
      matchGlobalShortcut(
        { key: 't', ctrlKey: true, metaKey: false, altKey: false, target: bodyTarget },
        false
      )
    ).toBeNull()

    expect(
      matchGlobalShortcut(
        { key: 't', ctrlKey: false, metaKey: false, altKey: false, repeat: true, target: bodyTarget },
        false
      )
    ).toBeNull()

    expect(
      matchGlobalShortcut(
        { key: '?', ctrlKey: false, metaKey: false, altKey: false, shiftKey: true, repeat: true, target: bodyTarget },
        false
      )
    ).toBeNull()
  })

  it('handles Escape and suppresses background shortcuts while help modal is open', () => {
    expect(
      matchGlobalShortcut(
        { key: 'Escape', ctrlKey: false, metaKey: false, altKey: false, target: inputTarget },
        true
      )
    ).toBe('close-help')

    expect(
      matchGlobalShortcut(
        { key: 'Escape', ctrlKey: false, metaKey: false, altKey: false, target: bodyTarget },
        false
      )
    ).toBeNull()

    expect(
      matchGlobalShortcut(
        { key: '/', ctrlKey: false, metaKey: false, altKey: false, target: bodyTarget },
        true
      )
    ).toBeNull()

    expect(
      matchGlobalShortcut(
        { key: '?', ctrlKey: false, metaKey: false, altKey: false, shiftKey: true, target: bodyTarget },
        true
      )
    ).toBe('toggle-help')
  })

  it('matches view keys 1-6 outside inputs and suppresses them in inputs or modals', () => {
    expect(
      matchGlobalShortcut(
        { key: '1', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: bodyTarget },
        false
      )
    ).toBe('view-overview')
    expect(
      matchGlobalShortcut(
        { key: '2', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: bodyTarget },
        false
      )
    ).toBe('view-pair')
    expect(
      matchGlobalShortcut(
        { key: '3', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: bodyTarget },
        false
      )
    ).toBe('view-scanner')
    expect(
      matchGlobalShortcut(
        { key: '4', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: bodyTarget },
        false
      )
    ).toBe('view-stats')
    expect(
      matchGlobalShortcut(
        { key: '5', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: bodyTarget },
        false
      )
    ).toBe('view-portfolio')
    expect(
      matchGlobalShortcut(
        { key: '6', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: bodyTarget },
        false
      )
    ).toBe('view-backtest')

    expect(
      matchGlobalShortcut(
        { key: '5', ctrlKey: false, metaKey: false, altKey: false, target: inputTarget },
        false
      )
    ).toBeNull()

    expect(
      matchGlobalShortcut(
        { key: '3', ctrlKey: false, metaKey: false, altKey: false, target: bodyTarget },
        true
      )
    ).toBeNull()

    expect(
      matchGlobalShortcut(
        { key: '4', ctrlKey: false, metaKey: false, altKey: false, target: bodyTarget },
        false,
        true
      )
    ).toBeNull()
  })

  it('matches Ctrl+K / Cmd+K everywhere and suppresses background shortcuts while palette is open', () => {
    expect(
      matchGlobalShortcut(
        { key: 'k', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, target: bodyTarget },
        false,
        false
      )
    ).toBe('toggle-palette')

    expect(
      matchGlobalShortcut(
        { key: 'K', ctrlKey: false, metaKey: true, altKey: false, shiftKey: false, target: inputTarget },
        false,
        false
      )
    ).toBe('toggle-palette')

    expect(
      matchGlobalShortcut(
        { key: 'k', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, target: inputTarget },
        false,
        true
      )
    ).toBe('toggle-palette')

    expect(
      matchGlobalShortcut(
        { key: 'Escape', ctrlKey: false, metaKey: false, altKey: false, target: inputTarget },
        false,
        true
      )
    ).toBe('close-palette')

    expect(
      matchGlobalShortcut(
        { key: '?', ctrlKey: false, metaKey: false, altKey: false, shiftKey: true, target: bodyTarget },
        false,
        true
      )
    ).toBeNull()

    expect(
      matchGlobalShortcut(
        { key: 't', ctrlKey: false, metaKey: false, altKey: false, target: bodyTarget },
        false,
        true
      )
    ).toBeNull()
  })
})
