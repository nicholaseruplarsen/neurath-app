import { chatOpenProps } from '@/data/chat-open'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { ProjectDecision } from '../../../../shared/project-status'
import { openAgentChat } from '@/data/project-status'
import { needItems, plainLine, type NeedItem, type OffTrack } from '@/data/needs'
import '@/styles/needs-list.css'

type Shown = NeedItem & { phase: 'in' | 'still' | 'pulse' | 'done' }

const GONE_MS = 3800

function useAnimated(items: NeedItem[]): Shown[] {
  const [shown, setShown] = useState<Shown[]>([])
  const first = useRef(true)
  const sig = items.map((i) => `${i.id}=${i.key}`).join('\n')
  useEffect(() => {
    const was = first.current
    first.current = false
    setShown((prev) => {
      const now = new Map(items.map((i) => [i.id, i]))
      const next: Shown[] = prev.map((s) => {
        const n = now.get(s.id)
        if (!n) return s.phase === 'done' ? s : { ...s, phase: 'done' }
        return { ...n, phase: n.key !== s.key ? 'pulse' : s.phase === 'done' ? 'in' : s.phase }
      })
      for (const i of items) if (!prev.some((s) => s.id === i.id)) next.push({ ...i, phase: was ? 'still' : 'in' })
      return next
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])
  useEffect(() => {
    if (!shown.some((s) => s.phase === 'done')) return
    const t = setTimeout(() => setShown((prev) => prev.filter((s) => s.phase !== 'done')), GONE_MS)
    return () => clearTimeout(t)
  }, [shown])
  return shown
}

export function NeedsList({ decisions, off, goal, loading, waiting = 0 }: { decisions: ProjectDecision[]; off: OffTrack[]; goal: string | null; loading: boolean; waiting?: number }) {
  const shown = useAnimated(needItems(decisions))
  const open = (chat: string) => () => openAgentChat(chat)
  const key = (chat: string) => (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    openAgentChat(chat)
  }
  return (
    <ul className="nl-list" aria-live="polite">
      {shown.map((s) => (
        <li key={s.phase === 'pulse' ? `${s.id}|${s.key}` : s.id} className={`nl-item nl-${s.tone} is-${s.phase}`} role="link" tabIndex={s.phase === 'done' ? -1 : 0} title={s.phase === 'done' ? 'Handled' : `${s.text}\nOpen the chat it came from`} onClick={open(s.chat)} onKeyDown={key(s.chat)} {...chatOpenProps(s.chat)}>
          <span className="nl-check" aria-hidden />
          <span className="nl-text">{s.text}</span>
          {s.phase === 'done' && <span className="nl-result">Handled</span>}
        </li>
      ))}
      {!shown.length && !waiting && <li className="nl-item nl-quiet">{loading ? 'Reading what needs you…' : 'Nothing needs you'}</li>}
      {off.map((o) => (
        <li key={o.id} className="nl-item nl-off" role="link" tabIndex={0} title={`${o.text}\nOpen its chat`} onClick={open(o.chat)} onKeyDown={key(o.chat)} {...chatOpenProps(o.chat)}>
          <span className="nl-check" aria-hidden />
          <span className="nl-text">{o.text}</span>
        </li>
      ))}
      {goal && <li className="nl-item nl-goal" title={goal}><span className="nl-text">Goal: {plainLine(goal, 90)}</span></li>}
    </ul>
  )
}
