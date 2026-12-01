import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { bundleParts, closeClipped, envelope, withoutInjected } from '../../../shared/envelope'
import type { SessionItem } from '../../../shared/sessions'
import { findTargetPane } from './find'
import { loadPersistent, updatePersistent, usePersistentState } from './persist'
import { splitTerminalContext } from './terminal-context'
import { wakeMessage } from './thread-messages'
import type { ChatRow } from './chat-rows'
import type { Drawn } from './drawn'
import { holdBy } from './scroll'

export const MINE_KEY = 'chat.mine'
export type ChatFilter = 'all' | 'mine'
export const CHAT_FILTER_SHORTCUT = '⇧⌘U'

export function setChatFilter(chat: string, mode: ChatFilter): void {
  updatePersistent<Record<string, boolean>>(MINE_KEY, {}, (cur) => {
    const next = { ...cur }
    if (mode === 'mine') next[chat] = true
    else delete next[chat]
    return next
  })
}

export const chatFilterOf = (chat: string): ChatFilter => (loadPersistent<Record<string, boolean>>(MINE_KEY, {})[chat] ? 'mine' : 'all')

export const targetChat = (): string | null => (findTargetPane() as HTMLElement | null)?.dataset.filterChat ?? null

const typedById = new Map<string, { len: number; typed: boolean }>()

export function typedByOwner(item: SessionItem): boolean {
  if (item.kind !== 'message' || item.role !== 'user') return false
  if (!item.id) return typedNow(item)
  const kept = typedById.get(item.id)
  if (kept && kept.len === item.text.length) return kept.typed
  const typed = typedNow(item)
  if (typedById.size >= 4000) typedById.delete(typedById.keys().next().value as string)
  typedById.set(item.id, { len: item.text.length, typed })
  return typed
}

function typedNow(item: SessionItem): boolean {
  if (item.kind !== 'message' || item.role !== 'user') return false
  const shown = withoutInjected(splitTerminalContext(item.text).text)
  const text = 'clipped' in item && item.clipped ? closeClipped(shown) : shown
  if (!text && !item.attachments?.length) return false
  const wake = wakeMessage(text)
  if (wake) return wake.from === 'human'
  const parts = bundleParts(text)
  if (parts) return parts.some((p) => !envelope(p) && typedNow({ ...item, text: p }))
  if (envelope(text)) return false
  if (/^<[a-z][\w-]*[\s>]/.test(text) || /^This session is being continued from a previous conversation/.test(text) || /^\[Request interrupted/.test(text)) return false
  return true
}

const isReply = (r: ChatRow) => r.item.kind === 'message' && r.item.role === 'assistant' && (r.key === 'live-text' || r.item.text.trim().length > 0)
const isUser = (r: ChatRow) => r.item.kind === 'message' && r.item.role === 'user' && !r.live

export function mineRows(rows: ChatRow[]): ChatRow[] {
  const out: ChatRow[] = []
  let open = false
  let reply: ChatRow | null = null
  const close = () => {
    if (open && reply) out.push(reply)
    open = false
    reply = null
  }
  for (const r of rows) {
    if (isUser(r)) {
      close()
      if (typedByOwner(r.item)) {
        out.push(r)
        open = true
      }
      continue
    }
    if (open && isReply(r) && !(reply?.key === 'live-text')) reply = r
  }
  close()
  return out
}

const rowIndex = (el: Element) => Number((el as HTMLElement).dataset.index)

export function useChatFilter(chat: string | null, box: RefObject<HTMLDivElement | null>, drawn: Drawn, pinned: { current: boolean }, shownIn: (mode: ChatFilter) => Set<number>) {
  const [flags] = usePersistentState<Record<string, boolean>>(MINE_KEY, {})
  const mode: ChatFilter = chat && flags[chat] ? 'mine' : 'all'
  const anchor = useRef<{ index: number; y: number } | 'bottom' | null>(null)
  const show = useRef<number | null>(null)
  const shownRef = useRef(shownIn)
  shownRef.current = shownIn

  const setMode = useCallback(
    (to: ChatFilter) => {
      if (!chat || to === mode) return
      const el = box.current
      const shown = shownRef.current(to)
      anchor.current = null
      if (el && (pinned.current || el.scrollHeight - el.scrollTop - el.clientHeight < 4)) anchor.current = 'bottom'
      else if (el) {
        const top = el.getBoundingClientRect().top
        const first = [...el.querySelectorAll('[data-index]')].find((r) => r.getBoundingClientRect().bottom > top && Number.isFinite(rowIndex(r)))
        if (first) {
          const at = rowIndex(first)
          let best: number | null = null
          for (const i of shown) if (best === null || Math.abs(i - at) < Math.abs(best - at) || (Math.abs(i - at) === Math.abs(best - at) && i < best)) best = i
          if (best !== null) anchor.current = { index: best, y: best === at ? first.getBoundingClientRect().top - top : 0 }
        }
      }
      setChatFilter(chat, to)
    },
    [chat, mode]
  )

  const reveal = useCallback(
    (index: number) => {
      if (mode !== 'mine' || !chat || shownRef.current('mine').has(index)) return false
      show.current = index
      anchor.current = null
      setChatFilter(chat, 'all')
      return true
    },
    [chat, mode]
  )

  useLayoutEffect(() => {
    const el = box.current
    const want = anchor.current
    const jump = show.current
    anchor.current = null
    show.current = null
    if (jump !== null) {
      let tries = 0
      let frame = 0
      const draw = () => {
        if (el?.querySelector(`[data-index="${jump}"]`) || ++tries > 60) return
        drawn.showAround(jump)
        frame = requestAnimationFrame(draw)
      }
      draw()
      return () => cancelAnimationFrame(frame)
    }
    if (!el || !want) return
    if (want === 'bottom') drawn.toLatest()
    else drawn.showAround(want.index)
    let frames = 0
    let frame = 0
    let held = 0
    const stop = () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('wheel', stop)
      el.removeEventListener('pointerdown', stop)
    }
    const place = () => {
      const row = want === 'bottom' ? null : el.querySelector<HTMLElement>(`[data-index="${want.index}"]`)
      if (want === 'bottom') {
        pinned.current = true
        if (!drawn.list.pos.tail) drawn.toLatest()
        const delta = el.scrollHeight - el.clientHeight - el.scrollTop
        if (delta >= 1) {
          el.scrollTop = el.scrollHeight
          held = 0
        } else held++
      } else if (row) {
        pinned.current = false
        const delta = row.getBoundingClientRect().top - el.getBoundingClientRect().top - want.y
        if (Math.abs(delta) >= 1) {
          holdBy(el, delta)
          held = 0
        } else held++
      } else drawn.showAround(want.index)
      if (++frames < 60 && held < 8) frame = requestAnimationFrame(place)
      else stop()
    }
    el.addEventListener('wheel', stop, { passive: true })
    el.addEventListener('pointerdown', stop)
    place()
    return stop
  }, [mode])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'u')) return
      const pane = box.current?.closest('[data-find-pane]')
      if (!pane || findTargetPane() !== pane) return
      e.preventDefault()
      setMode(mode === 'mine' ? 'all' : 'mine')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setMode, mode])

  return { mode, setMode, reveal }
}
