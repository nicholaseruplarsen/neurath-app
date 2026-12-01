import type { ReactNode } from 'react'
import { PurposeLine } from './PurposeLine'
import { useOpenTasks } from '@/data/chat-overview'
import { ago } from '@/data/inbox'
import { HeaderPins } from './HeaderPins'
import { useAgentProfile } from '@/data/agent-profile'
import { useAgentNotes } from '@/data/agent-notes'
import '@/styles/chat-subtitle.css'
import { useProjectsStatus, fieldText, spendLine } from '@/data/project-status'
import { ChatChip } from '@/components/ChatChip'
import { clean } from '@/data/clean-line'
import '@/styles/chat-details.css'
import { NeedsList } from './NeedsList'
import { offTrackOf } from '@/data/needs'
import { WaitingList } from './WaitingList'
import { useWaiting } from '@/data/waiting'

const prOf = (s: string | null | undefined): number | null => {
  const m = /pull\/(\d+)|\(#(\d+)\)|\bPR #?(\d+)|#(\d{2,5})\b/i.exec(s ?? '')
  return m ? Number(m[1] ?? m[2] ?? m[3] ?? m[4]) : null
}
const prUrl = (s: string | null | undefined): string | null => /https:\/\/github\.com\/[^\s)]+\/pull\/\d+/.exec(s ?? '')?.[0] ?? null
const WAIT_ON = /\b(?:wait(?:ing)? (?:on|for)|blocked on)\b(.{0,60})/i
const waitingOn = (t: { state: string; last: string | null }): string | null => {
  if (t.state === 'paused') return 'the Mac waking'
  if (t.state !== 'waiting' && t.state !== 'needs_you') return null
  const m = WAIT_ON.exec(clean(t.last, 400))
  return m ? m[1].replace(/[.,;:].*$/, '').trim() || null : t.state === 'needs_you' ? 'you' : null
}
function KV({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="pst-row">
      <span className="pst-label">{label}</span>
      <span className="pst-value">{children}</span>
    </div>
  )
}

function LeadOverview({ id, jarvis }: { id: string; jarvis: boolean }) {
  const tasks = useOpenTasks(jarvis ? null : id)
  const { value: status } = useProjectsStatus(false)
  const p = status?.projects.find((x) => x.chat === id) ?? null
  const waiting = useWaiting(id)
  const hover = p ? `Goal: ${fieldText(p.goal, (g) => g)}\nSpend: ${fieldText(p.spend, spendLine)}` : undefined
  const all = status?.projects.filter((x) => !x.isGroup) ?? []
  const own = all.flatMap((x) => x.decisions).filter((d) => d.chat === id)
  const decisions = jarvis ? all.flatMap((x) => x.decisions) : p?.decisions ?? own
  const off = jarvis ? [] : offTrackOf(tasks)
  return (
    <>
      <div className="hxl-cd-status" title={hover}>
        <WaitingList id={id} {...waiting} />
        {!jarvis && status && !p && !decisions.length ? (waiting.items.length ? null : <p className="muted">Nothing waits on you here.</p>)
          : <NeedsList decisions={decisions} off={off} goal={jarvis ? null : p?.goal.value ?? null} loading={!status} waiting={waiting.items.length} />}
      </div>
    </>
  )
}

function TaskOverview({ id }: { id: string }) {
  const { value: p } = useAgentProfile(id, 3, false)
  const waiting = useWaiting(id)
  if (!p) return <p className="muted">Reading its status…</p>
  const t = p.task
  const now = clean(t?.last ?? p.recent[0]?.text, 200)
  const wait = t && waitingOn(t)
  const recent = p.recent.map((r) => r.text).join('\n')
  const pr = prOf(t?.last) ?? prOf(recent)
  const url = prUrl(t?.last) ?? prUrl(recent)
  return (
    <div className="hxl-cd-status" title={t ? `Task: ${t.title}\nGoal: ${clean(t.brief, 300)}` : undefined}>
      {now && <KV label="Status">{now}{t && <span className="muted"> · {t.state.replace('_', ' ')} {ago(t.updatedAt)}</span>}</KV>}
      {pr && <KV label="Latest result">{url ? <a href={url} target="_blank" rel="noreferrer">PR #{pr}</a> : `PR #${pr}`}</KV>}
      <WaitingList id={id} {...waiting} />
      {wait && !waiting.items.length ? <KV label="Waiting on">{wait}</KV> : null}
      {!t && !now && <p className="muted">No step reported yet.</p>}
    </div>
  )
}

export function ChatOverview({ id, transcript }: { id: string; transcript?: string | null }) {
  const { value: p } = useAgentProfile(id, 3, false)
  return (
    <div id="hxl-chat-details" className="hxl-chat-details hxl-cd-grid small">
      {!p ? <p className="muted">Reading its profile…</p>
        : p.kind === 'orchestrator' || p.kind === 'jarvis' ? <LeadOverview id={id} jarvis={p.kind === 'jarvis'} />
        : <TaskOverview id={id} />}
      {p && <HeaderPins chat={transcript ?? id} session={id} />}
    </div>
  )
}

export function RunningChips({ id }: { id: string }) {
  const tasks = useOpenTasks(id).filter((t) => t.state === 'running').slice(0, 4)
  if (!tasks.length) return null
  return <span className="hxl-running-chips no-drag">{tasks.map((t) => <ChatChip key={t.id} id={t.id} />)}</span>
}

const brief = (s: string, words = 6) => {
  const first = clean(s, 200).split(/[:;.(—–]/)[0].trim().split(/\s+/)
  return first.length > words ? `${first.slice(0, words).join(' ')}…` : first.join(' ')
}

export function ChatSubtitle({ id, name }: { id: string; name: string }) {
  const { value: notes } = useAgentNotes(id, false)
  const { value: p } = useAgentProfile(id, 3, false)
  const { value: status } = useProjectsStatus(false)
  const purpose = notes?.sections.purpose?.text.trim()
  const project = status?.projects.find((x) => x.chat === id)?.goal.value
  const same = (s: string) => s.replace(/…$/, '').toLowerCase() === name.toLowerCase()
  const text = purpose
    ? clean(purpose, 400)
    : [p?.task?.title && clean(p.task.title, 80), notes?.sections.goal?.text && brief(notes.sections.goal.text), project && brief(project)].find((s): s is string => !!s && !same(s)) ?? ''
  return <PurposeLine key={id} id={id} purpose={purpose ?? ''} text={text} />
}
