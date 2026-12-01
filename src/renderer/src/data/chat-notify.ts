import { useEffect, useRef } from 'react'
import { useBannersOn } from '@/data/settings'
import type { ChatSummary } from '../../../shared/agent'
import { READY_BATCH_MS, READY_BODY, READY_COOLDOWN_MS } from '../../../shared/chat-ready'
import { requestOpenChat } from '@/data/requests'
import { onPhoneOrigin } from '@/data/phone'
import { polledAgeMs, polledAnswer, polledLast } from '@/data/polled'
import { CHATS_IDLE_POLL_MS } from '@/data/poll-plan'
import { loadChats } from '@/data/chats'
import { avatarOf } from '@/data/agent-notify'
import { NEURATH_ICON } from '@/data/app-icon'

function openFromBanner(n: Notification, chat: string | null): void {
  n.onclick = () => {
    window.focus()
    if (chat) requestOpenChat(chat)
    if (!window.location.hash.startsWith('#/harness')) window.location.hash = '/harness'
    n.close()
  }
}

const nameOf = (c: ChatSummary) => c.agent || c.title || 'Chat'

async function post(chats: ChatSummary[]): Promise<void> {
  if (chats.length === 1) {
    const [c] = chats
    const icon = c.agent ? await avatarOf(c.agent) : undefined
    openFromBanner(new Notification(nameOf(c), { body: READY_BODY[c.ready?.why ?? 'done'], icon: icon ?? NEURATH_ICON, tag: `ready:${c.id}`, silent: false }), c.id)
    return
  }
  const asked = chats.filter((c) => c.ready?.why === 'asked').length
  const titles = chats.map(nameOf)
  const body = `${titles.slice(0, 3).join(', ')}${titles.length > 3 ? ` and ${titles.length - 3} more` : ''}${asked ? ` · ${asked} asked you something` : ''}`
  openFromBanner(new Notification(`${chats.length} chats ready`, { body, icon: NEURATH_ICON, tag: 'ready:summary', silent: false }), null)
}

const AWAY_TICK_MS = CHATS_IDLE_POLL_MS
const FOCUSED_TICK_MS = CHATS_IDLE_POLL_MS

const onScreen =(c: ChatSummary) => !document.hidden && c.active && window.location.hash.startsWith('#/harness')

export function useChatNotifications(): void {
  const on = useBannersOn()
  const enabled = useRef(on)
  enabled.current = on
  useEffect(() => {
    if (typeof Notification === 'undefined' || onPhoneOrigin) return
    if (Notification.permission === 'default') void Notification.requestPermission()
    let alive = true
    let stamps: Map<string, string> | null = null
    const lastBanner = new Map<string, number>()
    const batch = new Map<string, ChatSummary>()
    let flushAt: ReturnType<typeof setTimeout> | null = null
    const flush = () => {
      flushAt = null
      const focused = !document.hidden && document.hasFocus()
      const due = [...batch.values()].filter((c) => !focused && !onScreen(c))
      batch.clear()
      if (!alive || !due.length || !enabled.current || Notification.permission !== 'granted') return
      const now = Date.now()
      for (const c of due) lastBanner.set(c.id, now)
      void post(due)
    }
    const tick = (quiet = false) =>
      (polledAgeMs('agent.chats') < AWAY_TICK_MS - 500 ? Promise.resolve([polledLast<ChatSummary[]>('agent.chats') ?? []] as const) : polledAnswer('agent.chats', loadChats)).then(
        ([chats]) => {
          if (!alive) return
          const next = new Map(chats.flatMap((c) => (c.ready ? [[c.id, c.ready.at] as const] : [])))
          const away = document.hidden || !document.hasFocus()
          if (stamps && away && enabled.current && !quiet)
            for (const c of chats) {
              if (!c.ready || stamps.get(c.id) === c.ready.at || c.archived || onScreen(c)) continue
              if (Date.now() - (lastBanner.get(c.id) ?? -Infinity) < READY_COOLDOWN_MS) continue
              batch.set(c.id, c)
              flushAt ??= setTimeout(flush, READY_BATCH_MS)
            }
          stamps = next
        },
        () => undefined
      )
    let t: ReturnType<typeof setTimeout> | null = null
    const loop = () => {
      t = setTimeout(() => void tick().finally(() => alive && loop()), document.hidden || !document.hasFocus() ? AWAY_TICK_MS : FOCUSED_TICK_MS)
    }
    const left = () => void tick(true)
    window.addEventListener('blur', left)
    void tick()
    loop()
    return () => {
      alive = false
      if (t) clearTimeout(t)
      window.removeEventListener('blur', left)
      if (flushAt) clearTimeout(flushAt)
    }
  }, [])
}
