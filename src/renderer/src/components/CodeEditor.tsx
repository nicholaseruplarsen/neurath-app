import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import { useFindShortcut } from '@/data/find'
import { basicSetup } from 'codemirror'
import { Decoration, EditorView, GutterMarker, gutter, keymap, type DecorationSet } from '@codemirror/view'
import { Annotation, Compartment, EditorSelection, EditorState, Prec, RangeSet, StateEffect, StateField, Text, type Extension } from '@codemirror/state'
import { unifiedMergeView } from '@codemirror/merge'
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language'
import { addCursorAbove, addCursorBelow, isolateHistory, selectLine } from '@codemirror/commands'
import { openSearchPanel, selectSelectionMatches } from '@codemirror/search'
import { cursorFind } from '@/components/cm-find'
import { lintGutter, setDiagnostics, type Diagnostic } from '@codemirror/lint'
import { stex } from '@codemirror/legacy-modes/mode/stex'
import { tags as t } from '@lezer/highlight'
import { css } from '@codemirror/lang-css'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { html } from '@codemirror/lang-html'
import { python } from '@codemirror/lang-python'
import { isTex, type EditorProblem } from '@/data/tex'
import { usePersistentState } from '@/data/persist'
import { changesFrom, rebase, type AskIncoming, type AskSpan } from '@/data/tex-ask'

function languageFor(path: string): Extension {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  if (['css', 'scss', 'less'].includes(ext)) return css()
  if (['ts', 'mts', 'cts'].includes(ext)) return javascript({ typescript: true })
  if (ext === 'tsx') return javascript({ typescript: true, jsx: true })
  if (['js', 'mjs', 'cjs'].includes(ext)) return javascript()
  if (ext === 'jsx') return javascript({ jsx: true })
  if (['json', 'jsonl', 'webmanifest'].includes(ext)) return json()
  if (['md', 'markdown', 'mdx'].includes(ext)) return markdown()
  if (['html', 'htm', 'svg', 'xml', 'vue'].includes(ext)) return html()
  if (['py', 'pyi'].includes(ext)) return python()
  if (['tex', 'sty', 'cls', 'ltx', 'bib'].includes(ext)) return StreamLanguage.define(stex)
  return []
}

const colours = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword], color: 'var(--clay)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--success)' },
  { tag: [t.number, t.bool, t.null, t.atom, t.color, t.unit], color: 'var(--warning)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--text-faint)', fontStyle: 'italic' },
  { tag: [t.propertyName, t.attributeName], color: 'var(--info)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.className, t.typeName, t.tagName], color: 'var(--g-belief)' },
  { tag: [t.definition(t.variableName), t.labelName], color: 'var(--text)' },
  { tag: [t.heading], color: 'var(--text)', fontWeight: '600' },
  { tag: [t.link, t.url], color: 'var(--info)', textDecoration: 'underline' },
  { tag: [t.emphasis], fontStyle: 'italic' },
  { tag: [t.strong], fontWeight: '600' },
  { tag: [t.invalid], color: 'var(--danger)' }
])

