import { useEffect, useState } from 'react'
import { menuError } from './menu'
import { everyVisible } from './visible'
import { loadPersistent, updatePersistent } from './persist'
import type { PinnedMessage, PinRequest } from '../../../shared/pins'

interface ChatPins {
  data: PinnedMessage[]
  listeners: Set<(d: PinnedMessage[]) => void>
  stop?: () => void
}

const chats = new Map<string, ChatPins>()
const REFRESH_MS = 20_000
const NONE: PinnedMessage[] = []
const PENDING = 'pins.pending'
type Pending = Record<string, PinnedMessage[]>
const missing = (e: unknown) => /unknown backend method/i.test(e instanceof Error ? e.message : String(e))
const localOf = (chat: string) => loadPersistent<Pending>(PENDING, {})[chat] ?? NONE
const setLocal = (chat: string, pins: PinnedMessage[]) =>
  updatePersistent<Pending>(PENDING, {}, (old) => {
    const next = { ...old }
    if (pins.length) next[chat] = pins
    else delete next[chat]
    return next
  })

const entry = (chat: string): ChatPins => {
  let c = chats.get(chat)
  if (!c) chats.set(chat, (c = { data: localOf(chat), listeners: new Set() }))
  return c
}
const tell = (c: ChatPins) => { for (const l of c.listeners) l(c.data) }

const applied = (was: PinnedMessage[], r: PinRequest & { on: boolean }): PinnedMessage[] =>
  r.on
    ? [...was.filter((p) => p.index !== r.index), { index: r.index, text: r.text ?? was.find((p) => p.index === r.index)?.text ?? '', from: r.from ?? null, at: r.at ?? null, pinnedAt: new Date().toISOString() }]
    : was.filter((p) => p.index !== r.index)

async function refresh(chat: string): Promise<void> {
  const c = entry(chat)
  try {
    let data = ((await window.neurath.call('pins.list', chat)) as PinnedMessage[]) ?? []
    const local = localOf(chat)
    if (local.length) {
      for (const p of local) if (!data.some((d) => d.index === p.index)) data = (await window.neurath.call('pins.set', { chat, index: p.index, on: true, text: p.text, from: p.from ?? undefined, at: p.at ?? undefined })) as PinnedMessage[]
      setLocal(chat, NONE)
    }
    if (JSON.stringify(data) === JSON.stringify(c.data)) return
    c.data = data
    tell(c)
  } catch (e) {
    if (!missing(e)) return
    const local = localOf(chat)
    if (JSON.stringify(local) !== JSON.stringify(c.data)) {
      c.data = local
      tell(c)
    }
  }
}

export function pinsNow(chat: string): PinnedMessage[] {
  return entry(chat).data
}

export function usePins(chat: string | null | undefined): PinnedMessage[] {
  const [pins, setPins] = useState<PinnedMessage[]>(() => (chat ? pinsNow(chat) : NONE))
  useEffect(() => {
    if (!chat) return
    const c = entry(chat)
    setPins(c.data)
    c.listeners.add(setPins)
    if (c.listeners.size === 1) {
      void refresh(chat)
      c.stop = everyVisible(() => void refresh(chat), REFRESH_MS)
    }
    return () => {
      c.listeners.delete(setPins)
      if (!c.listeners.size) c.stop?.()
    }
  }, [chat])
  return chat ? pins : NONE
}

export async function setPin(r: PinRequest): Promise<void> {
  const c = entry(r.chat)
  const ask = { ...r, on: r.on ?? !c.data.some((p) => p.index === r.index) }
  const was = c.data
  c.data = applied(was, ask)
  tell(c)
  try {
    c.data = (await window.neurath.call('pins.set', ask)) as PinnedMessage[]
    tell(c)
  } catch (e) {
    if (missing(e)) {
      setLocal(r.chat, c.data)
      return
    }
    c.data = was
    tell(c)
    menuError(`Pin not saved: ${e instanceof Error ? e.message : String(e)}`)
  }
}
