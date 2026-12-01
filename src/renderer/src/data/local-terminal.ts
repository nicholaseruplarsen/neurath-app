import { useEffect, useRef, useState, type RefObject } from 'react'
import type { IMarker, Terminal } from '@/vendor/xterm/xterm.mjs'
import '@/vendor/jetbrains-mono/jetbrains-mono.css'
import { loadXterm } from '@/data/xterm-lazy'
import { loadPersistent, updatePersistent } from '@/data/persist'

export type ShellState = 'starting' | 'open' | 'ended' | 'error'

interface Look {
  source: string | null
  fontFamily?: string
  fontSize?: number
  cellHeight?: number
  background?: string
  foreground?: string
  cursor?: string
  cursorStyle?: 'block' | 'bar' | 'underline'
  cursorBlink?: boolean
  selectionBackground?: string
  selectionForeground?: string
  palette: Record<number, string>
  paddingX?: number
  paddingY?: number
}

const ANSI = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'] as const
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

function options(look: Look) {
  const theme: Record<string, string> = {
    background: look.background ?? '#282c34',
    foreground: look.foreground ?? '#ffffff',
    cursor: look.cursor ?? look.foreground ?? '#ffffff',
    cursorAccent: look.background ?? '#282c34',
    selectionBackground: look.selectionBackground ?? '#3e4451',
    ...(look.selectionForeground ? { selectionForeground: look.selectionForeground } : {})
  }
  for (const [i, c] of Object.entries(look.palette)) {
    const n = Number(i)
    theme[n < 8 ? ANSI[n] : `bright${cap(ANSI[n - 8])}`] = c
  }
  const family = [look.fontFamily, '"JetBrains Mono"', 'Menlo', 'monospace'].filter(Boolean).join(', ')
  return {
    fontFamily: family,
    fontSize: look.fontSize ?? 13,
    lineHeight: 1 + (look.cellHeight ?? 0),
    cursorStyle: look.cursorStyle ?? 'block',
    cursorBlink: look.cursorBlink ?? true,
    fontWeight: 'normal' as const,
    fontWeightBold: 'bold' as const,
    theme,
    padding: { x: look.paddingX ?? 2, y: look.paddingY ?? 2 }
  }
}

interface Command {
  line: string
  start: IMarker
  end: IMarker | null
  exit: number | null
}

interface Live {
  term: Terminal
  commands: Command[]
}
const lives = new Map<string, Live>()
let focusedKey: string | null = null
const current = (): Live | null => (focusedKey && lives.get(focusedKey)) || [...lives.values()].pop() || null
export const focusedTerminal = () => (focusedKey && lives.has(focusedKey) ? focusedKey : null)
const changed = new Set<() => void>()
const announce = () => changed.forEach((f) => f())

function text(term: Terminal, y0: number, y1: number): string {
  const buf = term.buffer.active
  const lines: string[] = []
  for (let y = Math.max(0, y0); y < Math.min(y1, buf.length); y++) {
    const line = buf.getLine(y)
    if (!line) continue
    const s = line.translateToString(true)
    if (line.isWrapped && lines.length) lines[lines.length - 1] += s
    else lines.push(s)
  }
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  return lines.join('\n')
}

const MAX_LINES = 400
const clip = (s: string) => {
  const lines = s.split('\n')
  return lines.length > MAX_LINES ? `… (${lines.length - MAX_LINES} earlier lines left out)\n${lines.slice(-MAX_LINES).join('\n')}` : s
}
const fence = (body: string, lang = '') => {
  const ticks = body.includes('```') ? '````' : '```'
  return `${ticks}${lang}\n${body}\n${ticks}`
}

export const terminalSelection = (): string => current()?.term.getSelection() ?? ''

export function lastCommandBlock(): string | null {
  const live = current()
  if (!live) return null
  const c = [...live.commands].reverse().find((c) => c.end && c.start.line >= 0 && c.end.line >= 0)
  if (!c) return null
  const out = text(live.term, c.start.line, c.end!.line)
  return fence(`$ ${c.line}\n${clip(out)}${c.exit ? `\n(exit ${c.exit})` : ''}`, 'console')
}