const look = EditorView.theme({
  '&': { height: '100%', fontSize: '12.5px', backgroundColor: 'transparent', color: 'var(--text)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.65' },
  '.cm-content': { caretColor: 'var(--text)', padding: '8px 0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text)' },
  '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--text-faint)', border: 'none' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text-muted)' },
  '.cm-activeLine': { backgroundColor: 'var(--surface-hover)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'var(--info-soft)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--warning-soft)' },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--surface-press)', outline: 'none' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--surface-press)', border: 'none', color: 'var(--text-muted)' },
  '.cm-panels': { backgroundColor: 'var(--bg-sunken)', color: 'var(--text)', borderColor: 'var(--border)' },
  '.cm-panel input, .cm-panel button': { font: 'inherit', fontSize: '12px' },
  '.cm-textfield': { backgroundColor: 'var(--surface)', border: '1px solid var(--border-strong)', borderRadius: '4px', color: 'var(--text)' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--surface)', border: '1px solid var(--border-strong)', borderRadius: '4px', color: 'var(--text)' },
  '.cm-panels.cm-panels-top': { position: 'absolute', top: '6px', right: '18px', left: 'auto', zIndex: 5, border: 'none', backgroundColor: 'transparent' },
  '.cm-find': { display: 'flex', alignItems: 'center', gap: '4px', padding: '5px 6px', borderRadius: '6px', border: '1px solid var(--border)', backgroundColor: 'var(--surface)', boxShadow: 'var(--shadow-pop)', fontSize: '12.5px' },
  '.cm-find-box': { display: 'flex', alignItems: 'center', gap: '1px', width: '260px', padding: '0 3px 0 0', borderRadius: '4px', border: '1px solid var(--border-strong)', backgroundColor: 'var(--bg-sunken)' },
  '.cm-find-box:focus-within': { borderColor: 'var(--info)' },
  '.cm-find-input': { flex: '1', minWidth: '0', border: 'none', outline: 'none', background: 'transparent', color: 'var(--text)', font: 'inherit', padding: '4px 6px' },
  '.cm-find-opt': { border: '1px solid transparent', borderRadius: '3px', background: 'none', color: 'var(--text-muted)', font: 'inherit', fontSize: '11.5px', padding: '1px 4px', cursor: 'pointer' },
  '.cm-find-opt.is-word': { textDecoration: 'underline' },
  '.cm-find-opt[aria-pressed="true"]': { color: 'var(--text)', borderColor: 'var(--info)', backgroundColor: 'var(--info-soft)' },
  '.cm-find-count': { minWidth: '64px', padding: '0 4px', color: 'var(--text-muted)', whiteSpace: 'nowrap' },
  '.cm-find.is-none .cm-find-count': { color: 'var(--danger)' },
  '.cm-find-btn': { width: '24px', height: '24px', border: 'none', borderRadius: '4px', background: 'none', color: 'var(--text-muted)', font: 'inherit', cursor: 'pointer' },
  '.cm-find-btn:hover:not(:disabled)': { backgroundColor: 'var(--surface-hover)', color: 'var(--text)' },
  '.cm-find-btn:disabled': { opacity: '0.4', cursor: 'default' },
  '.cm-searchMatch': { backgroundColor: 'color-mix(in srgb, var(--warning) 28%, transparent)', borderRadius: '2px' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--clay)', color: 'var(--bg)', borderRadius: '2px', outline: '2px solid var(--clay)' },
  '.cm-searchMatch.cm-searchMatch-selected *': { color: 'inherit' },
  '.cm-tooltip': { backgroundColor: 'var(--surface)', border: '1px solid var(--border-strong)', color: 'var(--text)' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--surface-press)', color: 'var(--text)' }
})

const cursorKeys = Prec.high(
  keymap.of([
    { key: 'Mod-l', run: selectLine, preventDefault: true },
    { key: 'Mod-Shift-l', run: selectSelectionMatches, preventDefault: true },
    { key: 'Mod-Alt-ArrowUp', run: addCursorAbove, preventDefault: true },
    { key: 'Mod-Alt-ArrowDown', run: addCursorBelow, preventDefault: true },
    { key: 'Mod-Alt-f', run: openSearchPanel, preventDefault: true }
  ])
)

const texKeys = keymap.of([
  {
    key: 'Mod-t',
    preventDefault: true,
    run: (v) => {
      v.dispatch(
        v.state.changeByRange((r) => ({
          changes: [
            { from: r.from, insert: '\\text{' },
            { from: r.to, insert: '}' }
          ],
          range: r.empty ? EditorSelection.cursor(r.from + 6) : EditorSelection.range(r.from + 6, r.to + 6)
        }))
      )
      return true
    }
  }
])

