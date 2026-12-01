import { useEffect, useState } from 'react'
import { takeNewChatRequest, takeOpenChatRequest } from './requests'
import { keptChat } from './chat-views'
import type { AgentStatus, ChatSummary } from '../../../shared/agent'

export function useChatRequests({ fixed, status, chats, newBlocked, newChat, openChat, setError }: {
  fixed?: string
  status: AgentStatus | undefined
  chats: ChatSummary[] | null
  newBlocked: string | null
  newChat: () => unknown
  openChat: (id: string) => unknown
  setError: (e: string | null) => void
}) {
  const [newAsked, setNewAsked] = useState(() => !fixed && takeNewChatRequest())
  useEffect(() => {
    if (fixed) return
    const on = () => takeNewChatRequest() && setNewAsked(true)
    on()
    window.addEventListener('neurath:new-chat', on)
    return () => window.removeEventListener('neurath:new-chat', on)
  }, [])
  useEffect(() => {
    if (fixed || !newAsked || !status || chats === null) return
    setNewAsked(false)
    if (newBlocked) setError(newBlocked)
    else void newChat()
  }, [newAsked, status, chats])
  const [openAsked, setOpenAsked] = useState(() => (fixed ? null : takeOpenChatRequest()))
  useEffect(() => {
    if (fixed) return
    const on = () => {
      const id = takeOpenChatRequest()
      if (id) setOpenAsked(id)
    }
    on()
    window.addEventListener('neurath:open-chat', on)
    return () => window.removeEventListener('neurath:open-chat', on)
  }, [])
  useEffect(() => {
    if (fixed || !openAsked || ((!status || chats === null) && !keptChat(openAsked))) return
    setOpenAsked(null)
    void openChat(openAsked)
  }, [openAsked, status, chats])
}
