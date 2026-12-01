import { useRef } from 'react'
import { usePersistentState } from '@/data/persist'
import { currentCentre, useAgentView } from '@/data/agent-view'
import { mountingChat } from '@/data/chat-open'
import { SHOWN_ITEMS } from '@/data/transcript'

export function useChatWindow(fixed?: string) {
  const warmed = useRef<string | null>(null)
  warmed.current = mountingChat(warmed.current, fixed, currentCentre())
  const [shown, setShown] = usePersistentState<{ id: string | null; limit: number; span?: number }>(fixed ? `chat.window:${fixed}` : 'harness.window', { id: null, limit: SHOWN_ITEMS })
  const [view, setStatus, reload, offline, clearView] = useAgentView(shown.limit, fixed, shown.span)
  const limit = !view || shown.id === null || shown.id === view.status.sessionId ? shown.limit : SHOWN_ITEMS
  const setLimit = (n: number, span?: number) => setShown({ id: view?.status.sessionId ?? null, limit: n, ...(span ? { span } : {}) })
  const gapItem = view?.items.find((i) => i.kind === 'event' && !!i.gap)
  const gap = gapItem?.kind === 'event' ? gapItem.gap : undefined
  const inGap = (index: number) => !!gap && index >= gap.from && index < gap.to
  const loadedTotal = view ? view.omitted + view.items.length + (gap ? gap.to - gap.from - 1 : 0) : 0
  const fillGapTo = (index: number) => {
    if (!view) return
    const next = loadedTotal - Math.max(0, index - SHOWN_ITEMS / 2)
    if (next !== limit || shown.span !== SHOWN_ITEMS) setLimit(next, SHOWN_ITEMS)
  }
  const reach = (index: number, total?: number, pad = 10) => {
    if (!view) return
    if (inGap(index)) return fillGapTo(index)
    const next = Math.max(Math.max(total ?? 0, loadedTotal) - index + pad, index < view.omitted ? SHOWN_ITEMS + 1 : 0)
    if (next > limit) setLimit(next, SHOWN_ITEMS)
  }
  const loadNext = () => (gap ? fillGapTo(gap.from + SHOWN_ITEMS / 2) : undefined)
  const loadEarlier = () => setLimit(limit + SHOWN_ITEMS, SHOWN_ITEMS)
  return { view, setStatus, reload, offline, clearView, limit, reach, loadNext, loadEarlier }
}
