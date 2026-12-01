import { loadPersistent } from './persist'
import { warm } from './polled'
import type { HistoryFilter, HistoryKind, HistoryPage } from '../../../shared/history'

export const HISTORY_WHO_KEY = 'history.who'
export const HISTORY_KIND_KEY = 'history.kind'
export const HISTORY_QUERY_KEY = 'history.query'
export const HISTORY_PAGE = 100

export const historyKey = (who: HistoryFilter, kind: HistoryKind | '', q: string, limit: number) => `history.read:${who}:${kind}:${q}:${limit}`

export const loadHistory = (who: HistoryFilter, kind: HistoryKind | '', q: string, limit: number) => () =>
  window.neurath.call<HistoryPage>('history.read', { who, kind: kind || null, q, limit })

export function warmHistory(): void {
  void window.neurath.call('history.warm').catch(() => undefined)
  const who = loadPersistent<HistoryFilter>(HISTORY_WHO_KEY, 'both')
  const kind = loadPersistent<HistoryKind | ''>(HISTORY_KIND_KEY, '')
  const q = loadPersistent(HISTORY_QUERY_KEY, '').trim()
  void warm(historyKey(who, kind, q, HISTORY_PAGE), loadHistory(who, kind, q, HISTORY_PAGE))
}
