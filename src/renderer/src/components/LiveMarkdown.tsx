import { useEffect, useRef } from 'react'
import { Annotation, EditorSelection, EditorState, Prec, StateEffect, StateField, type Extension, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, keymap, placeholder as cmPlaceholder, type DecorationSet } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { markdown, markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import { mathSpans, minimalChange, touches, type MathSpan } from '@/data/live-md'
import { htmlMarkdown } from '@/data/quote'

const fromStore = Annotation.define<boolean>()
const setFocused = StateEffect.define<boolean>()
const focused = StateField.define<boolean>({
  create: () => false,
  update: (v, tr) => tr.effects.reduce((acc, e) => (e.is(setFocused) ? e.value : acc), v)
})

class MathWidget extends WidgetType {
  constructor(readonly tex: string, readonly display: boolean, readonly open: number) {
    super()
  }
  eq(o: MathWidget): boolean {
    return o.tex === this.tex && o.display === this.display
  }
  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement(this.display ? 'div' : 'span')
    el.className = this.display ? 'cm-lp-math cm-lp-math-block' : 'cm-lp-math'
    el.title = 'Click to edit the LaTeX'
    try {
      el.innerHTML = katex.renderToString(this.tex, { displayMode: this.display, throwOnError: false, strict: 'ignore', trust: false, output: 'html' })
    } catch {
      el.textContent = this.tex
      el.classList.add('is-error')
    }
    el.addEventListener('mousedown', (e) => {
      if ((e as MouseEvent).button !== 0) return
      e.preventDefault()
      const at = view.posAtDOM(el)
      view.dispatch({ selection: { anchor: Math.min(at + this.open, view.state.doc.length) }, effects: setFocused.of(true) })
      view.focus()
    })
    return el
  }
  ignoreEvent(e: Event): boolean {
    return e.type === 'mousedown'
  }
}

class BulletWidget extends WidgetType {
  eq(): boolean {
    return true
  }
  toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = 'cm-lp-bullet'
    el.textContent = '•'
    return el
  }
}

const hide = Decoration.replace({})
const bullet = Decoration.replace({ widget: new BulletWidget() })
const MARKS: Record<string, string> = { Emphasis: 'cm-lp-em', StrongEmphasis: 'cm-lp-strong', InlineCode: 'cm-lp-code', Strikethrough: 'cm-lp-strike', Link: 'cm-lp-link' }
const HIDDEN_MARKS = new Set(['EmphasisMark', 'CodeMark', 'StrikethroughMark', 'LinkMark', 'URL'])