export const lastCommandLine = (): string | null => [...(current()?.commands ?? [])].reverse().find((c) => c.end && c.start.line >= 0)?.line ?? null

export function screenBlock(): string | null {
  const live = current()
  if (!live) return null
  const buf = live.term.buffer.active
  const body = text(live.term, buf.viewportY, buf.viewportY + live.term.rows)
  return body.trim() ? fence(body, 'console') : null
}

export const selectionBlock = (): string | null => {
  const s = terminalSelection()
  return s.trim() ? fence(s.replace(/\s+$/, '')) : null
}

export function onTerminalChange(f: () => void): () => void {
  changed.add(f)
  return () => changed.delete(f)
}

export const SEND_EVENT = 'neurath:terminal-send'

const shellKey = (key: string) => `terminal.shell.${key}`
export const forgetShell = (key: string) => updatePersistent<string | null>(shellKey(key), null, null)
const LOOK_CACHE = 'terminal.look'

export function useLocalTerminal(host: RefObject<HTMLDivElement | null>, key: string, focusRef: RefObject<(() => void) | null>) {
  const ID_KEY = shellKey(key)
  const [state, setState] = useState<ShellState>('starting')
  const [error, setError] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [generation, setGeneration] = useState(0)
  const idRef = useRef<string | null>(null)
  useEffect(() => {
    const el = host.current
    if (!el) return
    let stopped = false
    let term: Terminal | null = null
    let ro: ResizeObserver | null = null
    setState('starting')
    setError(null)
    const commands: Command[] = []
    let pending: string | null = null
    ;(async () => {
      const cached = loadPersistent<Look | null>(LOOK_CACHE, null)
      const look = await window.neurath.call<Look>('terminal.look').then(
        (l) => (updatePersistent<Look | null>(LOOK_CACHE, null, l), l),
        () => cached ?? { source: null, palette: {} }
      )
      if (stopped) return
      const { padding, ...opts } = options(look)
      el.style.setProperty('--term-bg', opts.theme.background)
      el.style.setProperty('--term-pad-x', `${padding.x}px`)
      el.style.setProperty('--term-pad-y', `${padding.y}px`)
      const size = opts.fontSize
      await Promise.race([
        Promise.all([`${size}px "JetBrains Mono"`, `bold ${size}px "JetBrains Mono"`, ...(look.fontFamily ? [`${size}px ${look.fontFamily}`] : [])].map((f) => document.fonts.load(f).catch(() => []))),
        new Promise((r) => setTimeout(r, 1500))
      ])
      if (stopped) return
      const { Terminal, FitAddon } = await loadXterm()
      if (stopped) return
      const t = new Terminal({ ...opts, scrollback: 10_000, allowProposedApi: true, macOptionIsMeta: false, macOptionClickForcesSelection: true, drawBoldTextInBrightColors: false })
      term = t
      const fit = new FitAddon()
      t.loadAddon(fit)
      const box = el.querySelector<HTMLDivElement>('.term-host')!
      t.open(box)
      fit.fit()
      lives.set(key, { term: t, commands })
      t.textarea?.addEventListener('focus', () => {
        focusedKey = key
        announce()
      })
      focusRef.current = () => t.focus()
      t.attachCustomKeyEventHandler((e) => {
        if (isTerminalKey(e)) return false
        if (e.metaKey && e.key === 'Enter') {
          if (e.type === 'keydown') window.dispatchEvent(new Event(SEND_EVENT))
          return false
        }
        return true
      })
      t.parser.registerOscHandler(633, (data) => {
        if (data.startsWith('E;')) pending = data.slice(2)
        return true
      })
      t.parser.registerOscHandler(133, (data) => {
        if (data === 'C') {
          commands.push({ line: pending ?? '', start: t.registerMarker(0)!, end: null, exit: null })
          pending = null
          if (commands.length > 50) commands.shift()?.start.dispose()
          setBusy(true)
        } else if (data.startsWith('D')) {
          const c = commands[commands.length - 1]
          if (c && !c.end) {
            c.end = t.registerMarker(0) ?? null
            c.exit = Number(data.split(';')[1]) || 0
            announce()
          }
          setBusy(false)
        }
        return true
      })
      t.onTitleChange((s) => setTitle(s))
      t.onSelectionChange(announce)
      const resize = () => {
        if (!box.offsetWidth || !box.offsetHeight) return
        fit.fit()
      }
      ro = new ResizeObserver(() => requestAnimationFrame(resize))
      ro.observe(box)
      t.onResize(({ cols, rows }) => idRef.current && void window.neurath.call('terminal.resize', idRef.current, cols, rows))
      t.onData((d) => idRef.current && void window.neurath.call('terminal.write', idRef.current, d))

      let id = loadPersistent<string | null>(ID_KEY, null)
      let from = 0
      if (id) {
        const r = await window.neurath.call<{ data: string; next: number; exit?: number | null; missing?: true }>('terminal.read', id, 0).catch(() => null)
        if (stopped) return
        if (!r || r.missing || r.exit !== undefined) id = null
        else {
          t.write(r.data)
          from = r.next
          void window.neurath.call('terminal.resize', id, t.cols, t.rows)
        }
      }
      if (!id) {
        try {
          id = await window.neurath.call<string>('terminal.local', t.cols, t.rows)
        } catch (e) {
          if (stopped) return
          setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
          setState('error')
          return
        }
        if (stopped) return void window.neurath.call('terminal.close', id)
      }
      idRef.current = id
      updatePersistent<string | null>(ID_KEY, null, id)
      setState('open')
      announce()
      while (!stopped) {
        try {
          const r = await window.neurath.call<{ data: string; next: number; exit?: number | null; missing?: true }>('terminal.read', id, from, 15_000)
          if (stopped) return
          if (r.data) t.write(r.data)
          from = r.next
          if (r.exit !== undefined) {
            t.write(`\r\n\x1b[2m[${r.missing ? 'shell gone: the backend restarted' : `shell ended${r.exit ? ` with ${r.exit}` : ''}`}. Press Enter for a new one]\x1b[0m\r\n`)
            idRef.current = null
            updatePersistent<string | null>(ID_KEY, null, null)
            setState('ended')
            setBusy(false)
            const again = t.onData((d) => {
              if (d !== '\r') return
              again.dispose()
              setGeneration((g) => g + 1)
            })
            return
          }
        } catch {
          await new Promise((r) => setTimeout(r, 1000))
        }
      }
    })().catch((e: unknown) => {
      if (stopped) return
      setError(e instanceof Error ? e.message : String(e))
      setState('error')
    })
    return () => {
      stopped = true
      ro?.disconnect()
      if (lives.get(key)?.term === term) lives.delete(key)
      focusRef.current = null
      term?.dispose()
      idRef.current = null
      announce()
    }
  }, [host, key, generation, focusRef])

  const restart = () => {
    const id = idRef.current
    updatePersistent<string | null>(ID_KEY, null, null)
    if (id) void window.neurath.call('terminal.close', id)
    setGeneration((g) => g + 1)
  }
  const kill = () => {
    const id = idRef.current
    updatePersistent<string | null>(ID_KEY, null, null)
    if (id) void window.neurath.call('terminal.close', id)
    idRef.current = null
  }
  const clear = () => lives.get(key)?.term.clear()
  return { state, error, title, busy, restart, kill, clear }
}

