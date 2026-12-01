import { useEffect, useRef, useState } from 'react'
import { askMessage, moveSpan, type AskIncoming, type AskPending, type AskSpan } from '@/data/tex-ask'
import type { EditorAsk } from '@/components/CodeEditor'
import { draftKeys } from '@/data/drafts'
import { updatePersistent } from '@/data/persist'

function quoteInChat(path: string | null, span: AskSpan): boolean {
  const panes = [...document.querySelectorAll<HTMLElement>('.hxl-chat[data-chat]')].filter((p) => p.offsetParent)
  const pane = panes.at(-1)
  const chat = pane?.dataset.chat
  if (!pane || !chat) return false
  const name = path?.split('/').pop() ?? 'source'
  const at = span.lines[0] === span.lines[1] ? `${name}:${span.lines[0]}` : `${name}:${span.lines[0]}-${span.lines[1]}`
  const keys = draftKeys(chat)
  updatePersistent<string>(keys.quoteFrom, '', at)
  updatePersistent<string>(keys.quote, '', `${at}\n${span.text.trim()}`)
  requestAnimationFrame(() => pane.querySelector<HTMLTextAreaElement>('textarea')?.focus())
  return true
}

type Edit = { text: string; was: string } | null
const plain = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export function useTexAsk(o: {
  root: string
  path: string | null
  remote: boolean
  disk: string | undefined
  edit: Edit
  setEdit: (e: Edit) => void
  save: () => Promise<boolean>
  setNote: (n: string) => void
  pollMs: number
  editNow?: () => Edit
}) {
  const { root, path, remote, disk, edit, setEdit, save, setNote } = o
  const [pending, setPending] = useState<AskPending | null>(null)
  const pendingRef = useRef(pending)
  pendingRef.current = pending
  const [asking, setAsking] = useState<{ span: AskSpan; at: { left: number; top: number }; refocus: () => void } | null>(null)
  const [sending, setSending] = useState(false)
  const [incoming, setIncoming] = useState<AskIncoming | null>(null)
  const [waiting, setWaiting] = useState<{ from: number; to: number } | null>(null)
  const [diff, setDiff] = useState<{ who: string; lines: [number, number]; overlap: boolean } | null>(null)
  const [undoN, setUndoN] = useState(0)
  const [dismissN, setDismissN] = useState(0)
  const wrote = useRef<string | null>(null)
  const full = `${root.replace(/\/$/, '')}/${path ?? ''}`
  useEffect(() => {
    setPending(null)
    setAsking(null)
    setIncoming(null)
    setWaiting(null)
    setDiff(null)
  }, [root, path])

  const stop = () => {
    pendingRef.current = null
    setPending(null)
    setWaiting(null)
  }

  const onDisk = (next: string): boolean => {
    const p = pendingRef.current
    if (!p) return false
    if (next === p.base) return true
    if (next === wrote.current) {
      setPending(moveSpan(p, next))
      return true
    }
    setIncoming((i) => ({ base: p.base, next, from: p.from, to: p.to, n: (i?.n ?? 0) + 1 }))
    setPending({ ...moveSpan(p, next), applied: p.applied + 1 })
    return true
  }

  const send = async (instruction: string, chat: string, who: string) => {
    const a = asking
    const base = o.editNow?.()?.text ?? edit?.text ?? disk
    if (!a || !path || base === undefined) return
    setSending(true)
    if (!(await save())) {
      setSending(false)
      setNote('Not sent: the file has to be saved first, and saving failed')
      return
    }
    const p: AskPending = { base, from: a.span.from, to: a.span.to, lines: a.span.lines, chat, who, applied: 0 }
    pendingRef.current = p
    setPending(p)
    setWaiting({ from: a.span.from, to: a.span.to })
    setDiff(null)
    setAsking(null)
    a.refocus()
    window.neurath.call('agent.send', askMessage({ file: full, machine: remote ? 'devbox' : undefined, span: a.span, instruction }), [], crypto.randomUUID(), chat).then(
      () => setSending(false),
      (e: unknown) => {
        setSending(false)
        stop()
        setNote(`Not sent to ${who}: ${plain(e)}`)
      }
    )
  }

  const finish = (p: AskPending) =>
    window.setTimeout(() => {
      const cur = pendingRef.current
      if (!cur || cur.chat !== p.chat || cur.lines !== p.lines) return
      stop()
      if (!cur.applied) setNote(`${cur.who} finished without changing the file; its reply is in its chat`)
    }, o.pollMs + 1500)

  const ask: EditorAsk = {
    onOpen: (span, at, refocus) => {
      if (!quoteInChat(path, span)) setAsking({ span, at, refocus })
    },
    waiting,
    incoming,
    onApplied: (t, overlap) => {
      const p = pendingRef.current
      setWaiting(null)
      if (disk !== undefined) setEdit(t === disk ? null : { text: t, was: disk })
      setDiff((d) => ({ who: p?.who ?? d?.who ?? 'The agent', lines: d?.lines ?? p?.lines ?? [1, 1], overlap: !!d?.overlap || overlap }))
    },
    undo: undoN,
    dismiss: dismissN,
    onDiff: (shown) => {
      if (!shown) setDiff(null)
    }
  }

  const prompt = asking && {
    file: full,
    span: asking.span,
    at: asking.at,
    busy: sending,
    onSend: (i: string, c: string, w: string) => void send(i, c, w),
    onClose: () => {
      asking.refocus()
      setAsking(null)
    }
  }
  const bar = { pending, diff, onStop: stop, onFinished: finish, onUndo: () => setUndoN((n) => n + 1), onDismiss: () => setDismissN((n) => n + 1) }
  return { pending, onDisk, wrote, ask, prompt, bar }
}
