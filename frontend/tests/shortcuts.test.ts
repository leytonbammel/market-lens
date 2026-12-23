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
})
