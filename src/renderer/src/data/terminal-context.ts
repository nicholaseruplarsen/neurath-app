import { useEffect } from 'react'
import { loadPersistent, updatePersistent } from '@/data/persist'
import { inBrowser } from '@/data/browser-bridge'
import { everyVisible } from '@/data/visible'
import { EMPTY_LAYOUT, TERMINAL_LAYOUT, TERMINAL_OPEN, focusedTerminal, type TermLayout } from '@/data/local-terminal'

export const TERMINAL_AUTO = 'terminal.autoContext'
export const TERMINAL_LINES = 'terminal.contextLines'
export const TERMINAL_PRIVATE = 'terminal.private'
export const DEFAULT_CONTEXT_LINES = 30
export const CONTEXT_LINES = [15, 30, 60, 120]

export const setTerminalShared = (key: string, shared: boolean) =>
  updatePersistent<Record<string, boolean>>(TERMINAL_PRIVATE, {}, (m) => {
    const next = { ...m }
    if (shared) delete next[key]
    else next[key] = true
    return next
  })

function meta() {
  const layout = loadPersistent<TermLayout>(TERMINAL_LAYOUT, EMPTY_LAYOUT)
  const tab = layout.tabs.find((t) => t.id === layout.active) ?? layout.tabs[0]
  const f = focusedTerminal()
  const active = f && tab?.terms.includes(f) ? f : (tab?.terms[0] ?? null)
  const hidden = loadPersistent<Record<string, boolean>>(TERMINAL_PRIVATE, {})
  return {
    open: loadPersistent(TERMINAL_OPEN, false) && document.visibilityState === 'visible',
    auto: loadPersistent(TERMINAL_AUTO, true),
    lines: loadPersistent(TERMINAL_LINES, DEFAULT_CONTEXT_LINES),
    active,
    terms: layout.tabs.flatMap((t) => t.terms).map((key) => ({ key, id: loadPersistent<string | null>(`terminal.shell.${key}`, null), shared: !hidden[key] }))
  }
}

export function useTerminalContextSync(): void {
  useEffect(() => {
    if (inBrowser) return
    let last = ''
    let sentAt = 0
    const tick = () => {
      const m = meta()
      const json = JSON.stringify(m)
      if (json === last && Date.now() - sentAt < 20_000) return
      last = json
      sentAt = Date.now()
      void window.neurath.call('terminal.meta', m).catch(() => (last = ''))
    }
    tick()
    return everyVisible(tick, 2000)
  }, [])
}

export interface TerminalContextBlock {
  tab: string
  lines: number
  body: string
}

const BLOCK = /\n*<terminal-context tab="([^"]*)" lines="(\d+)">\n([\s\S]*?)\n<\/terminal-context>(?=\n|$)/g
const unattr = (s: string) => s.replace(/&quot;/g, '"').replace(/&amp;/g, '&')

export function splitTerminalContext(text: string): { text: string; blocks: TerminalContextBlock[] } {
  if (!text.includes('<terminal-context ')) return { text, blocks: [] }
  const blocks: TerminalContextBlock[] = []
  const rest = text.replace(BLOCK, (_m, tab: string, lines: string, body: string) => {
    blocks.push({ tab: unattr(tab), lines: Number(lines), body: body.replace(/^From Owner's terminal in Neurath[^\n]*\n?/, '') })
    return ''
  })
  return { text: rest.trimEnd(), blocks }
}
