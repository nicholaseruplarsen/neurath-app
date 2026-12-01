import { useEffect } from 'react'
import { INBOX } from './drafts'

const client = crypto.randomUUID()
const open = new Map<string, number>()
let timer: ReturnType<typeof setTimeout> | null = null
let beat: ReturnType<typeof setInterval> | null = null
let last = ''

function drafted(): string[] {
  const out: string[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) ?? ''
      const m = /^neurath\.(.+):(.+)$/.exec(k)
      if (!m || (m[1] !== INBOX.text && m[1] !== INBOX.attachments)) continue
      const v = localStorage.getItem(k) ?? ''
      if (v && v !== '""' && v !== '[]' && v.replace(/\\n|\s|"/g, '')) out.push(m[2])
    }
  } catch {
  }
  return out
}

function report(force = false): void {
  const chats = [...new Set([...open.keys(), ...drafted()])].filter((c) => c !== 'new' && c !== 'loading').sort()
  const now = chats.join(',')
  if ((!force || !now) && now === last) return
  last = now
  window.neurath.call('chats.held', client, chats).catch(() => (last = '?'))
}

function soon(): void {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => report(), 300)
  beat ??= setInterval(() => report(true), 20_000)
}

export function useHoldChat(chat: string | null | undefined): void {
  useEffect(() => {
    if (!chat) return
    open.set(chat, (open.get(chat) ?? 0) + 1)
    soon()
    return () => {
      const n = (open.get(chat) ?? 1) - 1
      if (n > 0) open.set(chat, n)
      else open.delete(chat)
      soon()
    }
  }, [chat])
}