export const isTerminalKey = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key.toLowerCase() === 'æ' || e.code === 'Semicolon')

let lastBox: HTMLTextAreaElement | null = null
if (typeof document !== 'undefined')
  document.addEventListener('focusin', (e) => {
    const t = e.target
    if (t instanceof HTMLTextAreaElement && !t.classList.contains('xterm-helper-textarea')) lastBox = t
  })

const visible = (el: HTMLTextAreaElement) => el.isConnected && !el.disabled && !el.readOnly && el.getClientRects().length > 0

export function insertIntoChat(block: string): string | null {
  const box = lastBox && visible(lastBox) ? lastBox : [...document.querySelectorAll<HTMLTextAreaElement>('textarea:not(.xterm-helper-textarea)')].find(visible)
  if (!box) return null
  box.focus()
  const before = box.value.slice(0, box.selectionStart ?? box.value.length)
  const after = box.value.slice(box.selectionEnd ?? box.value.length)
  const text = `${before && !before.endsWith('\n') ? '\n' : ''}${block}\n${after && !after.startsWith('\n') ? '\n' : ''}`
  if (!document.execCommand('insertText', false, text)) {
    box.setRangeText(text, box.selectionStart, box.selectionEnd, 'end')
    box.dispatchEvent(new Event('input', { bubbles: true }))
  }
  return box.getAttribute('aria-label') || box.placeholder || 'the chat box'
}

