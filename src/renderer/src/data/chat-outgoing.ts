import { useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import { sendMilestone, watchSend } from './send-watch'
import { movedTrace } from './send-trace'
import { useLandedRows } from './landed'
import { useOutbox, type OutboxItem } from './outbox'
import type { Submission } from './staging'
import type { Attachment } from '../../../shared/attachments'
import type { AgentStatus, AgentView } from '../../../shared/agent'
import type { ShownItem } from '../../../shared/sessions'
import { bundleParts } from '../../../shared/envelope'

export type Outgoing = { chat: string; nonce: string; text: string; attachments: Attachment[]; at: number }

const OUTGOING_KEPT_MS = 10 * 60_000
const keptOutgoing = new Map<string, Outgoing>()
function useKeptOutgoing(chat: string | null): [Outgoing | null, (next: Outgoing | null | ((o: Outgoing | null) => Outgoing | null)) => void] {
  const [outgoing, setState] = useState<Outgoing | null>(() => {
    const o = chat ? keptOutgoing.get(chat) : undefined
    return o && Date.now() - o.at < OUTGOING_KEPT_MS ? o : null
  })
  const set = (next: Outgoing | null | ((o: Outgoing | null) => Outgoing | null)) =>
    setState((o) => {
      const v = typeof next === 'function' ? next(o) : next
      if (o) keptOutgoing.delete(o.chat)
      if (v) keptOutgoing.set(v.chat, v)
      return v
    })
  return [outgoing, set]
}

const isStandIn = (s: AgentStatus) => s.queued.length === 1 && /^(sending|held)-/.test(s.queued[0].id)

export const withStandIn = (prev: AgentStatus | undefined, s: AgentStatus): AgentStatus =>
  prev && prev.sessionId === s.sessionId && isStandIn(s) ? { ...prev, queued: [...prev.queued.filter((q) => q.text.trim() !== s.queued[0].text.trim()), s.queued[0]] } : s

const plainError =(e: Error) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

let sendsOnTheirWay = 0
let sendsSettled: (() => void)[] = []
function trackSend(answered: Promise<unknown>): void {
  sendsOnTheirWay++
  const settle = (): void => {
    if (--sendsOnTheirWay > 0) return
    const run = sendsSettled
    sendsSettled = []
    for (const f of run) f()
  }
  void answered.then(settle, settle)
}
export function whenSendsSettled(then: () => void, maxMs: number): void {
  if (!sendsOnTheirWay) return then()
  let done = false
  const once = (): void => {
    if (done) return
    done = true
    then()
  }
  sendsSettled.push(once)
  setTimeout(once, maxMs)
}

export function useOutgoing({ chat, view, rows, scroller, pinned, bringBack, setStatus, setError }: {
  chat: string | null
  view: AgentView | null
  rows: { key: string; item: ShownItem }[]
  scroller: RefObject<HTMLDivElement | null>
  pinned: MutableRefObject<boolean>
  bringBack?: () => Promise<unknown>
  setStatus: (s: AgentStatus) => void
  setError: (e: string | null) => void
}) {
  const status = view?.status
  const statusNow = useRef(status)
  statusNow.current = status
  const items = view?.items ?? []
  const loggedSince = (text: string, after: number, attachments?: number) =>
    items.some((i) => i.kind === 'message' && i.role === 'user' && i.text.trim().startsWith(text.trim()) && (attachments === undefined || !i.attachments?.length || i.attachments.length === attachments) && (!i.time || Date.parse(i.time) >= after))
  const working = status?.working
  const since = status?.runningSince ? Date.parse(status.runningSince) : NaN
  const deliveredIds = useRef(new Set<string>())
  const firstTime = items.find((i) => i.time)?.time
  const delivered =
    (!!working && deliveredIds.current.has(working.id)) ||
    (!!working && loggedSince(working.text, Number.isFinite(since) ? since - 60_000 : Date.now() - 120_000, working.attachments.length)) ||
    (!!firstTime && Date.parse(firstTime) >= since && (view?.omitted ?? 0) > 0) ||
    items.some((i) => i.time && Date.parse(i.time) >= since + 5000)
  if (working && delivered) deliveredIds.current.add(working.id)
  const commandRunning = working && !delivered && /^\/\S/.test(working.text.trim()) ? working : null
  const sending = working && !delivered && !commandRunning ? working : null
  const queuedLabel = (i: number) => (status?.running || status?.busyIn || i > 0 ? 'Queued' : 'Sent')
  const [outgoing, setOutgoing] = useKeptOutgoing(chat)
  const outbox = useOutbox(chat)
  const isOutgoing = (m: { text: string } | null | undefined) => !!m && !!outgoing && (bundleParts(m.text) ?? [m.text]).some((p) => p.trim().startsWith(outgoing.text.trim()))
  const outgoingLanded =
    !!outgoing &&
    ((isOutgoing(working) && (!!delivered || !!commandRunning)) ||
      !!status?.failed.some(isOutgoing) ||
      items.some((i) => i.kind === 'message' && i.role === 'user' && isOutgoing(i) && (!i.time || Date.parse(i.time) >= outgoing.at - 60_000)))
  useEffect(() => {
    if (!outgoingLanded) return
    sendMilestone(outgoing?.chat ?? null, 'dl')
    setOutgoing(null)
  }, [outgoingLanded])
  const outgoingQueued = status?.queued.find(isOutgoing)
  const withSentImages = (q: AgentStatus['queued'][number]): AgentStatus['queued'][number] =>
    q === outgoingQueued && outgoing && !q.attachments.length && outgoing.attachments.length ? { ...q, attachments: outgoing.attachments } : q
  const outgoingLabel = useRef('Sent')
  if (!outgoing) outgoingLabel.current = 'Sent'
  const outgoingListed = (!!sending && isOutgoing(sending)) || !!outgoingQueued || (!!working && isOutgoing(working))
  const outgoingHere = outgoing && outgoing.chat === chat && !outgoingLanded && !outgoingListed ? outgoing : null
  const wasListed = useRef<string | null>(null)
  if (outgoing && outgoingListed) {
    wasListed.current = outgoing.nonce
    sendMilestone(outgoing.chat, 'wk')
    if ((outgoingQueued && !/^(sending|held)-/.test(outgoingQueued.id)) || (!!working && isOutgoing(working))) sendMilestone(outgoing.chat, 'hm')
  }
  const heldAfterListing = !!outgoingHere && wasListed.current === outgoingHere.nonce
  const outgoingOutbox = outgoing ? outbox.find((x) => x.nonce === outgoing.nonce) : undefined
  if (heldAfterListing && !outgoingOutbox) outgoingLabel.current = 'Sending'
  useEffect(() => {
    if (!outgoing) return
    const t = setTimeout(() => setOutgoing((o) => (o?.nonce === outgoing.nonce ? null : o)), Math.max(0, outgoing.at + OUTGOING_KEPT_MS - Date.now()))
    return () => clearTimeout(t)
  }, [outgoing?.nonce])
  const shownAlready = (x: OutboxItem) =>
    x.nonce === outgoingHere?.nonce ||
    [sending, working, ...(status?.queued ?? []), ...(status?.failed ?? [])].some((q) => !!q && q.text.trim().startsWith(x.text.trim())) ||
    items.some((i) => i.kind === 'message' && i.role === 'user' && i.text.trim().startsWith(x.text.trim()) && (!i.time || Date.parse(i.time) >= Date.parse(x.at) - 60_000))
  const outboxShown = outbox.filter((x) => !shownAlready(x))
  const outboxRows = outboxShown.map((x) => ({ text: x.text, label: 'Sent' }))
  const drawnOnEnter = useRef<string | null>(null)
  const takesOver = (q: { text: string }) => !!drawnOnEnter.current && q.text.trim().startsWith(drawnOnEnter.current)
  const justLanded = useRef<string | null>(null)
  if (outgoing && outgoingLanded) justLanded.current = outgoing.text.trim()
  const queuedSeen = useRef(new Map<string, number>())
  for (const q of status?.queued ?? []) if (!queuedSeen.current.has(q.id)) queuedSeen.current.set(q.id, Date.now())
  if (queuedSeen.current.size > 50) queuedSeen.current = new Map([...queuedSeen.current].slice(-20))
  const loggedAlready = (q: { id?: string; text: string }) =>
    (!!justLanded.current && q.text.trim().startsWith(justLanded.current) && loggedSince(q.text, Date.now() - 120_000)) ||
    (!!q.id && loggedSince(q.text, (queuedSeen.current.get(q.id) ?? Date.now()) - 5000))
  const landed = useLandedRows(
    view ? rows : null,
    [...(sending ? [{ text: sending.text, label: 'Sent' }] : []), ...(commandRunning ? [{ text: commandRunning.text, label: 'Delivered' }] : []), ...(outgoingHere ? [{ text: outgoingHere.text, label: 'Sent' }] : []), ...outboxRows, ...(status?.queued.map((q, i) => ({ text: q.text, label: queuedLabel(i) })) ?? [])],
    status?.sessionId ?? null
  )

  const [submitting, setSubmitting] = useState<string | null>(null)
  const shownChat = useRef(chat)
  shownChat.current = chat
  const deliver = (from: string, submitted: Submission, attachments: Attachment[], then?: { sent?: () => void; refused?: () => void }) => {
    watchSend(scroller.current, submitted.text, from, window.event?.timeStamp ?? performance.now(), submitted.nonce)
    const ask = () => {
      sendMilestone(from, 'st')
      return window.neurath.call<AgentStatus>('agent.send', submitted.text, submitted.refs.map(({ id, name }) => ({ id, name })), submitted.nonce, from === 'new' ? undefined : from)
    }
    const answered = ask()
    trackSend(answered)
    if (bringBack) void bringBack().then(() => sendMilestone(from, 'bb'), (e: Error) => setError(plainError(e)))
    setError(null)
    setSubmitting(from)
    setOutgoing({ chat: from, nonce: submitted.nonce, text: submitted.text, attachments, at: Date.now() })
    drawnOnEnter.current = submitted.text.trim()
    pinned.current = true
    const done = () => setSubmitting((c) => (c === from ? null : c))
    const drop = () => setOutgoing((o) => (o?.nonce === submitted.nonce ? null : o))
    answered.then(
      (s) => {
        sendMilestone(from, 'ak')
        done()
        then?.sent?.()
        if (from === 'new' && s.sessionId) {
          setOutgoing((o) => (o?.nonce === submitted.nonce ? { ...o, chat: s.sessionId! } : o))
          movedTrace(submitted.nonce, from, s.sessionId)
        }
        if (from !== 'new' && (s.sessionId !== from || shownChat.current !== from)) return
        const el = scroller.current
        if (!el || el.scrollHeight - el.scrollTop - el.clientHeight < 80) pinned.current = true
        setStatus(withStandIn(statusNow.current, s))
      },
      (e: Error) => {
        then?.refused?.()
        done()
        drop()
        setError(plainError(e))
      }
    )
  }

  const seenAt = (id: string) => queuedSeen.current.get(id)

  return { sending, commandRunning, queuedLabel, seenAt, outgoingHere, outgoingQueued, outgoingLabel, outgoingOutbox, outboxShown, takesOver, loggedAlready, landed, submitting, deliver, withSentImages }
}
