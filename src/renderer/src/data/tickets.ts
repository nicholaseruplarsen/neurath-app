import type { TicketColumn, TicketView } from '../../../shared/tickets'
import { useMemo, useRef } from 'react'
import { backendPoll, usePolled } from './polled'

export function useTickets(coordinator: string | null) {
  return usePolled<TicketView[]>(`tickets.list:${coordinator ?? ''}`, coordinator ? backendPoll<TicketView[]>('tickets.list', coordinator) : () => Promise.resolve([]), 2000)
}

export function useFreshTickets(coordinator: string, tickets: TicketView[] | null): Set<string> {
  const seen = useRef<{ coordinator: string; keys: Set<string> } | null>(null)
  return useMemo(() => {
    if (!tickets) return new Set<string>()
    const keys = tickets.map((t) => `${t.id}:${t.column}`)
    const fresh = new Set<string>()
    if (seen.current?.coordinator === coordinator) for (const k of keys) if (!seen.current.keys.has(k)) fresh.add(k)
    seen.current = { coordinator, keys: new Set(keys) }
    return fresh
  }, [coordinator, tickets])
}

export const BOARD_OPEN_KEY = 'harness.board.open'
export const BOARD_HEIGHT_KEY = 'harness.board.height'
export const DONE_SHOWN = 6

export function inColumn(tickets: TicketView[], column: TicketColumn): TicketView[] {
  return tickets.filter((t) => t.column === column).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function ticketStatus(t: TicketView): string {
  switch (t.state) {
    case 'running':
      return 'Working'
    case 'needs_you':
      return 'Asked you'
    case 'failed':
      return 'Failed'
    case 'waiting':
      return 'Idle'
    case 'paused':
      return 'Paused for sleep'
    case 'closed':
      return 'Closed'
  }
  return t.by === 'you' ? 'Added by you' : t.by === 'agent' ? 'Added by a task' : 'Added by the coordinator'
}

export const dragType = 'application/x-neurath-ticket'