export const pasteIntoTerminal = (s: string) => current()?.term.paste(s)

export const TOGGLE_EVENT = 'neurath:terminal-toggle'
export const toggleTerminal = () => window.dispatchEvent(new Event(TOGGLE_EVENT))

export const TERMINAL_OPEN = 'terminal.open'
export const TERMINAL_HEIGHT = 'terminal.height'
export const TERMINAL_DEFAULT_HEIGHT = 300
export const TERMINAL_WIDTH = 'terminal.width'
export const TERMINAL_DEFAULT_WIDTH = 560
export const TERMINAL_SPAN = 'terminal.span'
export type TermSpan = 'full' | 'main' | 'side'

export type TermDock = 'bottom' | 'main' | 'side' | 'left' | 'right'
export const TERM_DOCKS: { at: TermDock; label: string; menu: string }[] = [
  { at: 'bottom', label: 'Bottom, full width', menu: 'Move Panel Bottom' },
  { at: 'main', label: 'Under main pane', menu: 'Move Panel Under Main Pane Only' },
  { at: 'side', label: 'Under side pane', menu: 'Move Panel Under Side Pane Only' },
  { at: 'left', label: 'Move panel left', menu: 'Move Panel Left' },
  { at: 'right', label: 'Move panel right', menu: 'Move Panel Right' }
]
export const dockOf = (layout: TermLayout, span: TermSpan): TermDock => (layout.position !== 'bottom' ? layout.position : span === 'full' ? 'bottom' : span)
export function dockTerminal(at: TermDock): void {
  updatePersistent<TermLayout>(TERMINAL_LAYOUT, EMPTY_LAYOUT, (l) => ({ ...l, position: at === 'left' || at === 'right' ? at : 'bottom', maximized: false }))
  if (at === 'bottom' || at === 'main' || at === 'side') updatePersistent<TermSpan>(TERMINAL_SPAN, 'full', at === 'bottom' ? 'full' : at)
}

