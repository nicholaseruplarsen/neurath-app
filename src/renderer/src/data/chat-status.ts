import { useEffect, useRef, useState } from 'react'
import { backendPoll, usePolled, usePolledPick, type BackendPoll } from './polled'
import { PLAN_TOOL, WRAP_UP_TOOL, layTranscript, type StepStatus } from './plan'
import { toolIcon } from './tool-icons'
import { shellSummary } from './shell-summary'
import type { IconName } from '@/components/icons'
import type { Provider, SessionTranscript, WorkTime, ShownItem, ToolItem } from '../../../shared/sessions'

export const BUSY_MS = 45_000

interface StatusCall {
  key: string
  icon: IconName
  label: string
  ms: number | null
  pending: boolean
  failed: boolean
}

export interface ChatStatus {
  running: boolean
  done: boolean
  activity: string
  activityIcon: IconName
  since: string | null
  steps: { content: string; status: StepStatus }[] | null
  recent: StatusCall[]
  recap: string | null
  worked?: WorkTime
}

function unmark(s: string): string {
  return s
    .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)/, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|\*|_|`)(\S(?:.*?\S)?)\1/g, '$2')
    .replace(/\s+/g, ' ')
    .trim()
}

function firstSentence(s: string): string {
  const m = /^(.+?[.!?])\s/.exec(s)
  return (m ? m[1] : s).trim()
}

export function outcome(text: string): string {
  const line = text.split('\n').map(unmark).find((l) => l) ?? ''
  const rest = firstSentence(line.replace(/^done[:.]\s*/i, ''))
  return rest ? rest[0].toUpperCase() + rest.slice(1) : line
}

export function chatName(title: string): string {
  if (!title.endsWith('…')) return title
  const sentence = firstSentence(title)
  return sentence !== title ? sentence : title.slice(0, -1).replace(/\s+\S*$/, '').replace(/[\s,;:–-]+$/, '') + '…'
}

const base = (p: string) => p.split('/').pop() ?? p
const firstLine = (s: string) => s.split('\n')[0].trim()

function callLabel(t: ToolItem): string {
  const v = t.view
  if (v?.description) return firstLine(v.description)
  switch (v?.kind) {
    case 'shell':
      return (v.command && shellSummary(v.command)?.label) || (v.command ? `Ran ${firstLine(v.command)}` : 'Ran a command')
    case 'edit':
      return v.files?.length === 1 ? `Edited ${base(v.files[0].path)}` : `Edited ${v.files?.length ?? 0} files`
    case 'read':
      return v.files?.length === 1 ? `Read ${base(v.files[0].path)}` : `Read ${v.files?.length ?? 0} files`
    case 'search':
      return v.subject ? `Searched ${v.subject}` : 'Searched'
    case 'web':
      return v.subject ? `Looked up ${v.subject}` : 'Looked something up'
    case 'agent':
      return 'Delegated to an agent'
  }
  const name = t.name.replace(/^mcp__[^_]+(?:__)?/, '').replace(/_/g, ' ')
  return v?.subject ? `${name}: ${v.subject}` : name
}

export function chatStatus(t: SessionTranscript, now: number): ChatStatus {
  const items = t.items
  const { laid, nextStep } = layTranscript(items, (x: ShownItem) => x, (x) => String(x.index))
  const plan = [...laid].reverse().find((l) => l.kind === 'plan')
  const steps = plan?.kind === 'plan' ? plan.plan.steps.map((s) => ({ content: s.content, status: s.status })) : null
  const tools = items.filter((i): i is ToolItem & ShownItem => i.kind === 'tool' && i.name !== PLAN_TOOL && i.name !== WRAP_UP_TOOL)
  const recent = tools.slice(-4).map((c) => ({
    key: String(c.index),
    icon: (c.view?.kind === 'shell' && c.view.command && shellSummary(c.view.command)?.icon) || toolIcon(c.name),
    label: callLabel(c),
    ms: c.time && c.ended ? Date.parse(c.ended) - Date.parse(c.time) : null,
    pending: c.status === 'pending',
    failed: c.status === 'error'
  }))
  const lastUser = [...items].reverse().find((i) => i.kind === 'message' && i.role === 'user')
  const last = items[items.length - 1]
  const wrapped = last?.kind === 'tool' && last.name === WRAP_UP_TOOL
  const running = !wrapped && (recent.some((c) => c.pending) || now - Date.parse(t.summary.updatedAt) < BUSY_MS)
  const current = steps?.find((s) => s.status === 'in_progress')
  const lastCall = recent[recent.length - 1]
  const lastText = [...items].reverse().find((i) => i.kind === 'message' && i.role === 'assistant')
  const activity = current?.content ?? (running && lastCall ? lastCall.label : lastText?.kind === 'message' ? outcome(lastText.text) : 'No activity yet')
  return {
    running,
    done: wrapped,
    activity,
    activityIcon: current || !lastCall ? 'list' : lastCall.icon,
    since: lastUser?.time ?? null,
    steps,
    recent,
    recap: !running && nextStep?.recap ? nextStep.recap : null,
    worked: t.worked
  }
}

let cardRead = true
void window.neurath.call('sessions.card', 'claude-code', '', 1).catch((e: unknown) => {
  if (/unknown backend method/.test(e instanceof Error ? e.message : String(e))) cardRead = false
})

function cardPoll(provider: Provider, id: string): BackendPoll<SessionTranscript | null> {
  const load = (() => window.neurath.call<SessionTranscript | null>(cardRead ? 'sessions.card' : 'sessions.read', provider, id, 120)) as BackendPoll<SessionTranscript | null>
  load.poll = { get method() { return cardRead ? 'sessions.card' : 'sessions.read' }, args: [provider, id, 120] }
  return load
}

export const CARD_BUSY_POLL_MS = 3000
export const CARD_QUIET_POLL_MS = 10_000

export function useChatStatus(provider: Provider, id: string): { status: ChatStatus | null; error: string | null } {
  const { value, error, repick } = usePolledPick(
    `chat-status:${provider}:${id}`,
    cardPoll(provider, id),
    (t) => (!t || Date.now() - Date.parse(t.summary.updatedAt) < BUSY_MS ? CARD_BUSY_POLL_MS : CARD_QUIET_POLL_MS),
    (t) => ({ status: t ? chatStatus(t, Date.now()) : null, busyUntil: t ? Date.parse(t.summary.updatedAt) + BUSY_MS : 0 })
  )
  useEffect(() => {
    const left = value.busyUntil - Date.now()
    if (!(left > 0)) return
    const t = setTimeout(repick, left + 50)
    return () => clearTimeout(t)
  }, [value.busyUntil, repick])
  return { status: value.status, error }
}

export function useSessionPanel(provider: Provider, id: string): { transcript: SessionTranscript | null; error: string | null } {
  const { value, error } = usePolled(`chat-panel:${provider}:${id}`, backendPoll<SessionTranscript | null>('sessions.read', provider, id, 120), (t) =>
    t && Date.now() - Date.parse(t.summary.updatedAt) < BUSY_MS ? 1000 : 4000
  )
  return { transcript: value, error }
}

export function shortDuration(ms: number): string {
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}

const ticks = new Set<(now: number) => void>()
let ticker: ReturnType<typeof setInterval> | null = null

const tickAll = (): void => {
  const t = Date.now()
  for (const g of ticks) g(t)
}

function retick(): void {
  const want = ticks.size > 0 && !document.hidden
  if (want && !ticker) {
    ticker = setInterval(tickAll, 1000)
    tickAll()
  } else if (!want && ticker) {
    clearInterval(ticker)
    ticker = null
  }
}
document.addEventListener('visibilitychange', retick)

export function onTick(f: (now: number) => void): () => void {
  ticks.add(f)
  if (!ticker && !document.hidden) ticker = setInterval(tickAll, 1000)
  return () => {
    ticks.delete(f)
    retick()
  }
}

export function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    setNow(Date.now())
    return onTick(setNow)
  }, [on])
  return now
}

export function useTickWhen<T>(on: boolean, read: (now: number) => T): T {
  const readRef = useRef(read)
  readRef.current = read
  const [value, setValue] = useState(() => read(Date.now()))
  useEffect(() => {
    if (!on) return
    const look = (now: number) => setValue((was) => {
      const next = readRef.current(now)
      return JSON.stringify(next) === JSON.stringify(was) ? was : next
    })
    look(Date.now())
    return onTick(look)
  }, [on])
  return on ? value : read(Date.now())
}

export function workedMs(w: WorkTime | undefined, running: boolean, now: number): number | null {
  if (!w?.lastStart) return w?.beforeMs || null
  const end = running ? now : Date.parse(w.lastEnd ?? w.lastStart)
  return w.beforeMs + Math.max(0, end - Date.parse(w.lastStart))
}

export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}
