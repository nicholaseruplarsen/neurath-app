import { useEffect, useRef } from 'react'
import type { InboxView } from '../../../shared/inbox'
import { agentIcon } from '../../../shared/avatar-icons'
import { usePersistentState } from '@/data/persist'
import { onPhoneOrigin } from '@/data/phone'
import { backendPoll, polledAnswer } from '@/data/polled'
import { openAgent } from '@/data/home'
import { everyVisible } from '@/data/visible'

export const AGENT_BANNERS_KEY = 'notify.agentBanners'

const loadInbox = backendPoll<InboxView | null>('inbox.view')
const icons = new Map<string, string | null>()

export async function avatarOf(name: string): Promise<string | undefined> {
  try {
    const v = await window.neurath.call<{ icons: string[]; picks: Record<string, string> }>('avatars.view')
    const icon = agentIcon(v.icons, v.picks, name)
    if (!icon) return undefined
    if (!icons.has(icon)) icons.set(icon, (await window.neurath.call<Record<string, string>>('avatars.icons', [icon]))[icon] ?? null)
    return icons.get(icon) ?? undefined
  } catch {
    return undefined
  }
}

export async function postAgentNotification(id: string, name: string, text: string): Promise<void> {
  const n = new Notification(name, { body: text.replace(/\s+/g, ' ').trim().slice(0, 240), icon: await avatarOf(name), tag: `agent:${id}:${Date.now()}`, silent: false })
  n.onclick = () => {
    window.focus()
    openAgent(id)
    n.close()
  }
}

export async function testAgentNotification(): Promise<string> {
  if (typeof Notification === 'undefined') throw new Error('this window has no notifications')
  const p = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission
  if (p !== 'granted') throw new Error('macOS blocks Neurath’s notifications. Allow them in System Settings › Notifications › Neurath')
  const [v] = await polledAnswer('inbox.view', loadInbox)
  await postAgentNotification(v?.jarvis ?? '', 'Jarvis', 'Test notification from Jarvis, with its avatar.')
  return 'Posted a test notification from Jarvis'
}

export function useAgentNotifications(): void {
  const [on] = usePersistentState(AGENT_BANNERS_KEY, true)
  const enabled = useRef(on)
  enabled.current = on
  useEffect(() => {
    if (typeof Notification === 'undefined' || onPhoneOrigin) return
    let alive = true
    let seen: Map<string, string> | null = null
    const tick = () =>
      polledAnswer('inbox.view', loadInbox).then(
        ([v]) => {
          if (!alive || !v) return
          const now = new Map(v.rows.map((r) => [r.id, r.latest?.at ?? '']))
          const away = document.hidden || !document.hasFocus()
          if (seen && away && enabled.current && Notification.permission === 'granted')
            for (const r of v.rows) if (r.latest && !r.latest.mine && r.unread > 0 && seen.has(r.id) && seen.get(r.id) !== r.latest.at) void postAgentNotification(r.id, r.name, r.latest.text)
          seen = now
        },
        () => undefined
      )
    void tick()
    const stop = everyVisible(() => void tick(), 4000)
    return () => {
      alive = false
      stop()
    }
  }, [])
}
