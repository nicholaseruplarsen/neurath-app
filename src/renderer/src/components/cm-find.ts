import { EditorSelection, type EditorState, type Extension } from '@codemirror/state'
import { EditorView, type Panel, type ViewUpdate } from '@codemirror/view'
import { SearchQuery, closeSearchPanel, findNext, findPrevious, getSearchQuery, search, setSearchQuery } from '@codemirror/search'

const MAX_COUNT = 9999

export function matchCount(state: EditorState, q: SearchQuery): { n: number; at: number } {
  if (!q.valid) return { n: 0, at: 0 }
  const sel = state.selection.main
  const cur = q.getCursor(state)
  let n = 0
  let at = 0
  for (let r = cur.next(); !r.done && n < MAX_COUNT; r = cur.next()) {
    n++
    if (r.value.from === sel.from && r.value.to === sel.to) at = n
  }
  return { n, at }
}

function firstFrom(state: EditorState, q: SearchQuery, from: number): { from: number; to: number } | null {
  if (!q.valid) return null
  const after = q.getCursor(state, from).next()
  if (!after.done) return after.value
  const wrap = q.getCursor(state, 0, from).next()
  return wrap.done ? null : wrap.value
}

const scrollTop = (r: { from: number; to: number }) => EditorView.scrollIntoView(EditorSelection.range(r.from, r.to), { y: 'start', yMargin: 80 })

function toggle(label: string, title: string): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'cm-find-opt'
  b.textContent = label
  b.title = title
  b.setAttribute('aria-pressed', 'false')
  b.dataset.action = 'local'
  return b
}

function iconBtn(text: string, title: string): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'cm-find-btn'
  b.textContent = text
  b.title = title
  b.setAttribute('aria-label', title)
  b.dataset.action = 'local'
  return b
}

function findPanel(view: EditorView): Panel {
  const start = view.state.selection.main.from
  const dom = document.createElement('div')
  dom.className = 'cm-find'
  const input = document.createElement('input')
  input.className = 'cm-find-input'
  input.placeholder = 'Find'
  input.setAttribute('aria-label', 'Find')
  input.setAttribute('main-field', 'true')
  input.dataset.action = 'local'
  const q0 = getSearchQuery(view.state)
  input.value = q0.search
  const caseB = toggle('Aa', 'Match case (⌥⌘C)')
  const wordB = toggle('ab', 'Match whole word (⌥⌘W)')
  wordB.classList.add('is-word')
  const reB = toggle('.*', 'Use regular expression (⌥⌘R)')
  const opts = { caseSensitive: q0.caseSensitive, wholeWord: q0.wholeWord, regexp: q0.regexp }
  const count = document.createElement('span')
  count.className = 'cm-find-count'
  const prev = iconBtn('↑', 'Previous match (⇧Enter)')
  const next = iconBtn('↓', 'Next match (Enter)')
  const close = iconBtn('✕', 'Close (Escape)')
  const box = document.createElement('div')
  box.className = 'cm-find-box'
  box.append(input, caseB, wordB, reB)
  dom.append(box, count, prev, next, close)

  const paint = (state: EditorState) => {
    caseB.setAttribute('aria-pressed', String(opts.caseSensitive))
    wordB.setAttribute('aria-pressed', String(opts.wholeWord))
    reB.setAttribute('aria-pressed', String(opts.regexp))
    const q = getSearchQuery(state)
    if (!q.search) {
      count.textContent = ''
      dom.classList.remove('is-none')
      return
    }
    const { n, at } = matchCount(state, q)
    count.textContent = n === 0 ? 'No results' : `${at || '?'} of ${n >= MAX_COUNT ? `${MAX_COUNT}+` : n}`
    dom.classList.toggle('is-none', n === 0)
    prev.disabled = next.disabled = n === 0
  }

  const run = () => {
    const q = new SearchQuery({ search: input.value, ...opts })
    const hit = firstFrom(view.state, q, start)
    view.dispatch({
      effects: hit ? [setSearchQuery.of(q), scrollTop(hit)] : [setSearchQuery.of(q)],
      selection: hit ? EditorSelection.single(hit.from, hit.to) : undefined
    })
  }

  input.addEventListener('input', run)
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      ;(e.shiftKey ? findPrevious : findNext)(view)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      closeSearchPanel(view)
      view.focus()
    } else if (e.altKey && (e.metaKey || e.ctrlKey) && ['KeyC', 'KeyW', 'KeyR'].includes(e.code)) {
      e.preventDefault()
      const k = e.code === 'KeyC' ? 'caseSensitive' : e.code === 'KeyW' ? 'wholeWord' : 'regexp'
      opts[k] = !opts[k]
      run()
    }
  })
  for (const [b, k] of [
    [caseB, 'caseSensitive'],
    [wordB, 'wholeWord'],
    [reB, 'regexp']
  ] as const) {
    b.addEventListener('mousedown', (e) => e.preventDefault())
    b.addEventListener('click', () => {
      opts[k] = !opts[k]
      run()
      input.focus()
    })
  }
  for (const b of [prev, next, close]) b.addEventListener('mousedown', (e) => e.preventDefault())
  prev.addEventListener('click', () => findPrevious(view))
  next.addEventListener('click', () => findNext(view))
  close.addEventListener('click', () => {
    closeSearchPanel(view)
    view.focus()
  })

  return {
    dom,
    top: true,
    mount: () => {
      paint(view.state)
      input.select()
    },
    update: (u: ViewUpdate) => {
      if (u.docChanged || u.selectionSet || u.transactions.some((t) => t.effects.some((e) => e.is(setSearchQuery)))) paint(u.state)
    }
  }
}

export const cursorFind: Extension = search({
  top: true,
  createPanel: findPanel,
  scrollToMatch: (range) => EditorView.scrollIntoView(range, { y: 'start', yMargin: 80 })
})