const fromAgent = Annotation.define<boolean>()
const setWaiting = StateEffect.define<{ from: number; to: number } | null>()
const waitingMark = Decoration.mark({ class: 'cm-ask-waiting' })
const waitingField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, tr) {
    marks = marks.map(tr.changes)
    for (const e of tr.effects)
      if (e.is(setWaiting)) {
        const r = e.value
        marks = r && r.to > r.from && r.to <= tr.state.doc.length ? Decoration.set([waitingMark.range(r.from, r.to)]) : Decoration.none
      }
    return marks
  },
  provide: (f) => EditorView.decorations.from(f)
})

export interface EditorMark {
  id: string
  from: number
  to: number
  kind: 'highlight' | 'comment'
  text: string
}

class NoteMarker extends GutterMarker {
  constructor(readonly ids: string[], readonly kind: string, readonly label: string) {
    super()
  }
  eq(o: NoteMarker) {
    return o.kind === this.kind && o.label === this.label && o.ids.join() === this.ids.join()
  }
  toDOM() {
    const d = document.createElement('div')
    d.className = `cm-pdf-note is-${this.kind}`
    d.title = this.label
    return d
  }
}

const setNotes = StateEffect.define<EditorMark[]>()
const notesField = StateField.define<RangeSet<NoteMarker>>({
  create: () => RangeSet.empty,
  update(set, tr) {
    for (const e of tr.effects) if (e.is(setNotes)) return notesSet(tr.state, e.value)
    return tr.docChanged ? set.map(tr.changes) : set
  }
})

function notesSet(state: EditorState, marks: EditorMark[]): RangeSet<NoteMarker> {
  const byLine = new Map<number, EditorMark[]>()
  for (const m of marks)
    for (let l = Math.max(1, m.from); l <= Math.min(m.to, state.doc.lines); l++) byLine.set(l, [...(byLine.get(l) ?? []), m])
  const lines = [...byLine.keys()].sort((a, b) => a - b)
  return RangeSet.of(
    lines.map((l) => {
      const ms = byLine.get(l)!
      const label = `${ms.length === 1 ? 'PDF comment' : `${ms.length} PDF comments`}: ${ms.map((m) => m.text.replace(/\s+/g, ' ').slice(0, 120)).join(' · ')} (click to show it beside the PDF)`
      return new NoteMarker(ms.map((m) => m.id), ms.some((m) => m.kind === 'comment') ? 'comment' : 'highlight', label).range(state.doc.line(l).from)
    })
  )
}

export interface EditorAsk {
  onOpen: (span: AskSpan, at: { left: number; top: number }, refocus: () => void) => void
  waiting: { from: number; to: number } | null
  incoming: AskIncoming | null
  onApplied: (text: string, overlap: boolean) => void
  undo: number
  dismiss: number
  onDiff: (shown: boolean) => void
}

function diagnosticsFor(state: EditorState, problems: EditorProblem[]): Diagnostic[] {
  return problems
    .filter((p) => p.line >= 1 && p.line <= state.doc.lines)
    .map((p) => {
      const l = state.doc.line(p.line)
      return { from: l.from, to: l.to, severity: p.severity, message: p.message, source: 'Tectonic' }
    })
}

