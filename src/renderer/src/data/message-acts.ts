import { useMemo, useRef } from 'react'
import { requestOpenChat } from './requests'
import { rewoundChat } from './chat-views'
import { draftKeys } from './drafts'
import { updatePersistent } from './persist'
import type { Attachment } from '../../../shared/attachments'
import { RETRACT_MARK, type AgentView } from '../../../shared/agent'
import type { ItemPlace, SessionItem } from '../../../shared/sessions'

type Message = SessionItem & Partial<ItemPlace>

export function useMessageActs({ view, agentName, fixed, setStatus, intoDraft, reload, openChat }: {
  view: AgentView | null
  agentName: string
  fixed?: string
  setStatus: (s: AgentView['status']) => void
  intoDraft: (text: string, attachments: Attachment[]) => void
  reload: () => void
  openChat: (id: string) => Promise<unknown>
}) {
  const status = view?.status
  const items = view?.items ?? []
  const provider = status?.provider ?? 'claude-code'
  const transcriptId = status?.transcriptId ?? status?.sessionId
  const lastAsk = [...items].reverse().find((i) => i.kind === 'message' && i.role === 'user')
  const retraction = useMemo(() => {
    const notes = new Set<number>()
    const retracted = new Set<number>()
    const asks = items.filter((i) => i.kind === 'message' && i.role === 'user' && i.index !== undefined) as (SessionItem & ItemPlace & { kind: 'message' })[]
    asks.forEach((m, n) => {
      if (!m.text.startsWith(RETRACT_MARK)) return
      notes.add(m.index)
      const quote = m.text.split('\n').filter((l) => l.startsWith('> ')).map((l) => l.slice(2)).join('\n').replace(/…$/, '')
      const before = asks.slice(0, n).reverse().filter((a) => !a.text.startsWith(RETRACT_MARK))
      const target = before.find((a) => quote && a.text.trim().startsWith(quote.trim().slice(0, 200))) ?? before[0]
      if (target) retracted.add(target.index)
    })
    return { notes, retracted }
  }, [items])
  const fullText = async (m: Message) => {
    if (m.kind !== 'message') return ''
    if (m.clipped && m.index !== undefined && status?.sessionId && !view?.forkPreview) {
      const full = await window.neurath.sessions.item(provider, transcriptId!, m.index).catch(() => null)
      if (full?.kind === 'message') return full.text
    }
    return m.text
  }
  const rewindTo = async (m: Message) => {
    if (m.kind !== 'message' || !m.id || !status?.sessionId) return
    const text = await fullText(m)
    const s = await window.neurath.call<AgentView['status']>('agent.rewind', status.sessionId, m.id)
    rewoundChat(status.sessionId)
    setStatus(s)
    intoDraft(text, m.attachments ?? [])
    reload()
  }
  const forkFrom = async (m: Message) => {
    if (m.kind !== 'message' || !m.id || !status?.sessionId) return
    const own = m.role === 'user'
    const text = own ? await fullText(m) : ''
    const id = await window.neurath.call<string>('agent.forkFrom', status.sessionId, m.id, own)
    if (own) updatePersistent<string>(draftKeys(id).text, '', text)
    if (!fixed) return openChat(id)
    requestOpenChat(id)
    if (!window.location.hash.startsWith('#/harness')) window.location.hash = '/harness'
  }
  const firstAsk = view?.omitted === 0 ? items.find((i) => i.kind === 'message' && i.role === 'user') : undefined
  const rewriteBlocked = (m: Message): string | null =>
    view?.forkPreview
      ? 'Send a message in this fork first'
      : provider === 'codex'
        ? 'Codex chats can’t be rewound or forked from a message'
        : m.kind !== 'message' || !m.id
          ? 'This message has no record in the session log to start from'
          : null
  const acts = useRef({ fullText, rewindTo, forkFrom })
  acts.current = { fullText, rewindTo, forkFrom }
  const footState = (m: Message) => {
    const blocked = rewriteBlocked(m)
    const latestAsk = m.index !== undefined && m.index === lastAsk?.index
    const rewind =
      blocked ??
      (status?.running || status?.queued.length ? 'Wait for the reply and queued messages first' : m.index !== undefined && m.index === firstAsk?.index ? 'Nothing comes before the first message; start a new chat instead' : () => acts.current.rewindTo(m))
    const fork =
      blocked ??
      (m.kind === 'message' && m.role === 'user'
        ? m.index !== undefined && m.index === firstAsk?.index
          ? 'Nothing comes before the first message; start a new chat instead'
          : () => acts.current.forkFrom(m)
        : latestAsk && status?.running
          ? 'Wait for this reply to finish'
          : () => acts.current.forkFrom(m))
    const retracted = m.index !== undefined && retraction.retracted.has(m.index)
    const actionsKey = [retracted, latestAsk, typeof rewind === 'string' ? rewind : '', typeof fork === 'string' ? fork : '', agentName].join('|')
    return { latestAsk, rewind, fork, retracted, actionsKey, getText: () => acts.current.fullText(m) }
  }
  return { retraction, footState }
}