function build(state: EditorState): DecorationSet {
  const doc = state.doc
  const text = doc.toString()
  const ranges = state.field(focused) ? state.selection.ranges : []
  const live = (from: number, to: number) => touches(ranges, from, to)
  const lineOf = (pos: number) => doc.lineAt(pos)
  const math: MathSpan[] = mathSpans(text)
  const inMath = (from: number, to: number) => math.some((m) => m.from < to && m.to > from)
  const out: Range<Decoration>[] = []

  for (const m of math) {
    if (live(m.from, m.to)) {
      out.push(Decoration.mark({ class: 'cm-lp-tex' }).range(m.from, m.to))
      continue
    }
    const tex = text.slice(m.texFrom, m.texTo).trim()
    const a = lineOf(m.from)
    const b = lineOf(m.to)
    const block = m.display && m.from === a.from && m.to === b.to
    out.push(Decoration.replace({ widget: new MathWidget(tex, m.display, m.texFrom - m.from), block }).range(m.from, m.to))
  }

  const tree = ensureSyntaxTree(state, doc.length, 200) ?? syntaxTree(state)
  tree.iterate({
    enter: (node) => {
      const { name, from, to } = node
      if (inMath(from, to) && !/^(Document|Paragraph|BulletList|OrderedList|ListItem|Blockquote)$/.test(name)) return false
      const h = /^ATXHeading(\d)$/.exec(name)
      if (h) {
        for (let l = lineOf(from).number; l <= lineOf(to).number; l++) out.push(Decoration.line({ class: `cm-lp-h cm-lp-h${h[1]}` }).range(doc.line(l).from))
        const lineFrom = lineOf(from)
        if (!live(lineFrom.from, lineFrom.to)) {
          const mark = node.node.getChild('HeaderMark')
          if (mark && mark.from === from) out.push(hide.range(mark.from, Math.min(mark.to + 1, to)))
        }
        return
      }
      if (name === 'Blockquote') {
        for (let l = lineOf(from).number; l <= lineOf(to).number; l++) out.push(Decoration.line({ class: 'cm-lp-quote' }).range(doc.line(l).from))
        return
      }
      if (name === 'QuoteMark') {
        const line = lineOf(from)
        if (!live(line.from, line.to)) out.push(hide.range(from, Math.min(to + (text[to] === ' ' ? 1 : 0), line.to)))
        return
      }
      if (name === 'FencedCode') {
        for (let l = lineOf(from).number; l <= lineOf(to).number; l++) out.push(Decoration.line({ class: 'cm-lp-fence' }).range(doc.line(l).from))
        return false
      }
      if (name === 'ListMark') {
        const parent = node.node.parent?.parent
        if (parent?.name === 'BulletList' && !live(from, to)) out.push(bullet.range(from, to))
        return
      }
      if (name === 'HorizontalRule') {
        if (!live(from, to)) out.push(Decoration.line({ class: 'cm-lp-hr' }).range(lineOf(from).from))
        return
      }
      const cls = MARKS[name]
      if (cls) {
        if (to > from) out.push(Decoration.mark({ class: cls }).range(from, to))
        if (live(from, to)) return false
        node.node.cursor().iterate((c) => {
          if (HIDDEN_MARKS.has(c.name) && c.to > c.from && !inMath(c.from, c.to)) {
            if (c.name === 'URL' && name !== 'Link') return
            out.push(hide.range(c.from, c.to))
          }
        })
        return
      }
      return
    }
  })
  return Decoration.set(out, true)
}

const preview = StateField.define<DecorationSet>({
  create: (s) => build(s),
  update: (deco, tr) => (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(setFocused)) || syntaxTree(tr.state) !== syntaxTree(tr.startState) ? build(tr.state) : deco),
  provide: (f) => EditorView.decorations.from(f)
})

const wrap = (mark: string) => (view: EditorView) => {
  view.dispatch(
    view.state.changeByRange((r) => ({
      changes: [
        { from: r.from, insert: mark },
        { from: r.to, insert: mark }
      ],
      range: EditorSelection.range(r.from + mark.length, r.to + mark.length)
    }))
  )
  return true
}

