import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CheckResponse } from '../../api/backtestApi.ts'
import { useMarketStore } from '../../store/useMarketStore.ts'
import type { BlockStrategy, BlockValidationIssue } from '../../utils/backtest/blocks.ts'
import {
  BACKTEST_REFERENCE,
  filterReferenceItems,
  type FunctionRefItem,
} from '../../utils/backtest/reference.ts'
import { MAX_SCRIPT_LENGTH, type StrategyKind } from '../../utils/backtest/storage.ts'
import {
  BACKTEST_TEMPLATES,
  getTemplateById,
  resolveTemplateForTickers,
  type BacktestTemplate,
  type TemplateGroup,
} from '../../utils/backtest/templates.ts'
import BlocksBuilder from './builder/BlocksBuilder.tsx'

export interface StrategyEditorProps {
  strategyId: string
  strategyName: string
  strategyKind: StrategyKind
  script: string
  blocks: BlockStrategy | null
  blockIssues: readonly BlockValidationIssue[]
  canUndoBlocks: boolean
  canRedoBlocks: boolean
  hasDetachedBlocksUndo: boolean
  hasSavedScriptUndo: boolean
  checkResult: CheckResponse | undefined
  isChecking: boolean
  onChangeName: (name: string) => void
  onChangeScript: (script: string) => void
  onChangeBlocks: (blocks: BlockStrategy) => void
  onUndoBlocks: () => void
  onRedoBlocks: () => void
  onConvertToScript: () => void
  onRestoreBlocks: () => void
  onSwitchToBlocksFromScript: () => void
  onRestoreSavedScript: () => void
  onApplyTemplate: (template: BacktestTemplate) => void
  onRunShortcut: () => void
}

export const TEMPLATE_GROUPS: readonly TemplateGroup[] = [
  'Baseline',
  'Trend',
  'Mean Reversion',
  'Rotation',
  'Risk & Sizing',
  'Macro',
  'Long / Short',
]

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

/** Highlight top-level function keywords (`def`, `return`) outside comments and string literals. */
function highlightScriptKeywords(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = []
  const tokenRe = /(#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:def|return)\b)/g
  let last = 0
  let match: RegExpExecArray | null
  let key = 0
  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(text.slice(last, match.index))
    }
    const tok = match[0]
    if (tok === 'def' || tok === 'return') {
      nodes.push(
        <span key={key++} className="bt-kw">
          {tok}
        </span>
      )
    } else {
      nodes.push(tok)
    }
    last = match.index + tok.length
  }
  if (last < text.length) {
    nodes.push(text.slice(last))
  }
  // Trailing newline keeps pre height synced with textarea
  if (text.endsWith('\n')) nodes.push('\n')
  return nodes
}

