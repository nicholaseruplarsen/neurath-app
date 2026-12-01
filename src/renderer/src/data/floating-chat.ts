import type { ChatSummary } from '../../../shared/agent'
import type { CoordinatorProject } from '../../../shared/coordinator'
import type { SessionItem, SessionSummary } from '../../../shared/sessions'
import type { Provider } from './sessions'
import { continueForks, continueTakesOver } from './continue'

export interface FloatTarget {
  provider: Provider
  id: string
  newIn?: string
}

export const newChatIn = (cwd: string): FloatTarget => ({ provider: 'claude-code', id: '', newIn: cwd })

export function recentFolders(sessions: SessionSummary[], first?: string | null): string[] {
  const all = [first, ...[...sessions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((s) => (s.cloud ? null : s.cwd))]
  return [...new Set(all.filter((c): c is string => !!c))].slice(0, 6)
}

export interface FloatState {
  open: boolean
  minimized: boolean
  at: { x: number; y: number } | null
  target: FloatTarget | null
  harness?: boolean
  pinned?: boolean
  task?: { id: string; title: string; cwd: string } | null
  size?: { w: number; h: number } | null
}

export const FLOAT_KEY = 'floatingChat'
export const FLOAT_INITIAL: FloatState = { open: false, minimized: false, at: null, target: null }
export const FLOAT_WIDTH = 460
export const FLOAT_HEIGHT = 600
const FLOAT_MIN_W = 320
const FLOAT_MIN_H = 260
const FLOAT_MARGIN = 12

const OPEN_EVENT = 'neurath:floating-chat'

export function openFloatingChat(target?: FloatTarget | 'harness'): void {
  window.dispatchEvent(new CustomEvent<FloatTarget | 'harness' | undefined>(OPEN_EVENT, { detail: target }))
}

export function closeFloatingChat(): void {
  window.dispatchEvent(new CustomEvent<'close'>(OPEN_EVENT, { detail: 'close' }))
}

export function onOpenFloatingChat(run: (target?: FloatTarget | 'harness' | 'close') => void): () => void {
  const on = (e: Event) => run((e as CustomEvent<FloatTarget | 'harness' | 'close' | undefined>).detail)
  window.addEventListener(OPEN_EVENT, on)
  return () => window.removeEventListener(OPEN_EVENT, on)
}

export function targetFromHref(href: string): FloatTarget | null {
  const m = /#\/session\/(claude-code|codex)\/([^/?#]+)/.exec(href)
  return m ? { provider: m[1] as Provider, id: decodeURIComponent(m[2]) } : null
}

export function clampAt(at: { x: number; y: number }, w: number, h: number, vw: number, vh: number): { x: number; y: number } {
  const fit = (v: number, size: number, room: number) => Math.round(Math.min(Math.max(v, FLOAT_MARGIN), Math.max(FLOAT_MARGIN, room - size - FLOAT_MARGIN)))
  return { x: fit(at.x, w, vw), y: fit(at.y, h, vh) }
}

export function harnessTarget(coordinators: CoordinatorProject[] | null, chats: ChatSummary[] | null): FloatTarget | null {
  if (!coordinators?.length) return null
  const active = chats?.find((c) => c.active && coordinators.some((k) => k.id === c.id))
  const home = coordinators.find((c) => c.name === 'Harness') ?? (active && coordinators.find((c) => c.id === active.id)) ?? [...coordinators].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
  const chat = chats?.find((c) => c.id === home.id)
  return { provider: chat?.provider ?? 'claude-code', id: home.id }
}

export function clampSize(size: { w: number; h: number }, vw: number, vh: number): { w: number; h: number } {
  return {
    w: Math.round(Math.max(FLOAT_MIN_W, Math.min(size.w, vw - 2 * FLOAT_MARGIN))),
    h: Math.round(Math.max(FLOAT_MIN_H, Math.min(size.h, vh - 2 * FLOAT_MARGIN)))
  }
}

export function defaultAt(vw: number, vh: number): { x: number; y: number } {
  return clampAt({ x: vw - FLOAT_WIDTH - 24, y: vh - FLOAT_HEIGHT - 24 }, FLOAT_WIDTH, FLOAT_HEIGHT, vw, vh)
}

export function managedChat<C extends Pick<ChatSummary, 'provider' | 'id' | 'transcriptId'> = ChatSummary>(target: FloatTarget, chats: C[] | null | undefined): C | undefined {
  if (!target.id) return undefined
  return chats?.find((c) => (c.provider ?? 'claude-code') === target.provider && (c.id === target.id || c.transcriptId === target.id))
}

export function transcriptIdFor(target: FloatTarget, chats: ChatSummary[] | null): string {
  return managedChat(target, chats)?.transcriptId ?? target.id
}

export function lastMessages(items: SessionItem[], n = 12): Extract<SessionItem, { kind: 'message' }>[] {
  return items.filter((i): i is Extract<SessionItem, { kind: 'message' }> => i.kind === 'message' && i.text.trim() !== '').slice(-n)
}

export function sendBlocked(session: SessionSummary | undefined, managed: ChatSummary | undefined, target?: FloatTarget | null): string | null {
  if (target?.newIn) return null
  if (managed) return null
  if (!session) return 'Pick a chat first'
  if (!session.cwd) return 'Its log doesn’t say which folder it ran in, so it can’t be continued here'
  return null
}

export function forksOnSend(session: SessionSummary | undefined, managed: ChatSummary | undefined): boolean {
  return !managed && !!session && continueForks(session)
}

export function takesOverOnSend(session: SessionSummary | undefined, managed: ChatSummary | undefined): boolean {
  return !managed && !!session && continueTakesOver(session)
}

export async function sendTo(
  target: FloatTarget,
  session: SessionSummary | undefined,
  chats: ChatSummary[] | null,
  text: string,
  nonce: string,
  files: { id: string; name: string }[] = []
): Promise<string> {
  if (target.newIn) {
    const chat = await window.neurath.call<string>('agent.createChat', target.newIn, target.provider)
    await window.neurath.call('agent.send', text, files, nonce, chat)
    return chat
  }
  const managed = managedChat(target, chats)
  if (takesOverOnSend(session, managed)) return (await window.neurath.call<{ chat: string }>('agent.takeOver', target.id, session?.cwd ?? '', text, nonce, false)).chat
  const chat = managed?.id ?? (await window.neurath.call<string>('agent.claim', target.id, session?.cwd ?? '', forksOnSend(session, managed), target.provider))
  await window.neurath.call('agent.send', text, files, nonce, chat)
  return chat
}

export function plainError(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

export function collapseMs(): number {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 0
  const dur = getComputedStyle(document.documentElement).getPropertyValue('--dur').trim()
  const ms = dur.endsWith('ms') ? parseFloat(dur) : parseFloat(dur) * 1000
  return Number.isFinite(ms) ? ms * 1.5 : 240
}
