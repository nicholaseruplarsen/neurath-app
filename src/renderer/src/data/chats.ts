import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgentStatus, ChatSummary } from '../../../shared/agent'
import { backendPoll, everyPolled, polledAnswer } from './polled'
import { CHATS_POLL_MS } from './poll-plan'

export const loadChats = backendPoll<ChatSummary[]>('agent.chats')

let lastChats: ChatSummary[] | null = null

const anotherRunning = (chats: ChatSummary[] | null) => !!chats?.some((c) => c.running && !c.active)
const shownPart = (chats: ChatSummary[] | null, pick: (c: ChatSummary) => unknown) => JSON.stringify([anotherRunning(chats), chats?.map((c) => JSON.stringify(pick(c))).sort() ?? null])

export function useChats(version: string, polling: boolean, pickWhileQuiet?: (c: ChatSummary) => unknown): [ChatSummary[] | null, (c: ChatSummary[]) => void, () => void] {
  const [chats, setChatsState] = useState<ChatSummary[] | null>(lastChats)
  const seenAnswer = useRef<string | null>(null)
  const setChats = useCallback((next: ChatSummary[] | null | ((prev: ChatSummary[] | null) => ChatSummary[] | null)) => {
    seenAnswer.current = null
    setChatsState((prev) => {
      const c = typeof next === 'function' ? next(prev) : next
      lastChats = c
      return c
    })
  }, [])
  const load = useRef<(fresh: boolean) => void>(() => undefined)
  const live = polling || !!chats?.some((c) => c.running && !c.active)
  const pick = useRef(pickWhileQuiet)
  pick.current = pickWhileQuiet
  const quiet = !!pickWhileQuiet
  useEffect(() => {
    let alive = true
    load.current = (fresh) =>
      polledAnswer('agent.chats', loadChats, fresh).then(
        ([c, v]) => {
          if (!alive || v === seenAnswer.current) return
          if (quiet && pick.current && lastChats && shownPart(lastChats, pick.current) === shownPart(c, pick.current)) {
            const kept = new Map(lastChats.map((k) => [k.id, k]))
            for (const n of c) Object.assign(kept.get(n.id) ?? {}, n)
            seenAnswer.current = v
            return
          }
          setChats(c)
          seenAnswer.current = v
        },
        () => undefined
      )
    load.current(false)
    const stop = live ? everyPolled('agent.chats', CHATS_POLL_MS, () => load.current(false)) : null
    return () => {
      alive = false
      stop?.()
    }
  }, [live, quiet])
  const seenVersion = useRef(version)
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (seenVersion.current === version) return
    seenVersion.current = version
    settle.current ??= setTimeout(() => {
      settle.current = null
      load.current(false)
    }, 1000)
  }, [version])
  useEffect(() => () => void (settle.current && clearTimeout(settle.current)), [])
  return [chats, setChats, () => load.current(true)]
}

export function newChatBlocked(status: AgentStatus | undefined, active: ChatSummary | undefined): string | null {
  if (!status) return 'Loading the chat…'
  if (status.switchBlocked) return status.switchBlocked
  if (!status.sessionId || active?.empty) return 'This chat is new and empty; type below to start it'
  return null
}
