import { createContext, useContext } from 'react'
import { requestFocus, requestOpenChat } from './requests'
import { aimScroll } from './scroll'
import { openingChat } from './chat-open'
import type { JarvisTarget } from '../../../shared/jarvis'
import { backendPoll, usePolled } from './polled'
import type { JarvisView } from '../../../shared/jarvis'

export type { JarvisNote, JarvisTarget, JarvisView } from '../../../shared/jarvis'

export function useJarvis() {
  return usePolled<JarvisView | null>('jarvis.view', backendPoll<JarvisView | null>('jarvis.view'), 5000)
}

export const NOTE_LABEL: Record<string, string> = { preference: 'Prefers', decision: 'Decided', approved: 'Approved', rejected: 'Rejected', phrasing: 'Says' }


const SCREEN: Record<string, string> = { venture: '/venture', research: '/experiments', compute: '/compute' }

export const phoneStackOpensEveryChat = (): boolean => window.matchMedia('(max-width: 700px)').matches

export function openChatAt(chat: string, scope: string | null, index: number | null, total?: number): void {
  if (index !== null) for (const key of [`harness:${chat}`, `float:${chat}`]) aimScroll(key, index)
  const screen = scope && !phoneStackOpensEveryChat() ? SCREEN[scope] : undefined
  if (screen) {
    if (index !== null) requestFocus(chat, index, total)
    if (!window.location.hash.startsWith(`#${screen}`)) window.location.hash = screen
  } else {
    requestOpenChat(chat, index ?? undefined, total)
    if (!window.location.hash.startsWith('#/harness')) window.location.hash = '/harness'
  }
}

export async function openJarvisSend(call: string): Promise<void> {
  const at = await window.neurath.call<{ chat: string; scope: string | null; index: number | null; total: number } | null>('jarvis.locateSend', call)
  if (!at) throw new Error('Can’t find where this was sent')
  openChatAt(at.chat, at.scope, at.index, at.total)
}

export async function openJarvisCall(jarvis: string, call: string): Promise<void> {
  openingChat(jarvis)
  const at = await window.neurath.call<{ chat: string; index: number | null; total: number }>('jarvis.locateCall', jarvis, call)
  openChatAt(jarvis, 'jarvis', at.index, at.total)
}

export const JarvisLinksContext = createContext<JarvisTarget[] | null>(null)
export const useJarvisLinks = () => useContext(JarvisLinksContext)

const NAMES: Record<string, RegExp> = {
  harness: /\bHarness(?: coordinator| orchestrator)?\b/,
  venture: /\bVenture orchestrator\b|\bVenture\b(?! (?:research|data|frontend|watchdog)\b)/,
  research: /\b[Rr]esearch orchestrator\b/,
  compute: /\b[Cc]ompute orchestrator\b/
}

const KEEP = /(^ {0,3}(?:```|~~~)[^\n]*\n[\s\S]*?(?:^ {0,3}(?:```|~~~)[ \t]*$|(?![\s\S]))|`[^`\n]*`|\[[^\]\n]*\]\([^)\n]*\))/m

export function linkOrchestrators(text: string, targets: JarvisTarget[]): string {
  let out = text
  for (const t of targets) {
    const re = NAMES[t.kind]
    if (!re) continue
    let done = false
    out = out
      .split(KEEP)
      .map((part, i) => {
        if (done || i % 2 === 1) return part
        const m = re.exec(part)
        if (!m) return part
        done = true
        return `${part.slice(0, m.index)}[${m[0]}](#orch:${t.id})${part.slice(m.index + m[0].length)}`
      })
      .join('')
  }
  return out
}

export const orchHref = (href: string | undefined): string | null => /^#orch:([\w-]+)$/.exec(href ?? '')?.[1] ?? null

export const scopeOf = (t: JarvisTarget): string | null => (t.kind === 'harness' || t.kind === 'project' ? null : t.kind)
