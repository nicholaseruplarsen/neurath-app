import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useLatestSend, useSendTrace } from '@/data/send-trace'
import { useNow } from '@/data/venture'
import { usePolled } from '@/data/polled'
import { HOP_LABEL, HOP_NOW, hopGaps, traceOfMessage, type SendHop, type SendTrace } from '../../../shared/send-trace'

const secs = (ms: number) => (ms < 1000 ? `${Math.max(0, Math.round(ms))} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`)

const SLOW_RELAY_MS = 5000

function nowText(t: SendTrace | null, now: number): string {
  const last = t?.hops.filter((h) => h.k !== 'drawn' && h.k !== 'acked').at(-1) ?? t?.hops.at(-1)
  if (!last) return 'Sending'
  const where = t?.home ?? 'its machine'
  if (last.k === 'relay') return now - last.at > SLOW_RELAY_MS ? `Crossing to ${where} · the link is down, reconnecting` : `Crossing to ${where}`
  if (last.k === 'away') return `Arrived on ${where}`
  if (last.k === 'upload') return `Uploading images to ${where}${last.note ? ` (${last.note})` : ''}`
  if ((last.k === 'shown' || last.k === 'acked' || last.k === 'relayed' || last.k === 'queued') && !t?.hops.some((h) => h.k === 'picked')) return t?.home ? `Queued on ${where}` : 'Queued'
  if (last.k === 'picked' && last.note?.startsWith('starting ')) return `Starting ${last.note.slice(9)}`
  return HOP_NOW[last.k]
}

const REACHED_CLAUDE = new Set<SendHop>(['stdin', 'token', 'shown', 'reply'])
const IN_ITS_QUEUE = new Set<SendHop>(['queued', 'relayed'])
const sameMessage = (a: string, b: string) => a.trim().startsWith(b.trim()) || b.trim().startsWith(a.trim())
const arrived = (t: SendTrace | null, label: string) => !!t && t.hops.some((h) => REACHED_CLAUDE.has(h.k) || (label !== 'Sent' && IN_ITS_QUEUE.has(h.k)))

const KEPT_MS = 10 * 60_000

export function HopSlot({ chat, text, label, nonce, children }: { chat?: string | null; text: string; label: string; nonce?: string | null; children: ReactNode }) {
  const latest = useLatestSend(chat ?? null)
  const mine = !!latest && (nonce ? latest.nonce === nonce : sameMessage(text, latest.text))
  const n = nonce ?? (mine ? latest.nonce : null)
  const trace = useSendTrace(n)
  const since = mine ? latest.at : (trace?.at ?? null)
  const live = !!n && since !== null && Date.now() - since < KEPT_MS && !arrived(trace, label)
  const now = useNow(live ? 100 : 3_600_000)
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const id = useId()
  useEffect(() => {
    if (!live) setOpen(false)
  }, [live])
  const kept = !live && !!trace && trace.hops.length > 0
  if (kept) {
    return (
      <span
        className="send-slot"
        key="sent"
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || !open) return
          e.stopPropagation()
          setOpen(false)
          button.current?.focus()
        }}
      >
        <button ref={button} type="button" className="send-hops-sent" data-action="local" aria-expanded={open} aria-controls={id} title="Click for every hop of this send with its time" onClick={() => setOpen((o) => !o)}>
          {children}
        </button>
        {open && <HopTable id={id} trace={trace} now={now} />}
      </span>
    )
  }
  if (!live || since === null) return <span className="send-slot" key="sent">{children}</span>
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !open) return
    e.stopPropagation()
    setOpen(false)
    button.current?.focus()
  }
  return (
    <span className="send-slot" key="hops" onKeyDown={onKey}>
      <button
        ref={button}
        type="button"
        className="muted small msg-sent send-hops-now"
        data-action="local"
        aria-expanded={open}
        aria-controls={id}
        title="Where this message is now. Click for every hop with its time."
        onClick={() => setOpen((o) => !o)}
      >
        <span className="send-hops-dot" aria-hidden />
        <span aria-live="polite">{`${nowText(trace, now)} · ${secs(now - since)}`}</span>
      </button>
      {open && <HopTable id={id} trace={trace} now={now} />}
    </span>
  )
}

const hopName = (k: string) => (k === 'gap' ? 'Unaccounted' : HOP_LABEL[k as SendHop])
const ANSWERED = new Set<SendHop>(['token', 'reply'])

const WHERE: Record<string, string> = { window: 'window', mac: 'Mac' }

export function SentTimeline({ chat, text, time }: { chat: string; text: string; time: string | null | undefined }) {
  const at = time ? Date.parse(time) : NaN
  const recent = Number.isFinite(at) && Date.now() - at < 24 * 3600_000
  const { value } = usePolled<SendTrace[] | null>(`sendTrace.list:${recent ? chat : ''}`, () => (recent ? window.neurath.call<SendTrace[]>('sendTrace.list', chat, 40) : Promise.resolve(null)), 30_000, false)
  const [open, setOpen] = useState(false)
  const id = useId()
  const trace = recent && value ? traceOfMessage(value, text, at) : null
  if (!trace || trace.hops.length < 2) return null
  return (
    <span className="send-slot send-slot-foot" onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false) } }}>
      <button type="button" className="btn btn-ghost btn-sm send-hops-sent" data-action="local" aria-expanded={open} aria-controls={id} title="Every hop of this send with its time" onClick={() => setOpen((o) => !o)}>
        Timeline
      </button>
      {open && <HopTable id={id} trace={trace} now={Date.now()} />}
    </span>
  )
}

function HopTable({ id, trace, now }: { id: string; trace: SendTrace | null; now: number }) {
  if (!trace) return <span id={id} className="send-hops-table muted small">No hops recorded yet.</span>
  const recorded = hopGaps(trace)
  const answered = trace.hops.some((h) => ANSWERED.has(h.k))
  const last = recorded.at(-1)
  const tail = !answered && last && now - trace.at - last.since >= 1 ? { k: 'gap' as const, ms: now - trace.at - last.since, since: now - trace.at, w: '', note: 'no hop recorded since' } : null
  const gaps: { k: string; ms: number; since: number; w: string; note?: string }[] = tail ? [...recorded, tail] : recorded
  const worst = gaps.reduce((m, g) => Math.max(m, g.ms), 0)
  return (
    <span id={id} className="send-hops-table" role="table" aria-label="Hops of this send">
      {gaps.map((g) => (
        <span key={g.k} role="row" className={g.ms === worst && worst > 0 ? 'send-hop is-worst' : 'send-hop'}>
          <span role="cell" className="send-hop-name" title={g.note ? `${hopName(g.k)} (${g.note})` : hopName(g.k)}>
            {hopName(g.k)}
            {g.note && <span className="muted"> · {g.note}</span>}
          </span>
          <span role="cell" className="send-hop-where muted">{WHERE[g.w] ?? g.w}</span>
          <span role="cell" className="send-hop-bar" aria-hidden>
            <span style={{ transform: `scaleX(${worst ? g.ms / worst : 0})` }} />
          </span>
          <span role="cell" className="send-hop-ms">{g.k === 'enter' ? '0' : `+${secs(g.ms)}`}</span>
          <span role="cell" className="send-hop-at muted">{secs(g.since)}</span>
        </span>
      ))}
      {!!trace.skew && <span className="muted small send-hops-skew">{trace.home}’s clock moved {secs(Math.abs(trace.skew))} to fit the Mac’s</span>}
    </span>
  )
}