export interface DockRect {
  left: number
  top: number
  width: number
  height: number
}
export function dockZones(main: HTMLElement, pane: HTMLElement | null, layout: TermLayout, span: TermSpan, termH: number, termW: number): { at: TermDock; zone: DockRect; preview: DockRect; hasSide: boolean }[] {
  const mb = main.getBoundingClientRect()
  const W = main.clientWidth
  const H = main.clientHeight
  const s = sidePaneLeft(main)
  const side = s !== null && s > 160 && s < W - 120 ? Math.round(s) : null
  let [x0, y0, x1, y1] = [0, 0, W, H]
  const pb = pane && !pane.hidden ? pane.getBoundingClientRect() : null
  if (pb) {
    const r = { left: pb.left - mb.left, top: pb.top - mb.top, right: pb.right - mb.left }
    if (layout.maximized) y0 = r.top + (pane?.querySelector('.term-head')?.getBoundingClientRect().height ?? 36)
    else if (layout.position === 'bottom') y1 = r.top
    else if (layout.position === 'left') x0 = r.right
    else x1 = r.left
  }
  const pad = 8
  const w = x1 - x0
  const h = y1 - y0
  const band = Math.round(Math.min(h * 0.38, 280))
  const strip = side === null ? band - pad : Math.min(56, Math.round(band * 0.3))
  const sideW = Math.round(Math.min(w * 0.28, 360))
  const box = (l: number, t: number, r: number, b: number): DockRect => ({ left: l, top: t, width: Math.max(0, r - l), height: Math.max(0, b - t) })
  const bandTop = y1 - band
  const zones: Record<TermDock, DockRect | null> = {
    left: box(x0 + pad, y0 + pad, x0 + pad + sideW, bandTop - pad),
    right: box(x1 - pad - sideW, y0 + pad, x1 - pad, bandTop - pad),
    bottom: box(x0 + pad, y1 - pad - strip, x1 - pad, y1 - pad),
    main: side === null ? null : box(x0 + pad, bandTop, Math.min(side, x1) - 4, y1 - pad - strip - 6),
    side: side === null ? null : box(Math.max(side, x0) + 4, bandTop, x1 - pad, y1 - pad - strip - 6)
  }
  const th = Math.min(termH, H - 80)
  const tw = Math.min(termW, W - 160)
  const previews: Record<TermDock, DockRect> = {
    bottom: box(0, H - th, W, H),
    main: box(0, H - th, side ?? W, H),
    side: box(side ?? 0, H - th, W, H),
    left: box(0, 0, tw, H),
    right: box(W - tw, 0, W, H)
  }
  const now = dockOf(layout, span)
  const shownNow = side === null && (now === 'main' || now === 'side') ? 'bottom' : now
  return (['left', 'right', 'main', 'side', 'bottom'] as TermDock[])
    .filter((at) => at !== shownNow || layout.maximized)
    .flatMap((at) => {
      const zone = zones[at]
      return zone && zone.width > 40 && zone.height > 24 ? [{ at, zone, preview: previews[at], hasSide: side !== null }] : []
    })
}

const SIDE_PANES = '.hxl-body.has-grid > :not(:first-child), .compute-orch'
const shown = (e: HTMLElement) => e.getClientRects().length > 0 && e.offsetWidth > 0 && !e.closest('[hidden]')
const sidePanes = (main: HTMLElement) => {
  const box = main.getBoundingClientRect()
  return [...main.querySelectorAll<HTMLElement>(SIDE_PANES)].filter((e) => shown(e) && e.getBoundingClientRect().left > box.left + 120)
}
export function sidePaneLeft(main: HTMLElement): number | null {
  const sides = sidePanes(main)
  return sides.length ? Math.min(...sides.map((e) => e.getBoundingClientRect().left)) - main.getBoundingClientRect().left : null
}

