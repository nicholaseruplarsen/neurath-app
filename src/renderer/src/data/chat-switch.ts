import { useRef } from 'react'
import { keptChat } from '@/data/chat-views'
import { maySwitchChat } from '@/data/switch-guard'
import type { AgentView } from '../../../shared/agent'

import { latestOnly } from '@/data/view-fit'

type Status = AgentView['status']

export function useChatSwitch({ fixed, status, provider, clearView, setStatus, reloadChats, setError, onSwitch, setListing }: {
  fixed?: string
  status: Status | undefined
  provider: string
  clearView: (opened: Status, fresh?: boolean) => void
  setStatus: (s: Status) => void
  reloadChats: () => void
  setError: (e: string | null) => void
  onSwitch: () => void
  setListing: (on: boolean) => void
}) {
  const statusNow = useRef(status)
  statusNow.current = status
  const asks = useRef(latestOnly()).current
  const switched = (s: Status, fresh = false) => {
    setError(null)
    onSwitch()
    if (s.sessionId !== statusNow.current?.sessionId) clearView(s, fresh)
    else setStatus(s)
    setTimeout(reloadChats, 600)
  }
  const failed = (e: Error) => setError(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
  const newChat = () => {
    const latest = asks.ask()
    return window.neurath.call<Status>('agent.newChat', provider).then((s) => {
      if (latest()) switched(s, true)
    }, failed)
  }
  const openChat = (id: string) => {
    if (!maySwitchChat(id, status?.sessionId, fixed ? 'side pane' : 'main pane')) return Promise.resolve()
    const latest = asks.ask()
    const kept = keptChat(id)
    if (kept && kept.view.status.sessionId === id && id !== status?.sessionId) clearView(kept.view.status)
    return window.neurath.agent.openChat(id).then((s) => {
      if (!latest()) return
      setListing(false)
      switched(s)
    }, failed)
  }
  return { newChat, openChat, failed }
}
