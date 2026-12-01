import { useEffect, useState } from 'react'
import { menuError } from './menu'
import { everyVisible } from './visible'
import { coldBlocked } from './cold-actions'

export const REACTION_EMOJIS = ['👍', '❤️', '🎉', '👀', '🚀'] as const

type ByIndex = Record<number, string[]>
interface ChatReactions {
  data: ByIndex
  listeners: Set<(d: ByIndex) => void>
  stop?: () => void
  asked?: number
}

const chats = new Map<string, ChatReactions>()
const REFRESH_MS = 15_000
const AGAIN_MS = 2000

async function refresh(chat: string, force = false): Promise<void> {
  const c = chats.get(chat)
  if (!c || (!force && c.asked && performance.now() - c.asked < AGAIN_MS)) return
  c.asked = performance.now()
  try {
    const data = ((await window.neurath.call('reactions.list', chat)) as ByIndex) ?? {}
    if (JSON.stringify(data) === JSON.stringify(c.data)) return
    c.data = data
    for (const l of c.listeners) l(c.data)
  } catch {
  }
}

function subscribe(chat: string, l: (d: ByIndex) => void): () => void {
  let c = chats.get(chat)
  if (!c) chats.set(chat, (c = { data: {}, listeners: new Set() }))
  c.listeners.add(l)
  if (c.listeners.size === 1) {
    void refresh(chat)
    c.stop = everyVisible(() => void refresh(chat), REFRESH_MS)
  }
  return () => {
    c!.listeners.delete(l)
    if (!c!.listeners.size) c!.stop?.()
  }
}

export function reactionsNow(chat: string, index: number): string[] {
  return chats.get(chat)?.data[index] ?? []
}

const NONE: string[] = []
const at = (data: ByIndex | undefined, index: number | undefined) => (index === undefined ? NONE : (data?.[index] ?? NONE))

export function useReactions(chat: string | undefined, index: number | undefined): string[] {
  const [emojis, setEmojis] = useState<string[]>(() => (chat ? at(chats.get(chat)?.data, index) : NONE))
  useEffect(() => {
    if (!chat) return
    const show = (d: ByIndex) => setEmojis((was) => {
      const now = at(d, index)
      return was.join() === now.join() ? was : now
    })
    show(chats.get(chat)?.data ?? {})
    return subscribe(chat, show)
  }, [chat, index])
  return chat ? emojis : NONE
}

export interface ReactTarget {
  chat: string
  index: number
  notify?: string
  at?: string
  text?: string
}

export function reactTargetOf(message: HTMLElement): ReactTarget | null {
  const d = message.dataset
  const index = Number(message.closest<HTMLElement>('[data-index]')?.dataset.index)
  if (!d.chat || !Number.isInteger(index) || coldBlocked(d)) return null
  return { chat: d.chat, index, notify: d.origin || undefined, at: d.at || undefined, text: d.markdown }
}

export async function toggleReaction(t: ReactTarget, emoji: string): Promise<void> {
  let c = chats.get(t.chat)
  if (!c) chats.set(t.chat, (c = { data: {}, listeners: new Set() }))
  const had = c.data[t.index]?.includes(emoji)
  const optimistic = had ? c.data[t.index].filter((e) => e !== emoji) : [...(c.data[t.index] ?? []), emoji]
  c.data = { ...c.data, [t.index]: optimistic }
  for (const l of c.listeners) l(c.data)
  try {
    const emojis = (await window.neurath.call('reactions.toggle', { ...t, emoji })) as string[]
    c.data = { ...c.data, [t.index]: emojis }
    for (const l of c.listeners) l(c.data)
  } catch (e) {
    menuError(`Reaction not saved: ${e instanceof Error ? e.message : String(e)}`)
    void refresh(t.chat, true)
  }
}
