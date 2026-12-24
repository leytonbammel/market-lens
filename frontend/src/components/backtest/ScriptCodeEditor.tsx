import React, {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import {
  callAt,
  stepsOverParen,
  suggestions,
  tokenize,
  wordStartBeforeCaret,
  type ScriptTokenKind,
  type SuggestionItem,
} from '../../utils/backtest/scriptAssist.ts'
import { MAX_SCRIPT_LENGTH } from '../../utils/backtest/storage.ts'

export interface ScriptCodeEditorHandle {
  jumpToLine: (line: number) => void
  insertAtCursor: (snippet: string) => void
}

export interface ScriptCodeEditorProps {
  inputId: string
  script: string
  errorLine: number | null
  hasError: boolean
  onChangeScript: (script: string) => void
  onRunShortcut: () => void
}

interface PopupPosition {
  placement: 'below' | 'above'
  top?: number
  bottom?: number
  left: number
  width: number
  maxHeight: number
}

interface AssistState {
  open: boolean
  items: SuggestionItem[]
  activeIndex: number
  navigated: boolean
  caret: number
  position: PopupPosition | null
}

const CLOSED_ASSIST: AssistState = {
  open: false,
  items: [],
  activeIndex: 0,
  navigated: false,
  caret: -1,
  position: null,
}

const LINE_HEIGHT = 20
const PADDING_TOP = 8
const PADDING_LEFT = 10
const TAB_SIZE = 4

const TOKEN_CLASS: Record<ScriptTokenKind, string | null> = {
  comment: 'bt-tok-comment',
  string: 'bt-tok-string',
  number: 'bt-tok-number',
  keyword: 'bt-tok-keyword',
  known: 'bt-tok-known',
  other: null,
}

function getLineStartOffset(text: string, lineNumber: number): number {
  if (lineNumber <= 1) return 0
  let line = 1
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\n') {
      line += 1
      if (line === lineNumber) return i + 1
    }
  }
  return text.length
}

function getCaretLineCol(text: string, caret: number): { line: number; col: number } {
  const clamped = Math.max(0, Math.min(caret, text.length))
  let line = 0
  let lineStart = 0
  for (let i = 0; i < clamped; i += 1) {
    if (text[i] === '\n') {
      line += 1
      lineStart = i + 1
    }
  }
  let col = 0
  for (let i = lineStart; i < clamped; i += 1) {
    if (text[i] === '\t') {
      col += TAB_SIZE - (col % TAB_SIZE)
    } else {
      col += 1
    }
  }
  return { line, col }
}

