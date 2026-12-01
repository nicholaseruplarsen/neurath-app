import { useSyncExternalStore } from 'react'
import { TICKET_COLUMNS, type TicketColumn, type TicketView } from '../../../shared/tickets'

export interface TicketSelection {
  coordinator: string | null
  ids: ReadonlySet<string>
  mode: boolean
  anchor: string | null
}

let state: TicketSelection = { coordinator: null, ids: new Set(), mode: false, anchor: null }
const subs = new Set<() => void>()

function set(next: Partial<TicketSelection>): void {
  state = { ...state, ...next }
  for (const s of subs) s()
}

const subscribe = (s: () => void) => {
  subs.add(s)
  return () => subs.delete(s)
}

export function useTicketSelection(coordinator: string): TicketSelection {
  const s = useSyncExternalStore(subscribe, () => state)
  return s.coordinator === coordinator ? s : { coordinator, ids: new Set(), mode: s.mode, anchor: null }
}

export const selectionNow = (): TicketSelection => state

export function selectTickets(coordinator: string, ids: Iterable<string>, anchor: string | null = state.anchor): void {
  set({ coordinator, ids: new Set(ids), anchor })
}

export function clearTicketSelection(): void {
  set({ ids: new Set(), anchor: null, mode: false })
}

export function setSelectMode(on: boolean): void {
  set(on ? { mode: true } : { mode: false, ids: new Set(), anchor: null })
}

export function boardOrder(shown: Record<TicketColumn, TicketView[]>): TicketView[] {
  return TICKET_COLUMNS.flatMap((c) => shown[c])
}

export function pickTicket(coordinator: string, t: TicketView, e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }, order: TicketView[]): boolean {
  const s = state.coordinator === coordinator ? state : { ...state, ids: new Set<string>(), anchor: null }
  const ids = new Set(s.ids)
  if (e.shiftKey && s.anchor) {
    const a = order.findIndex((x) => x.id === s.anchor)
    const b = order.findIndex((x) => x.id === t.id)
    if (a >= 0 && b >= 0) {
      for (const x of order.slice(Math.min(a, b), Math.max(a, b) + 1)) ids.add(x.id)
      set({ coordinator, ids })
      return true
    }
  }
  if (e.metaKey || e.ctrlKey || e.shiftKey || s.mode || s.ids.size) {
    if (ids.has(t.id)) ids.delete(t.id)
    else ids.add(t.id)
    set({ coordinator, ids, anchor: t.id })
    return true
  }
  return false
}

const boards: string[] = []

export function showingBoard(coordinator: string): () => void {
  boards.push(coordinator)
  return () => void boards.splice(boards.lastIndexOf(coordinator), 1)
}

export function selectFromAction(ids: unknown, mode: unknown): { board: string; selected: string[]; mode: boolean } {
  const board = boards[boards.length - 1]
  if (!board) throw new Error('No ticket board is shown: ui.openView board shows it')
  if (ids !== null && ids !== undefined && !(Array.isArray(ids) && ids.every((x) => typeof x === 'string'))) throw new Error('ids is a list of ticket ids, or null to clear')
  const list = Array.isArray(ids) ? (ids as string[]).map((x) => (/^\d+$/.test(x) ? `T-${x}` : x.toUpperCase())) : []
  if (typeof mode === 'boolean') setSelectMode(mode)
  if (ids === null || ids === undefined) {
    if (mode !== true) clearTicketSelection()
  } else selectTickets(board, list, list[list.length - 1] ?? null)
  return { board, selected: [...selectionNow().ids], mode: selectionNow().mode }
}
