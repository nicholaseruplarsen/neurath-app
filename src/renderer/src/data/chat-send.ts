import { useEffect, useRef, useState, type RefObject, type SetStateAction } from 'react'
import { loadPersistent, usePersistentState, updatePersistent } from './persist'
import { setNotes } from './agent-notes'
import type { draftKeys } from './drafts'
import { asQuote, replyQuote, splitReply, useQuoteTarget, type QuoteDetail } from './quote'
import type { Submission, useStaging } from './staging'
import type { useOutgoing } from './chat-outgoing'
import { openModelMenu } from './model-menu'
import type { Attachment } from '../../../shared/attachments'
import type { AgentStatus, AgentView, QueuedMessage } from '../../../shared/agent'

const plainError = (e: Error) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export function useChatSend({ chat, keys, staging, dictationBusy, out, view, reload, setStatus, setError, scroller, archive }: {
  archive?: () => Promise<void>
  chat: string | null
  keys: ReturnType<typeof draftKeys>
  staging: ReturnType<typeof useStaging>
  dictationBusy: boolean
  out: Pick<ReturnType<typeof useOutgoing>, 'deliver' | 'submitting'>
  view: AgentView | null
  reload: () => void
  setStatus: (s: AgentStatus) => void
  setError: (e: string | null) => void
  scroller: RefObject<HTMLDivElement | null>
}) {
  const status = view?.status
  const provider = status?.provider ?? 'claude-code'
  const transcriptId = status?.transcriptId ?? status?.sessionId
  const { deliver, submitting } = out
  const setDraft = (v: SetStateAction<string>) => updatePersistent(keys.text, '', v)
  const [submission, setSubmission] = usePersistentState<Submission | null>(keys.submission, null)
  const [replyTo, setReplyTo] = usePersistentState(keys.quote, '')
  const [replyFrom, setReplyFrom] = usePersistentState(keys.quoteFrom, '')
  const [quoteSent, setQuoteSent] = useState(false)
  useEffect(() => {
    if (replyTo) setQuoteSent(false)
  }, [replyTo])
  const composer = useRef<HTMLTextAreaElement>(null)

  const sendable = (hasDraft: boolean) => !dictationBusy && chat !== null && (hasDraft || staging.staged.length > 0) && !staging.checking && submitting !== chat
  const send = () => {
    if (chat === null || !sendable(loadPersistent(keys.text, '').trim().length > 0)) return
    const draft = loadPersistent(keys.text, '')
    const typed = draft.trim()
    if (/^\/archive$/.test(typed) && chat !== 'new' && archive) {
      setDraft('')
      void archive().catch((e: Error) => {
        setDraft(draft)
        setError(`Not archived: ${plainError(e)}`)
      })
      return
    }
    const model = /^\/model(?:\s+([\s\S]*))?$/.exec(typed)
    if (model) {
      setDraft('')
      openModelMenu(chat, model[1]?.trim() ?? '')
      return
    }
    const goal = /^\/goals?(?:\s+([\s\S]*))?$/.exec(typed)
    if (goal && chat !== 'new') {
      const text = goal[1]?.trim() ?? ''
      if (!text) return void (window.location.hash = `/agent/${encodeURIComponent(chat)}`)
      setDraft('')
      void setNotes(chat, 'goal', /^clear$/i.test(text) ? '' : text).catch((e: Error) => {
        setDraft(draft)
        setError(`Goal not set: ${plainError(e)}`)
      })
      return
    }
    const quoted = loadPersistent(keys.quote, '')
    const quotedFrom = loadPersistent(keys.quoteFrom, '')
    const text = quoted ? `${asQuote(quoted)}${typed}` : typed
    const sentStaged = staging.staged
    const refs = sentStaged.map(({ id, name, key }) => ({ id, name, key }))
    const same = submission && submission.text === text && JSON.stringify(submission.refs) === JSON.stringify(refs)
    const submitted: Submission = same ? submission : { nonce: crypto.randomUUID(), text, refs }
    setSubmission(submitted)
    setDraft('')
    if (quoted) setQuoteSent(true)
    setReplyTo('')
    setReplyFrom('')
    staging.removeSent(refs.map((r) => r.key))
    deliver(chat, submitted, sentStaged, {
      sent: () => setSubmission((cur) => (cur?.nonce === submitted.nonce ? null : cur)),
      refused: () => {
        setDraft((d) => (d.trim() ? `${draft.replace(/\n*$/, '')}\n\n${d}` : draft))
        if (quoted && !loadPersistent(keys.quote, '')) {
          setReplyTo(quoted)
          setReplyFrom(quotedFrom)
        }
        staging.restore(sentStaged)
      }
    })
  }
  const reply = (label: string) => {
    if (chat === null || submitting === chat) return
    deliver(chat, { nonce: crypto.randomUUID(), text: label, refs: [] }, [])
  }
  const quote = async ({ text, index, clipped, from }: QuoteDetail) => {
    const full = clipped && index !== undefined && status?.sessionId && !view?.forkPreview ? await window.neurath.sessions.item(provider, transcriptId!, index).catch(() => null) : null
    setReplyFrom(from ?? '')
    setReplyTo(full?.kind === 'message' ? replyQuote(full.text) : text)
    setSubmission(null)
    requestAnimationFrame(() => composer.current?.focus({ preventScroll: true }))
  }
  useQuoteTarget(scroller, quote)
  const clearQuote = () => {
    setReplyTo('')
    setReplyFrom('')
    setSubmission(null)
  }
  const intoDraft = (sent: string, attachments: Attachment[], focus = true) => {
    const reply = splitReply(sent)
    const takesQuote = reply && !loadPersistent(keys.quote, '')
    if (takesQuote) {
      setReplyFrom('')
      setReplyTo(reply.quote)
    }
    const text = takesQuote ? reply.body : sent
    setDraft((d) => (d.trim() ? `${d.replace(/\n*$/, '')}\n\n${text}` : text))
    staging.merge(attachments)
    setSubmission(null)
    if (focus) requestAnimationFrame(() => composer.current?.focus({ preventScroll: true }))
  }
  const takeBack = (q: QueuedMessage, focus: boolean) =>
    window.neurath.agent.remove(q.id).then(
      (s) => {
        if (s.sessionId === status?.sessionId) setStatus(s)
        intoDraft(q.text, q.attachments, focus)
      },
      (e: Error) => {
        reload()
        throw new Error(`${plainError(e)}. Use Rewind under it once it shows to take it back.`)
      }
    )
  const unsent = [...(status?.queued ?? [])].reverse().find((q) => !q.handed)
  const recall = () => {
    if (!unsent) return false
    takeBack(unsent, true).catch((e: Error) => setError(e.message))
    return true
  }
  const editFailed = (f: { id: string; text: string; attachments: Attachment[] }) => {
    intoDraft(f.text, f.attachments)
    window.neurath.agent.discard(f.id).then(setStatus, (e: Error) => setError(`The message is in the message box, but its failed copy is still listed: ${plainError(e)}`))
  }

  return { composer, sendable, send, reply, quote, clearQuote, intoDraft, recall, editFailed, replyTo, replyFrom, quoteSent }
}