const ScriptCodeEditor = forwardRef<ScriptCodeEditorHandle, ScriptCodeEditorProps>(
  function ScriptCodeEditor(
    { inputId, script, errorLine, hasError, onChangeScript, onRunShortcut },
    ref
  ) {
    const listboxId = useId()
    const textareaRef = useRef<HTMLTextAreaElement>(null)
    const gutterRef = useRef<HTMLDivElement>(null)
    const highlightRef = useRef<HTMLPreElement>(null)
    const measureRef = useRef<HTMLSpanElement>(null)
    const listboxRef = useRef<HTMLUListElement>(null)

    const escapeNextTabRef = useRef(false)
    const suppressAssistOnceRef = useRef(false)
    const didChangeInExecRef = useRef(false)

    const [focused, setFocused] = useState(false)
    const [caret, setCaret] = useState(0)
    const [assist, setAssist] = useState<AssistState>(CLOSED_ASSIST)

    const lineCount = useMemo(() => Math.max(8, script.split('\n').length), [script])

    const highlightedScript = useMemo(() => {
      const tokens = tokenize(script)
      const nodes: React.ReactNode[] = []
      for (let i = 0; i < tokens.length; i += 1) {
        const tok = tokens[i]
        const cls = TOKEN_CLASS[tok.kind]
        if (cls) {
          nodes.push(
            <span key={i} className={cls}>
              {tok.text}
            </span>
          )
        } else {
          nodes.push(tok.text)
        }
      }
      // Trailing newline keeps pre height synced with textarea
      if (script.endsWith('\n')) nodes.push('\n')
      return nodes
    }, [script])

    const activeCall = useMemo(
      () => (focused ? callAt(script, caret) : null),
      [focused, script, caret]
    )

    const closeAssist = useCallback(() => {
      setAssist((prev) => (prev.open ? CLOSED_ASSIST : prev))
    }, [])

    const computePopupPosition = useCallback((text: string, pos: number): PopupPosition | null => {
      const ta = textareaRef.current
      if (!ta) return null
      const editorWidth = ta.clientWidth
      const editorHeight = ta.clientHeight
      if (editorWidth <= 0 || editorHeight <= 0) return null

      const measured = measureRef.current?.getBoundingClientRect().width ?? 0
      const charWidth = measured > 0 ? measured / 10 : 7.2
      const { line, col } = getCaretLineCol(text, pos)

      const caretTop = PADDING_TOP + line * LINE_HEIGHT - ta.scrollTop
      const caretBottom = caretTop + LINE_HEIGHT

      // Line scrolled out of view
      if (caretBottom <= 0 || caretTop >= editorHeight) {
        return null
      }

      const caretLeft = PADDING_LEFT + col * charWidth - ta.scrollLeft
      const width = Math.min(300, Math.max(120, editorWidth - 8))
      const left = Math.max(4, Math.min(caretLeft, editorWidth - width - 4))

      const spaceBelow = editorHeight - caretBottom - 4
      const spaceAbove = caretTop - 4
      const placement: 'below' | 'above' =
        spaceBelow >= 110 || spaceBelow >= spaceAbove ? 'below' : 'above'
      const available = placement === 'below' ? spaceBelow : spaceAbove
      const maxHeight = Math.max(44, Math.min(220, Math.floor(available)))

      if (placement === 'below') {
        return { placement, top: Math.max(0, Math.round(caretBottom + 2)), left: Math.round(left), width: Math.round(width), maxHeight }
      }
      return {
        placement,
        // `bottom` counts from below a horizontal scrollbar, which clientHeight leaves out
        bottom: Math.max(0, Math.round(ta.offsetHeight - caretTop + 2)),
        left: Math.round(left),
        width: Math.round(width),
        maxHeight,
      }
    }, [])

    const syncEditorLayers = useCallback(() => {
      const ta = textareaRef.current
      if (!ta) return
      if (gutterRef.current) {
        gutterRef.current.style.height = `${ta.clientHeight}px`
        gutterRef.current.scrollTop = ta.scrollTop
      }
      if (highlightRef.current) {
        highlightRef.current.style.width = `${ta.clientWidth}px`
        highlightRef.current.style.height = `${ta.clientHeight}px`
        highlightRef.current.scrollTop = ta.scrollTop
        highlightRef.current.scrollLeft = ta.scrollLeft
      }
      setAssist((prev) => {
        if (!prev.open) return prev
        const nextPos = computePopupPosition(ta.value, prev.caret)
        if (!nextPos) return CLOSED_ASSIST
        return { ...prev, position: nextPos }
      })
    }, [computePopupPosition])

    useLayoutEffect(() => {
      syncEditorLayers()
      const ta = textareaRef.current
      if (!ta || typeof ResizeObserver === 'undefined') return
      const observer = new ResizeObserver(() => {
        syncEditorLayers()
      })
      observer.observe(ta)
      return () => observer.disconnect()
    }, [syncEditorLayers, script])

    useEffect(() => {
      if (!assist.open || !listboxRef.current) return
      const opt = listboxRef.current.children[assist.activeIndex] as HTMLElement | undefined
      opt?.scrollIntoView({ block: 'nearest' })
    }, [assist.open, assist.activeIndex])

    const replaceRangeWithUndo = useCallback(
      (start: number, end: number, rawInsertion: string, caretOffsetInInsertion: number) => {
        const el = textareaRef.current
        if (!el) return
        const currentVal = el.value
        const available = MAX_SCRIPT_LENGTH - (currentVal.length - (end - start))
        if (available <= 0 && rawInsertion.length > 0) return
        const insertion =
          rawInsertion.length > available
            ? rawInsertion.slice(0, Math.max(0, available))
            : rawInsertion
        const finalCaret = start + Math.min(caretOffsetInInsertion, insertion.length)

        el.focus()
        el.setSelectionRange(start, end)
        suppressAssistOnceRef.current = true
        didChangeInExecRef.current = false

        let inserted = false
        try {
          inserted = document.execCommand('insertText', false, insertion)
        } catch {
          inserted = false
        }

        if (inserted) {
          suppressAssistOnceRef.current = false
          el.setSelectionRange(finalCaret, finalCaret)
          setCaret(finalCaret)
          if (!didChangeInExecRef.current) {
            onChangeScript(el.value)
          }
        } else {
          suppressAssistOnceRef.current = false
          const next = `${currentVal.slice(0, start)}${insertion}${currentVal.slice(end)}`
          // At once, so that a key typed next already finds the caret in its place
          flushSync(() => {
            onChangeScript(next)
            setCaret(finalCaret)
          })
          el.setSelectionRange(finalCaret, finalCaret)
        }
      },
      [onChangeScript]
    )

    useImperativeHandle(
      ref,
      () => ({
        jumpToLine(line: number) {
          const el = textareaRef.current
          if (!el) return
          const offset = getLineStartOffset(script, line)
          el.focus()
          el.setSelectionRange(offset, offset)
          setCaret(offset)
          el.scrollTop = Math.max(0, (line - 3) * LINE_HEIGHT)
          closeAssist()
          syncEditorLayers()
        },
        insertAtCursor(snippet: string) {
          const el = textareaRef.current
          if (!el) {
            const next = script ? `${script}\n${snippet}` : snippet
            onChangeScript(next.slice(0, MAX_SCRIPT_LENGTH))
            return
          }
          const start = el.selectionStart ?? script.length
          const end = el.selectionEnd ?? script.length
          closeAssist()
          replaceRangeWithUndo(start, end, snippet, snippet.length)
        },
      }),
      [script, onChangeScript, closeAssist, syncEditorLayers, replaceRangeWithUndo]
    )

    const acceptSuggestion = useCallback(
      (item: SuggestionItem) => {
        const el = textareaRef.current
        if (!el) return
        const currentVal = el.value
        const currentCaret = el.selectionStart ?? currentVal.length
        const start = wordStartBeforeCaret(currentVal, currentCaret)
        const alreadyHasParen = currentVal[currentCaret] === '('
        let insertion = item.label
        let caretOffset = item.label.length
        if (item.isFunction && !alreadyHasParen) {
          insertion = `${item.label}()`
          caretOffset = item.label.length + 1
        }
        closeAssist()
        // Half a name is worse than none
        if (currentVal.length - (currentCaret - start) + insertion.length > MAX_SCRIPT_LENGTH) return
        replaceRangeWithUndo(start, currentCaret, insertion, caretOffset)
      },
      [closeAssist, replaceRangeWithUndo]
    )

    const openAssistAt = useCallback(
      (text: string, pos: number, minChars: number) => {
        const items = suggestions(text, pos, { minChars })
        if (items.length === 0) {
          setAssist((prev) => (prev.open ? CLOSED_ASSIST : prev))
          return
        }
        const position = computePopupPosition(text, pos)
        if (!position) {
          setAssist((prev) => (prev.open ? CLOSED_ASSIST : prev))
          return
        }
        setAssist({
          open: true,
          items,
          activeIndex: 0,
          navigated: false,
          caret: pos,
          position,
        })
      },
      [computePopupPosition]
    )

    const handleChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      const el = event.currentTarget
      const nextVal = el.value
      const nextCaret = el.selectionStart ?? nextVal.length
      didChangeInExecRef.current = true
      onChangeScript(nextVal)
      setCaret(nextCaret)

      const native = event.nativeEvent as InputEvent
      const inputType = typeof native?.inputType === 'string' ? native.inputType : ''

      if (suppressAssistOnceRef.current) {
        suppressAssistOnceRef.current = false
        closeAssist()
        return
      }

      // Most phone keyboards compose every word, so composing counts as typing
      const isTyping =
        inputType === 'insertText' ||
        inputType === 'insertCompositionText' ||
        inputType === 'deleteContentBackward' ||
        inputType === 'deleteContentForward'

      if (!isTyping) {
        closeAssist()
        return
      }

      openAssistAt(nextVal, nextCaret, assist.open ? 1 : 2)
    }

    const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        return
      }

      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault()
        closeAssist()
        onRunShortcut()
        return
      }

      if (event.ctrlKey && !event.altKey && !event.metaKey && (event.code === 'Space' || event.key === ' ')) {
        event.preventDefault()
        escapeNextTabRef.current = false
        const el = event.currentTarget
        const pos = el.selectionStart ?? el.value.length
        setCaret(pos)
        openAssistAt(el.value, pos, 0)
        return
      }

      if (event.key === ')') {
        const el = event.currentTarget
        const pos = el.selectionStart
        if (pos === el.selectionEnd && stepsOverParen(el.value, pos)) {
          event.preventDefault()
          escapeNextTabRef.current = false
          closeAssist()
          el.setSelectionRange(pos + 1, pos + 1)
          setCaret(pos + 1)
          return
        }
      }

      const modified = event.shiftKey || event.altKey || event.ctrlKey || event.metaKey
      if (assist.open && !modified) {
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          setAssist((prev) => ({
            ...prev,
            activeIndex: (prev.activeIndex + 1) % prev.items.length,
            navigated: true,
          }))
          return
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault()
          setAssist((prev) => ({
            ...prev,
            activeIndex: (prev.activeIndex - 1 + prev.items.length) % prev.items.length,
            navigated: true,
          }))
          return
        }
        if (event.key === 'Tab') {
          event.preventDefault()
          const item = assist.items[assist.activeIndex]
          if (item) acceptSuggestion(item)
          return
        }
        if (event.key === 'Enter') {
          if (assist.navigated) {
            event.preventDefault()
            const item = assist.items[assist.activeIndex]
            if (item) acceptSuggestion(item)
            return
          }
          // Untouched list: close and let Enter insert a newline as always
          closeAssist()
          return
        }
        if (event.key === 'Escape') {
          event.preventDefault()
          closeAssist()
          return
        }
        if (
          event.key === 'ArrowLeft' ||
          event.key === 'ArrowRight' ||
          event.key === 'Home' ||
          event.key === 'End' ||
          event.key === 'PageUp' ||
          event.key === 'PageDown'
        ) {
          closeAssist()
          return
        }
      }

      if (event.key === 'Escape') {
        escapeNextTabRef.current = true
        return
      }
      if (event.key === 'Tab') {
        if (event.shiftKey || escapeNextTabRef.current) {
          escapeNextTabRef.current = false
          return
        }
        event.preventDefault()
        const el = event.currentTarget
        replaceRangeWithUndo(el.selectionStart, el.selectionEnd, '    ', 4)
        return
      }
      escapeNextTabRef.current = false
    }

    const handleSelect = (event: React.SyntheticEvent<HTMLTextAreaElement>) => {
      const pos = event.currentTarget.selectionStart ?? 0
      setCaret(pos)
      if (assist.open && (pos !== assist.caret || event.currentTarget.selectionEnd !== pos)) {
        closeAssist()
      }
    }

    const activeOptionId =
      assist.open && assist.items[assist.activeIndex]
        ? `${listboxId}-opt-${assist.activeIndex}`
        : undefined

    const statusMessage = assist.open
      ? `${assist.items.length === 1 ? '1 suggestion' : `${assist.items.length} suggestions`} available.`
      : ''

    const sigFullTitle = activeCall ? `${activeCall.signature} — ${activeCall.summary}` : undefined

    return (
      <>
        <div className={hasError ? 'bt-code-box is-error' : 'bt-code-box'}>
          <div ref={gutterRef} className="bt-gutter mono" aria-hidden="true">
            {Array.from({ length: lineCount }, (_, idx) => {
              const num = idx + 1
              const isErr = errorLine === num
              return (
                <div
                  key={num}
                  className={isErr ? 'bt-gutter-line is-error-line' : 'bt-gutter-line'}
                >
                  {num}
                </div>
              )
            })}
          </div>
          <div className="bt-code-editor-wrap">
            <span ref={measureRef} className="bt-char-measure mono" aria-hidden="true">
              MMMMMMMMMM
            </span>
            <pre ref={highlightRef} className="bt-code-highlight mono" aria-hidden="true">
              <code>{highlightedScript}</code>
            </pre>
            <textarea
              ref={textareaRef}
              id={inputId}
              className="bt-textarea mono"
              value={script}
              maxLength={MAX_SCRIPT_LENGTH}
              onChange={handleChange}
              onKeyDown={handleKeyDown}
              onPaste={closeAssist}
              onClick={(e) => {
                setCaret(e.currentTarget.selectionStart ?? 0)
                closeAssist()
              }}
              onSelect={handleSelect}
              onFocus={(e) => {
                setFocused(true)
                setCaret(e.currentTarget.selectionStart ?? 0)
              }}
              onBlur={() => {
                setFocused(false)
                escapeNextTabRef.current = false
                closeAssist()
              }}
              onScroll={syncEditorLayers}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              rows={Math.min(18, Math.max(8, lineCount))}
              aria-autocomplete="list"
              aria-controls={assist.open ? listboxId : undefined}
              aria-activedescendant={activeOptionId}
              aria-invalid={hasError}
              aria-describedby={`${inputId}-hint${hasError ? ` ${inputId}-err` : ''}`}
            />

            {assist.open && assist.position ? (
              <ul
                ref={listboxRef}
                id={listboxId}
                role="listbox"
                aria-label="Script suggestions"
                className="bt-suggest-list"
                style={{
                  top: assist.position.top,
                  bottom: assist.position.bottom,
                  left: assist.position.left,
                  width: assist.position.width,
                  maxHeight: assist.position.maxHeight,
                }}
              >
                {assist.items.map((item, idx) => {
                  const isActive = idx === assist.activeIndex
                  return (
                    <li
                      key={item.label}
                      id={`${listboxId}-opt-${idx}`}
                      role="option"
                      aria-selected={isActive}
                      className={
                        isActive ? 'bt-suggest-option is-active' : 'bt-suggest-option'
                      }
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => acceptSuggestion(item)}
                    >
                      <div className="bt-suggest-head">
                        <span className="bt-suggest-label mono">{item.label}</span>
                        <span className="bt-suggest-detail mono">{item.detail}</span>
                      </div>
                      {item.summary ? (
                        <div className="bt-suggest-summary">{item.summary}</div>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            ) : null}
          </div>
        </div>

        <div className="bt-assist-status" role="status" aria-live="polite" aria-atomic="true">
          {statusMessage}
        </div>

        <div className="bt-sig-bar" aria-live="off">
          {activeCall ? (
            <div className="bt-sig-content" title={sigFullTitle}>
              <code className="mono bt-sig-code">
                {activeCall.parts ? (
                  <>
                    {activeCall.parts.before}
                    <strong className="bt-sig-arg">{activeCall.parts.active}</strong>
                    {activeCall.parts.after}
                  </>
                ) : (
                  activeCall.signature
                )}
              </code>
              {activeCall.summary ? (
                <span className="bt-sig-summary"> — {activeCall.summary}</span>
              ) : null}
            </div>
          ) : null}
        </div>
      </>
    )
  }
)

export default ScriptCodeEditor