export function useTermSpan(mainRef: RefObject<HTMLElement | null>, span: TermSpan | null): void {
  useEffect(() => {
    const main = mainRef.current
    if (!main) return
    const clear = () => {
      main.querySelectorAll('[data-term-room]').forEach((e) => e.removeAttribute('data-term-room'))
      main.removeAttribute('data-term-side')
      main.style.removeProperty('--term-side-w')
      main.style.removeProperty('--term-main-w')
    }
    if (span !== 'main' && span !== 'side') return clear()
    let frame = 0
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    const sizes = new ResizeObserver(schedule)
    const measure = () => {
      frame = 0
      const box = main.getBoundingClientRect()
      const sides = sidePanes(main)
      const rooms = new Set<HTMLElement>(span === 'side' ? sides : [])
      if (span === 'main')
        for (const side of sides) {
          const left = side.getBoundingClientRect().left
          for (const sib of side.parentElement?.children ?? [])
            if (sib instanceof HTMLElement && !sides.includes(sib) && shown(sib) && sib.getBoundingClientRect().right <= left + 1) rooms.add(sib)
        }
      main.querySelectorAll<HTMLElement>('[data-term-room]').forEach((e) => !rooms.has(e) && e.removeAttribute('data-term-room'))
      sizes.disconnect()
      sizes.observe(main)
      if (!sides.length) {
        main.removeAttribute('data-term-side')
        main.style.removeProperty('--term-side-w')
        main.style.removeProperty('--term-main-w')
        return
      }
      rooms.forEach((e) => e.setAttribute('data-term-room', ''))
      sides.forEach((e) => sizes.observe(e))
      const left = Math.min(...sides.map((e) => e.getBoundingClientRect().left))
      main.setAttribute('data-term-side', '')
      main.style.setProperty('--term-side-w', `${Math.max(0, Math.round(box.right - left))}px`)
      main.style.setProperty('--term-main-w', `${Math.max(0, Math.round(left - box.left))}px`)
    }
    const changes = new MutationObserver(schedule)
    changes.observe(main, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class'] })
    measure()
    return () => {
      cancelAnimationFrame(frame)
      changes.disconnect()
      sizes.disconnect()
      clear()
    }
  }, [mainRef, span])
}

export function endShell(key: string): void {
  const id = loadPersistent<string | null>(shellKey(key), null)
  if (id) void window.neurath.call('terminal.close', id)
  forgetShell(key)
}

export type TermPosition = 'bottom' | 'left' | 'right'
export interface TermTab {
  id: string
  terms: string[]
  sizes?: number[]
}
export interface TermLayout {
  position: TermPosition
  maximized: boolean
  tabs: TermTab[]
  active: string | null
}
export const TERMINAL_LAYOUT = 'terminal.layout'
export const EMPTY_LAYOUT: TermLayout = { position: 'bottom', maximized: false, tabs: [], active: null }

const newKey = () => Math.random().toString(36).slice(2, 10)

export function addTab(l: TermLayout): TermLayout {
  const k = newKey()
  return { ...l, tabs: [...l.tabs, { id: k, terms: [k] }], active: k }
}

export function splitTerm(l: TermLayout, after?: string): [TermLayout, string] {
  const k = newKey()
  const tab = l.tabs.find((t) => (after ? t.terms.includes(after) : t.id === l.active))
  if (!tab) {
    const next = addTab(l)
    return [next, next.tabs[next.tabs.length - 1].terms[0]]
  }
  const at = after ? tab.terms.indexOf(after) + 1 : tab.terms.length
  const terms = [...tab.terms.slice(0, at), k, ...tab.terms.slice(at)]
  return [{ ...l, tabs: l.tabs.map((t) => (t === tab ? { ...t, terms, sizes: undefined } : t)), active: tab.id }, k]
}

export function removeTerm(l: TermLayout, key: string): TermLayout {
  const i = l.tabs.findIndex((t) => t.terms.includes(key))
  if (i < 0) return l
  const tab = l.tabs[i]
  const terms = tab.terms.filter((k) => k !== key)
  const tabs = terms.length ? l.tabs.map((t) => (t === tab ? { ...t, terms, sizes: undefined } : t)) : l.tabs.filter((t) => t !== tab)
  const active = tabs.some((t) => t.id === l.active) ? l.active : (tabs[Math.min(i, tabs.length - 1)]?.id ?? null)
  return { ...l, tabs, active }
}

export function moveTerm(l: TermLayout, key: string, to: string | null): TermLayout {
  const from = l.tabs.find((t) => t.terms.includes(key))
  if (!from || from.id === to || (to === null && from.terms.length === 1)) return l
  const out = removeTerm(l, key)
  if (to === null) return { ...out, tabs: [...out.tabs, { id: key, terms: [key] }], active: key }
  return { ...out, tabs: out.tabs.map((t) => (t.id === to ? { ...t, terms: [...t.terms, key], sizes: undefined } : t)), active: to }
}

export function mergeTab(l: TermLayout, id: string, to: string): TermLayout {
  const tab = l.tabs.find((t) => t.id === id)
  if (!tab || id === to) return l
  return tab.terms.reduce((acc, k) => moveTerm(acc, k, to), l)
}

export function reorderTab(l: TermLayout, id: string, before: string | null): TermLayout {
  const tab = l.tabs.find((t) => t.id === id)
  if (!tab || id === before) return l
  const rest = l.tabs.filter((t) => t !== tab)
  const at = before === null ? rest.length : rest.findIndex((t) => t.id === before)
  return { ...l, tabs: [...rest.slice(0, at < 0 ? rest.length : at), tab, ...rest.slice(at < 0 ? rest.length : at)] }
}
