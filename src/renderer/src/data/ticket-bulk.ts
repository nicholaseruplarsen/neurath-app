import type { MenuItem } from './menu'
import { clearTicketSelection, selectTickets } from './ticket-select'
import { COLUMN_LABEL, TICKET_COLUMNS, type TicketColumn, type TicketView } from '../../../shared/tickets'

export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

export interface BulkDone {
  removed?: string[]
  note?: string
}

export async function removeMany(coordinator: string, tickets: TicketView[]): Promise<BulkDone> {
  const busy = tickets.filter((t) => t.state === 'running')
  const go = tickets.filter((t) => t.state !== 'running')
  if (!go.length) return { note: busy.length ? `${plural(busy.length, 'ticket')} with a working task stay until its turn ends` : undefined }
  const r = await window.neurath.call<{ removed: string[] }>('tickets.remove', coordinator, go.map((t) => t.id))
  return { removed: r.removed, ...(busy.length ? { note: `${plural(busy.length, 'ticket')} with a working task stayed` } : {}) }
}

export async function moveMany(coordinator: string, tickets: TicketView[], column: TicketColumn): Promise<BulkDone> {
  const stuck = column === 'todo' ? [] : tickets.filter((t) => !t.chat)
  const go = tickets.filter((t) => t.column !== column && !stuck.includes(t))
  if (go.length) await window.neurath.call('tickets.update', coordinator, go.map((t) => t.id), { column })
  return stuck.length ? { note: `${plural(stuck.length, 'ticket')} with no chat stayed in To do` } : {}
}

export const restoreMany = (coordinator: string, ids: string[]) => window.neurath.call('tickets.restore', coordinator, ids)

export function bulkMenu(o: {
  coordinator: string
  card: TicketView | null
  column: TicketColumn | null
  selected: TicketView[]
  columnTickets: TicketView[]
  onOpen: (t: TicketView) => void
  run: (p: () => Promise<BulkDone | void>) => void
  onAdd: () => void
}): MenuItem[] {
  const { coordinator, card, column, selected, run } = o
  const items: MenuItem[] = []
  const rule = () => items.length > 0
  if (card?.chat && selected.length <= 1) items.push({ label: 'Open its chat', key: 'o', run: () => o.onOpen(card) })
  if (selected.length) {
    const many = selected.length > 1 ? ` ${selected.length} tickets` : ''
    items.push({
      label: `Move${many} to`,
      key: 'm',
      separator: rule(),
      items: TICKET_COLUMNS.map((c) => ({
        label: COLUMN_LABEL[c],
        disabled: selected.every((t) => t.column === c) ? 'They are there already' : c !== 'todo' && selected.every((t) => !t.chat) ? 'No chat on them yet, so they stay in To do' : undefined,
        run: () => run(() => moveMany(coordinator, selected, c))
      }))
    })
    items.push({
      label: `Remove${many}`,
      key: 'r',
      danger: true,
      disabled: selected.every((t) => t.state === 'running') ? 'Wait for its turn to end' : undefined,
      run: () => run(() => removeMany(coordinator, selected))
    })
  }
  if (column) {
    items.push({ label: `Select all in ${COLUMN_LABEL[column]}`, key: 'a', separator: rule(), disabled: o.columnTickets.length ? undefined : 'The column is empty', run: () => selectTickets(coordinator, o.columnTickets.map((t) => t.id)) })
    if (column === 'done') items.push({ label: 'Clear Done', danger: true, disabled: o.columnTickets.length ? undefined : 'Nothing done yet', run: () => run(() => removeMany(coordinator, o.columnTickets)) })
    if (column === 'todo') items.push({ label: 'Add tickets…', key: 'n', run: o.onAdd })
  }
  if (selected.length) items.push({ label: 'Clear selection', key: 'c', run: clearTicketSelection })
  return items
}