const look = EditorView.theme({
  '&': { color: 'var(--text)', backgroundColor: 'transparent', fontSize: 'inherit' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.6', overflow: 'visible' },
  '.cm-content': { caretColor: 'var(--text)', padding: '0', minHeight: '120px' },
  '.cm-line': { padding: '0' },
  '.cm-cursor': { borderLeftColor: 'var(--text)' },
  '.cm-placeholder': { color: 'var(--text-faint)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'rgba(255, 204, 0, 0.32)' },
  '.cm-found': { backgroundColor: 'rgba(255, 204, 0, 0.45)', borderRadius: '2px' }
})

const setQuery = StateEffect.define<string>()
const foundMark = Decoration.mark({ class: 'cm-found' })
const findAll = (doc: string, q: string): DecorationSet => {
  const needle = q.trim().toLowerCase()
  if (!needle) return Decoration.none
  const hay = doc.toLowerCase()
  const out: Range<Decoration>[] = []
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) out.push(foundMark.range(i, i + needle.length))
  return Decoration.set(out)
}
const found = StateField.define<{ q: string; deco: DecorationSet }>({
  create: () => ({ q: '', deco: Decoration.none }),
  update: (v, tr) => {
    const q = tr.effects.reduce((acc, e) => (e.is(setQuery) ? e.value : acc), v.q)
    return q !== v.q || tr.docChanged ? { q, deco: findAll(tr.state.doc.toString(), q) } : v
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco)
})

interface Parked {
  shape: string
  cb: { current: { onChange: (text: string) => void; onBlur?: () => void } }
  view: EditorView
  extensions: Extension[]
}
let parked: Parked | null = null

export interface LiveMarkdownProps {
  value: string
  onChange: (text: string) => void
  onBlur?: () => void
  readOnly?: boolean
  placeholder?: string
  label: string
  viewRef?: { current: EditorView | null }
  highlight?: string
}

export function LiveMarkdown({ value, onChange, onBlur, readOnly = false, placeholder = '', label, viewRef, highlight = '' }: LiveMarkdownProps) {
  const host = useRef<HTMLDivElement | null>(null)
  const view = useRef<EditorView | null>(null)
  const cb = useRef({ onChange, onBlur })
  cb.current = { onChange, onBlur }

  useEffect(() => {
    if (!host.current) return
    const shape = `${readOnly}\u0000${label}\u0000${placeholder}`
    const reuse = parked?.shape === shape ? parked : null
    parked = null
    if (reuse) {
      reuse.cb.current = cb.current
      reuse.cb = cb
      host.current.appendChild(reuse.view.dom)
      reuse.view.setState(EditorState.create({ doc: value, extensions: reuse.extensions }))
    }
    const owner = reuse ?? { shape, cb, view: null as unknown as EditorView, extensions: [] as Extension[] }
    const extensions: Extension[] = reuse ? reuse.extensions : [
      history(),
      markdown({ base: markdownLanguage }),
      focused,
      preview,
      found,
      EditorView.lineWrapping,
      EditorState.readOnly.of(readOnly),
      EditorView.editable.of(!readOnly),
      EditorView.contentAttributes.of({ 'aria-label': label, 'aria-multiline': 'true' }),
      cmPlaceholder(placeholder),
      look,
      Prec.high(
        keymap.of([
          { key: 'Mod-b', run: wrap('**'), preventDefault: true },
          { key: 'Mod-i', run: wrap('*'), preventDefault: true },
          { key: 'Escape', run: (v) => (v.contentDOM.blur(), true) }
        ])
      ),
      keymap.of([...markdownKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
      EditorView.domEventHandlers({
        focus: (_e, v) => void queueMicrotask(() => v.dispatch({ effects: setFocused.of(true) })),
        blur: (_e, v) => {
          queueMicrotask(() => v.dispatch({ effects: setFocused.of(false) }))
          owner.cb.current.onBlur?.()
        },
        paste: (e, v) => {
          const html = e.clipboardData?.getData('text/html')
          if (!html || !/<(b|strong|em|i|code|pre|a|ul|ol|h[1-6]|blockquote)\b|class="katex/i.test(html)) return false
          const md = htmlMarkdown(html)
          if (!md) return false
          e.preventDefault()
          v.dispatch(v.state.replaceSelection(md), { scrollIntoView: true, userEvent: 'input.paste' })
          return true
        }
      }),
      EditorView.updateListener.of((u) => {
        if (u.docChanged && !u.transactions.some((t) => t.annotation(fromStore))) owner.cb.current.onChange(u.state.doc.toString())
      })
    ]
    const v = reuse ? reuse.view : new EditorView({ parent: host.current, state: EditorState.create({ doc: value, extensions }) })
    owner.view = v
    owner.extensions = extensions
    view.current = v
    if (viewRef) viewRef.current = v
    return () => {
      view.current = null
      if (viewRef) viewRef.current = null
      if (v.hasFocus) v.contentDOM.blur()
      v.dom.remove()
      parked?.view.destroy()
      parked = owner
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly])

  useEffect(() => {
    const v = view.current
    if (!v) return
    const c = minimalChange(v.state.doc.toString(), value)
    if (c) v.dispatch({ changes: c, annotations: [fromStore.of(true)] })
  }, [value])

  useEffect(() => {
    const v = view.current
    if (!v || v.state.field(found).q === highlight) return
    const first = findAll(v.state.doc.toString(), highlight).iter()
    v.dispatch({ effects: [setQuery.of(highlight), ...(first.value ? [EditorView.scrollIntoView(first.from, { y: 'center' })] : [])] })
  }, [highlight, readOnly])

  return <div ref={host} className="ln-live" />
}
