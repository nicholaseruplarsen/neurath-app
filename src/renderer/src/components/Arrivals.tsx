import { useEffect, useState } from 'react'
import { Icon } from '@/components/icons'
import { openChatAt } from '@/data/jarvis'
import { chatOpenProps } from '@/data/chat-open'
import { loadPersistent, updatePersistent } from '@/data/persist'
import { onPhoneOrigin } from '@/data/phone'
import { NEURATH_ICON } from '@/data/app-icon'
import type { FollowState } from '../../../shared/follow'

interface Arrival {
  sha: string
  subject: string
  pr: number | null
  url?: string | null
  chat?: string | null
}

const SEEN = 'follow.seenHead'
const SHOWN = 3
const STAYS_MS = 12_000
const FALLBACK_MS = 3_000

let posted: Notification | null = null

function lines(list: Arrival[]): string {
  const shown = list.slice(0, SHOWN).map((a) => (a.pr !== null ? `#${a.pr} ${a.subject}` : a.subject))
  if (list.length > SHOWN) shown.push(`and ${list.length - SHOWN} more`)
  return shown.join('\n')
}

function notify(list: Arrival[], show: (list: Arrival[]) => void): void {
  if (typeof Notification === 'undefined' || onPhoneOrigin || Notification.permission !== 'granted') return show(list)
  posted?.close()
  const n = new Notification('Just arrived in this window', { body: lines(list), icon: NEURATH_ICON, tag: 'arrivals' })
  let settled = false
  const fallback = () => {
    if (settled) return
    settled = true
    show(list)
  }
  const unshown = setTimeout(fallback, FALLBACK_MS)
  n.onshow = () => {
    settled = true
    clearTimeout(unshown)
  }
  n.onerror = () => {
    clearTimeout(unshown)
    fallback()
  }
  n.onclick = () => {
    window.focus()
    const url = list.length === 1 ? list[0].url : null
    if (url) window.open(url, '_blank')
    else show(list)
    n.close()
  }
  posted = n
}

export function Arrivals() {
  const [arrived, setArrived] = useState<Arrival[] | null>(null)
  useEffect(() => {
    let alive = true
    const on = (s: FollowState) => {
      const head = 'head' in s ? s.head : null
      if (!head) return
      const seen = loadPersistent<string | null>(SEEN, null)
      if (seen === head) return
      updatePersistent<string | null>(SEEN, null, head)
      if (!seen) return
      window.neurath.call<Arrival[]>('repo.log', seen, head).then(
        (list) => {
          if (alive && list.length > 0) notify(list, setArrived)
        },
        () => undefined
      )
    }
    window.neurath.follow.state().then(on, () => undefined)
    const off = window.neurath.follow.onState(on)
    return () => {
      alive = false
      off()
    }
  }, [])
  useEffect(() => {
    if (!arrived) return
    const t = setTimeout(() => setArrived(null), STAYS_MS)
    return () => clearTimeout(t)
  }, [arrived])
  if (!arrived) return null
  return (
    <div className="arrivals" role="status" aria-live="polite">
      <div className="arrivals-head">
        <Icon name="sparkle" size={14} />
        <strong>Just arrived in this window</strong>
        <button type="button" className="icon-btn" aria-label="Dismiss" title="Dismiss" onClick={() => setArrived(null)}>
          <Icon name="close" size={12} />
        </button>
      </div>
      <ul>
        {arrived.slice(0, SHOWN).map((a) => (
          <li key={a.sha}>
            {a.url ? (
              <a className="arrivals-link" href={a.url} target="_blank" rel="noreferrer" title={`Open #${a.pr} on GitHub: ${a.subject}`}>
                <span className="arrivals-pr">#{a.pr}</span>
                <span className="arrivals-title">{a.subject}</span>
              </a>
            ) : (
              <span className="arrivals-link" title={a.subject}>
                {a.pr !== null && <span className="arrivals-pr">#{a.pr}</span>}
                <span className="arrivals-title">{a.subject}</span>
              </span>
            )}
            {a.chat && (
              <button type="button" className="arrivals-chat" {...chatOpenProps(a.chat)} title={`Open the chat that shipped #${a.pr}`} onClick={() => { openChatAt(a.chat as string, null, null); setArrived(null) }}>
                <Icon name="chat" size={12} />
                Chat
              </button>
            )}
          </li>
        ))}
      </ul>
      {arrived.length > SHOWN && <p className="muted small">and {arrived.length - SHOWN} more</p>}
    </div>
  )
}
