import type { TextInputPrefs } from '../../../shared/text-input'
import { moduleCopy } from './module-copy'

let prefs: TextInputPrefs | null = null

const OPENERS = /[\s([{<—–“‘„«]/u

function inCode(text: string, at: number): boolean {
  const before = text.slice(0, at)
  let fenced = false
  let from = 0
  for (const m of before.matchAll(/^ {0,3}(?:```|~~~).*$/gm)) {
    fenced = !fenced
    from = m.index + m[0].length
  }
  if (fenced) return true
  const blank = before.lastIndexOf('\n\n')
  const paragraph = before.slice(Math.max(from, blank + 1))
  return (paragraph.match(/`+/g)?.length ?? 0) % 2 === 1
}

function substitution(p: TextInputPrefs, text: string, at: number, typed: string): { from: number; insert: string } | null {
  const prev = text[at - 1]
  if ((typed === '"' || typed === "'") && p.quotes) {
    const open = at === 0 || OPENERS.test(prev)
    const [dOpen, dClose, sOpen, sClose] = p.quoteChars
    return { from: at, insert: typed === '"' ? (open ? dOpen : dClose) : open ? sOpen : sClose }
  }
  if (typed !== ' ') return null
  if (typed === ' ' && p.dashes && prev === '-' && text[at - 2] === '-' && at > 2 && /[\s\p{L}\p{N}]/u.test(text[at - 3])) {
    return { from: at - 2, insert: '— ' }
  }
  if (typed === ' ' && p.period && prev === ' ' && at > 1 && /[\p{L}\p{N}]/u.test(text[at - 2])) {
    return { from: at - 1, insert: '. ' }
  }
  return null
}

function onBeforeInput(e: InputEvent): void {
  const typed = e.data
  if (!prefs || e.inputType !== 'insertText' || e.isComposing || !typed || typed.length !== 1) return
  if (typed !== ' ' && typed !== '"' && typed !== "'") return
  const el = e.target
  if (!(el instanceof HTMLTextAreaElement) || !el.spellcheck || el.readOnly) return
  const at = el.selectionStart
  if (at !== el.selectionEnd) return
  const text = el.value
  const sub = substitution(prefs, text, at, typed)
  if (!sub || inCode(text, sub.from)) return
  e.preventDefault()
  el.setSelectionRange(sub.from, at)
  document.execCommand('insertText', false, sub.insert)
}

function load(): void {
  window.neurath
    .call<TextInputPrefs>('textInput.prefs')
    .then((p) => (prefs = p))
    .catch(() => {})
}

export function installTextInput(): void {
  if (window.neurath.platform !== 'darwin' || !navigator.userAgent.includes('Electron')) return
  load()
  window.addEventListener('focus', load)
  document.addEventListener('beforeinput', onBeforeInput, true)
}

moduleCopy('text-input').onReplace(() => {
  window.removeEventListener('focus', load)
  document.removeEventListener('beforeinput', onBeforeInput, true)
})