export default function StrategyEditor({
  strategyId,
  strategyName,
  strategyKind,
  script,
  blocks,
  blockIssues,
  canUndoBlocks,
  canRedoBlocks,
  hasDetachedBlocksUndo,
  hasSavedScriptUndo,
  checkResult,
  isChecking,
  onChangeName,
  onChangeScript,
  onChangeBlocks,
  onUndoBlocks,
  onRedoBlocks,
  onConvertToScript,
  onRestoreBlocks,
  onSwitchToBlocksFromScript,
  onRestoreSavedScript,
  onApplyTemplate,
  onRunShortcut,
}: StrategyEditorProps) {
  const templateSelectId = useId()
  const nameInputId = useId()
  const scriptInputId = useId()
  const refSearchId = useId()

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const gutterRef = useRef<HTMLDivElement>(null)
  const highlightRef = useRef<HTMLPreElement>(null)
  const escapeNextTabRef = useRef(false)

  const [viewMode, setViewMode] = useState<'blocks' | 'script'>(strategyKind)
  const [confirmBlocksSwitch, setConfirmBlocksSwitch] = useState(false)
  const [refOpen, setRefOpen] = useState(false)
  const [refQuery, setRefQuery] = useState('')

  useEffect(() => {
    setViewMode(strategyKind)
    setConfirmBlocksSwitch(false)
  }, [strategyKind, strategyId])

  const selectedTickers = useMarketStore((s) => s.selectedTickers)

  const activeTemplate = useMemo(() => getTemplateById(strategyId) ?? null, [strategyId])
  const isUnchangedTemplate = useMemo(() => {
    if (!activeTemplate) return false
    const resolved = resolveTemplateForTickers(activeTemplate, selectedTickers)
    if (resolved.blocks) {
      return (
        strategyKind === 'blocks' &&
        blocks !== null &&
        JSON.stringify(blocks) === JSON.stringify(resolved.blocks)
      )
    }
    return strategyKind === 'script' && script.trim() === resolved.script.trim()
  }, [activeTemplate, selectedTickers, strategyKind, blocks, script])

  const groupedTemplates = useMemo(() => {
    return TEMPLATE_GROUPS.map((group) => ({
      group,
      items: BACKTEST_TEMPLATES.filter((tpl) => tpl.group === group),
    })).filter((entry) => entry.items.length > 0)
  }, [])

  const lineCount = useMemo(() => Math.max(8, script.split('\n').length), [script])
  const errorInfo = checkResult && !checkResult.ok ? checkResult.error : null
  const errorLine = errorInfo?.line ?? null

  const filteredRef = useMemo(
    () => filterReferenceItems(BACKTEST_REFERENCE, refQuery),
    [refQuery]
  )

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
  }, [])

  useLayoutEffect(() => {
    syncEditorLayers()
    const ta = textareaRef.current
    if (!ta || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      syncEditorLayers()
    })
    observer.observe(ta)
    return () => observer.disconnect()
  }, [syncEditorLayers, script, viewMode, strategyKind])

  const highlightedScript = useMemo(() => highlightScriptKeywords(script), [script])

  const jumpToLine = (line: number) => {
    const el = textareaRef.current
    if (!el) return
    const offset = getLineStartOffset(script, line)
    el.focus()
    el.setSelectionRange(offset, offset)
    const lineHeight = 20
    el.scrollTop = Math.max(0, (line - 3) * lineHeight)
    syncEditorLayers()
  }

  const insertAtCursor = (snippet: string) => {
    const el = textareaRef.current
    if (!el) {
      onChangeScript(script ? `${script}\n${snippet}` : snippet)
      return
    }
    const start = el.selectionStart ?? script.length
    const end = el.selectionEnd ?? script.length
    const next = `${script.slice(0, start)}${snippet}${script.slice(end)}`
    onChangeScript(next)
    const caret = start + snippet.length
    window.requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(caret, caret)
    })
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault()
      onRunShortcut()
      return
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
      const start = el.selectionStart
      const end = el.selectionEnd
      const next = `${script.slice(0, start)}    ${script.slice(end)}`
      onChangeScript(next)
      const caret = start + 4
      window.requestAnimationFrame(() => {
        el.setSelectionRange(caret, caret)
      })
      return
    }
    escapeNextTabRef.current = false
  }

  const handleTemplateSelect = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const tpl = getTemplateById(event.target.value)
    if (tpl) onApplyTemplate(tpl)
  }

  const handleInsertRef = (item: FunctionRefItem) => {
    insertAtCursor(item.insertText)
  }

  const handleSelectMode = (mode: 'blocks' | 'script') => {
    if (mode === 'blocks' && strategyKind === 'script') {
      setConfirmBlocksSwitch(true)
      return
    }
    setConfirmBlocksSwitch(false)
    setViewMode(mode)
  }

  const confirmSwitchToBlocks = () => {
    setConfirmBlocksSwitch(false)
    onSwitchToBlocksFromScript()
    setViewMode('blocks')
  }

  return (
    <div className="bt-editor">
      <div className="bt-editor-mode-row">
        <div className="segmented" role="tablist" aria-label="Strategy editor mode">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'blocks'}
            className={viewMode === 'blocks' ? 'segmented-btn is-active' : 'segmented-btn'}
            onClick={() => handleSelectMode('blocks')}
          >
            Blocks
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'script'}
            className={viewMode === 'script' ? 'segmented-btn is-active' : 'segmented-btn'}
            onClick={() => handleSelectMode('script')}
          >
            Script
          </button>
        </div>

        <span className="bt-check-badge" aria-live="polite">
          {blockIssues.length > 0
            ? 'Fix block issues'
            : isChecking
              ? 'Checking…'
              : errorInfo
                ? 'Script has an error'
                : checkResult?.ok
                  ? `Valid (${checkResult.style === 'target' ? 'target weights' : 'entry/exit rules'})`
                  : ''}
        </span>
      </div>

      {confirmBlocksSwitch && strategyKind === 'script' ? (
        <div className="bt-detach-banner" role="region" aria-label="Switch to Blocks confirmation">
          <div className="bt-detach-copy">
            <strong>Switch to Blocks?</strong>
            <span>
              {hasDetachedBlocksUndo
                ? 'This restores the last blocks for this strategy. Your current script is kept so you can restore it anytime.'
                : 'Handwritten scripts are not converted into blocks, so this starts a fresh block strategy. Your script is kept so you can restore it anytime.'}
            </span>
          </div>
          <div className="bt-detach-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={confirmSwitchToBlocks}>
              Use Blocks
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setConfirmBlocksSwitch(false)}
            >
              Stay in script
            </button>
          </div>
        </div>
      ) : null}

      {strategyKind === 'blocks' && hasSavedScriptUndo ? (
        <div className="bt-detach-banner">
          <div className="bt-detach-copy">
            <span>Your handwritten script is saved.</span>
          </div>
          <button type="button" className="btn btn-sm" onClick={onRestoreSavedScript}>
            Restore my script
          </button>
        </div>
      ) : null}

      <div className="bt-editor-top">
        <div className="bt-field">
          <label htmlFor={templateSelectId} className="bt-label">
            Template
          </label>
          <select
            id={templateSelectId}
            className="bt-select"
            value={activeTemplate ? activeTemplate.id : ''}
            onChange={handleTemplateSelect}
          >
            {!activeTemplate && <option value="">Custom strategy</option>}
            {groupedTemplates.map(({ group, items }) => (
              <optgroup key={group} label={group}>
                {items.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.blocks ? `${tpl.name} (Blocks)` : tpl.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        <div className="bt-field">
          <label htmlFor={nameInputId} className="bt-label">
            Strategy name
          </label>
          <input
            id={nameInputId}
            type="text"
            className="bt-input"
            value={strategyName}
            maxLength={80}
            placeholder="My strategy"
            onChange={(e) => onChangeName(e.target.value)}
          />
        </div>
      </div>

      {activeTemplate && isUnchangedTemplate ? (
        <p className="bt-template-desc">
          {activeTemplate.blocks ? <span className="bt-blocks-badge">Blocks</span> : null}
          <strong>{activeTemplate.summary}</strong> {activeTemplate.explain}
        </p>
      ) : null}

      {viewMode === 'blocks' && strategyKind === 'blocks' && blocks ? (
        <BlocksBuilder
          strategy={blocks}
          canUndo={canUndoBlocks}
          canRedo={canRedoBlocks}
          onChange={onChangeBlocks}
          onUndo={onUndoBlocks}
          onRedo={onRedoBlocks}
        />
      ) : viewMode === 'script' && strategyKind === 'blocks' && blocks ? (
        <div className="bt-detach-view">
          <div className="bt-detach-banner">
            <div className="bt-detach-copy">
              <strong>Generated from Blocks</strong>
              <span>
                {blockIssues.length > 0
                  ? `Fix block issues before converting to a script: ${blockIssues[0].message}`
                  : 'You can inspect the compiled script below. Converting to a script lets you edit every line freely, but it will no longer follow the visual blocks.'}
              </span>
            </div>
            <div className="bt-detach-actions">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={blockIssues.length > 0}
                onClick={onConvertToScript}
              >
                Edit as script
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setViewMode('blocks')}
              >
                Back to blocks
              </button>
            </div>
          </div>
          <pre className="bt-script-preview mono">
            <code>{script}</code>
          </pre>
        </div>
      ) : (
        <>
          {hasDetachedBlocksUndo ? (
            <div className="bt-detach-banner">
              <div className="bt-detach-copy">
                <span>This strategy was converted from Blocks and no longer follows them.</span>
              </div>
              <button type="button" className="btn btn-sm" onClick={onRestoreBlocks}>
                Undo: return to blocks
              </button>
            </div>
          ) : null}

          <div className="bt-code-field">
            <div className="bt-code-label-row">
              <label htmlFor={scriptInputId} className="bt-label">
                Strategy script
              </label>
            </div>

            <div className={errorInfo ? 'bt-code-box is-error' : 'bt-code-box'}>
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
                <pre ref={highlightRef} className="bt-code-highlight mono" aria-hidden="true">
                  <code>{highlightedScript}</code>
                </pre>
                <textarea
                  ref={textareaRef}
                  id={scriptInputId}
                  className="bt-textarea mono"
                  value={script}
                  maxLength={MAX_SCRIPT_LENGTH}
                  onChange={(e) => onChangeScript(e.target.value)}
                  onKeyDown={handleKeyDown}
                  onScroll={syncEditorLayers}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  rows={Math.min(18, Math.max(8, lineCount))}
                  aria-invalid={Boolean(errorInfo)}
                  aria-describedby={`${scriptInputId}-hint${errorInfo ? ` ${scriptInputId}-err` : ''}`}
                />
              </div>
            </div>

            <p id={`${scriptInputId}-hint`} className="bt-editor-hint">
              Tab inserts 4 spaces · Press <kbd className="kbd-key">Esc</kbd> then{' '}
              <kbd className="kbd-key">Tab</kbd> to leave editor ·{' '}
              <kbd className="kbd-key">Ctrl/⌘</kbd>+<kbd className="kbd-key">Enter</kbd> to run
            </p>

            {errorInfo ? (
              <div id={`${scriptInputId}-err`} className="bt-script-error" role="alert">
                <span className="status-dot status-dot--critical" aria-hidden="true" />
                <span className="bt-script-error-text">
                  {errorLine !== null ? `Line ${errorLine}: ` : ''}
                  {errorInfo.message}
                </span>
                {errorLine !== null ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => jumpToLine(errorLine)}
                  >
                    Jump to line {errorLine}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="bt-ref-box">
            <button
              type="button"
              className="btn btn-ghost btn-sm bt-ref-toggle"
              aria-expanded={refOpen}
              onClick={() => setRefOpen((prev) => !prev)}
            >
              <span>Function reference ({BACKTEST_REFERENCE.length})</span>
              <span aria-hidden="true">{refOpen ? '▴' : '▾'}</span>
            </button>

            {refOpen ? (
              <div className="bt-ref-panel">
                <div className="bt-ref-search-row">
                  <label htmlFor={refSearchId} className="sr-only">
                    Search backtest functions
                  </label>
                  <input
                    id={refSearchId}
                    type="search"
                    className="bt-input"
                    placeholder="Search functions (e.g. sma, rsi, top, stop_loss)…"
                    value={refQuery}
                    onChange={(e) => setRefQuery(e.target.value)}
                  />
                </div>

                {filteredRef.length === 0 ? (
                  <p className="bt-ref-empty">No matching functions.</p>
                ) : (
                  <ul className="bt-ref-list">
                    {filteredRef.map((item) => (
                      <li key={item.name} className="bt-ref-li">
                        <button
                          type="button"
                          className="bt-ref-item"
                          onClick={() => handleInsertRef(item)}
                          title={`Insert ${item.insertText}`}
                        >
                          <div className="bt-ref-item-head">
                            <code className="mono bt-ref-sig">{item.signature}</code>
                            <span className="bt-ref-group">{item.group}</span>
                          </div>
                          <div className="bt-ref-summary">{item.summary}</div>
                          <div className="bt-ref-example mono">e.g. {item.example}</div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  )
}