export function CodeEditor({
  path,
  doc,
  version,
  label,
  memoryKey,
  onChange,
  onSave,
  problems,
  onSync,
  jump,
  ask,
  marks,
  onMark,
  children
}: {
  path: string
  doc: string
  version: number
  label: string
  memoryKey: string
  onChange: (text: string) => void
  onSave: () => void
  problems?: EditorProblem[]
  onSync?: (line: number) => void
  jump?: { line: number; to?: number; ask?: boolean; n: number } | null
  ask?: EditorAsk
  marks?: EditorMark[]
  onMark?: (id: string) => void
  children?: ReactNode
}) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const openFind = useCallback(() => {
    const v = view.current
    if (!v) return
    v.focus()
    openSearchPanel(v)
  }, [])
  useFindShortcut(openFind, host)
  const box = useRef<HTMLDivElement>(null)
  const handlers = useRef({ onChange, onSave, onSync, ask, onMark })
  handlers.current = { onChange, onSave, onSync, ask, onMark }
  const diffSlot = useRef(new Compartment())
  const wrapSlot = useRef(new Compartment())
  const [wrap, setWrap] = usePersistentState<boolean>('editor.wordWrap', false)
  const wrapRef = useRef(wrap)
  wrapRef.current = wrap
  const setWrapRef = useRef(setWrap)
  setWrapRef.current = setWrap
  useEffect(() => {
    view.current?.dispatch({ effects: wrapSlot.current.reconfigure(wrap ? EditorView.lineWrapping : []) })
  }, [wrap])
  const diffBase = useRef<Text | null>(null)
  const hideDiff = () => {
    const v = view.current
    if (!v || !diffBase.current) return
    diffBase.current = null
    v.dispatch({ effects: diffSlot.current.reconfigure([]) })
    handlers.current.ask?.onDiff(false)
  }
  const hideDiffRef = useRef(hideDiff)
  hideDiffRef.current = hideDiff
  const openAsk = (v: EditorView) => {
    const a = handlers.current.ask
    if (!a) return false
    const r = v.state.selection.main
    const from = r.empty ? v.state.doc.lineAt(r.head).from : r.from
    const to = r.empty ? v.state.doc.lineAt(r.head).to : r.to
    const c = v.coordsAtPos(to) ?? v.coordsAtPos(from)
    const b = box.current?.getBoundingClientRect()
    const at = c && b ? { left: Math.max(8, Math.min(c.left - b.left, b.width - 380)), top: Math.min(c.bottom - b.top + 6, b.height - 180) } : { left: 16, top: 16 }
    if (r.empty) v.dispatch({ selection: EditorSelection.range(from, to) })
    a.onOpen({ from, to, text: v.state.sliceDoc(from, to), lines: [v.state.doc.lineAt(from).number, v.state.doc.lineAt(to).number] }, at, () => v.focus())
    return true
  }

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc,
        extensions: [
          wrapSlot.current.of(wrapRef.current ? EditorView.lineWrapping : []),
          Prec.highest(
            EditorView.domEventHandlers({
              keydown: (e) => {
                if (e.code !== 'KeyZ' || !e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return false
                e.preventDefault()
                setWrapRef.current((w) => !w)
                return true
              }
            })
          ),
          keymap.of([
            {
              key: 'Mod-s',
              preventDefault: true,
              run: () => {
                handlers.current.onSave()
                return true
              }
            },
            { key: 'Mod-k', preventDefault: true, run: openAsk },
            { key: 'Mod-i', preventDefault: true, run: openAsk },
            {
              key: 'Mod-Alt-j',
              preventDefault: true,
              run: (v) => {
                const sync = handlers.current.onSync
                if (!sync) return false
                sync(v.state.doc.lineAt(v.state.selection.main.head).number)
                return true
              }
            }
          ]),
          cursorKeys,
          cursorFind,
          basicSetup,
          EditorView.clickAddsSelectionRange.of((e) => e.altKey),
          languageFor(path),
          isTex(path)
            ? [
                texKeys,
                lintGutter(),
                notesField,
                gutter({
                  class: 'cm-pdf-gutter',
                  markers: (v) => v.state.field(notesField),
                  domEventHandlers: {
                    mousedown: (v, line) => {
                      let id: string | null = null
                      v.state.field(notesField).between(line.from, line.from, (_f, _t, m) => {
                        id = m.ids[0] ?? null
                      })
                      if (!id) return false
                      handlers.current.onMark?.(id)
                      return true
                    }
                  }
                })
              ]
            : [],
          syntaxHighlighting(colours),
          look,
          EditorView.contentAttributes.of({ 'aria-label': label }),
          waitingField,
          diffSlot.current.of([]),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return
            handlers.current.onChange(u.state.doc.toString())
            if (diffBase.current && !u.transactions.some((tr) => tr.annotation(fromAgent))) queueMicrotask(() => hideDiffRef.current())
          })
        ]
      })
    })
    view.current = v
    const key = `neurath.scroll.${memoryKey}`
    try {
      const p = JSON.parse(localStorage.getItem(key) ?? 'null') as { top: number; left: number } | null
      if (p) requestAnimationFrame(() => v.scrollDOM.scrollTo(p.left, p.top))
    } catch {
    }
    let saving = 0
    const onScroll = () => {
      if (saving) return
      saving = requestAnimationFrame(() => {
        saving = 0
        try {
          localStorage.setItem(key, JSON.stringify({ top: v.scrollDOM.scrollTop, left: v.scrollDOM.scrollLeft }))
        } catch {
        }
      })
    }
    v.scrollDOM.addEventListener('scroll', onScroll)
    return () => {
      v.scrollDOM.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(saving)
      v.destroy()
      view.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const shown = useRef(version)
  useEffect(() => {
    const v = view.current
    if (!v || shown.current === version) return
    shown.current = version
    if (v.state.doc.toString() !== doc) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: doc } })
  }, [version, doc])

  useEffect(() => {
    const v = view.current
    if (!v || !jump || jump.line < 1) return
    const l = v.state.doc.line(Math.min(jump.line, v.state.doc.lines))
    const e = v.state.doc.line(Math.min(Math.max(jump.to ?? jump.line, jump.line), v.state.doc.lines))
    v.dispatch({ selection: EditorSelection.range(l.from, e.to), effects: EditorView.scrollIntoView(l.from, { y: 'center' }) })
    v.focus()
    if (jump.ask) requestAnimationFrame(() => view.current === v && openAsk(v))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jump])

  useEffect(() => {
    const v = view.current
    if (!v || !isTex(path)) return
    v.dispatch({ effects: setNotes.of(marks ?? []) })
  }, [marks, path])

  const waiting = ask?.waiting
  useEffect(() => {
    view.current?.dispatch({ effects: setWaiting.of(waiting ?? null) })
  }, [waiting])

  const incoming = ask?.incoming
  useEffect(() => {
    const v = view.current
    if (!v || !incoming) return
    const before = v.state.doc
    const { changes, overlap } = rebase(incoming, before.toString())
    if (changes.empty) return handlers.current.ask?.onApplied(before.toString(), overlap)
    const first = !diffBase.current
    if (first) diffBase.current = before
    v.dispatch({
      changes,
      annotations: [fromAgent.of(true), isolateHistory.of('full')],
      effects: first ? diffSlot.current.reconfigure(unifiedMergeView({ original: before, mergeControls: false, gutter: true, allowInlineDiffs: false })) : undefined
    })
    const at = changes.mapPos(incoming.from, 1)
    v.dispatch({ effects: EditorView.scrollIntoView(Math.min(at, v.state.doc.length), { y: 'center' }) })
    handlers.current.ask?.onApplied(v.state.doc.toString(), overlap)
    if (first) handlers.current.ask?.onDiff(true)
  }, [incoming])

  const undoN = ask?.undo ?? 0
  useEffect(() => {
    const v = view.current
    const base = diffBase.current
    if (!v || !base || !undoN) return
    const cur = v.state.doc.toString()
    v.dispatch({ changes: changesFrom(cur, base.toString()), annotations: [isolateHistory.of('full')], userEvent: 'undo' })
    hideDiffRef.current()
    v.focus()
  }, [undoN])

  const dismissN = ask?.dismiss ?? 0
  useEffect(() => {
    if (dismissN) hideDiffRef.current()
  }, [dismissN])

  useEffect(() => {
    const v = view.current
    if (!v || !problems) return
    v.dispatch(setDiagnostics(v.state, diagnosticsFor(v.state, problems)))
  }, [problems])

  return (
    <div className="lf-cm-box" ref={box}>
      <div className="lf-cm" ref={host} data-find-pane="" />
      {children}
    </div>
  )
}
