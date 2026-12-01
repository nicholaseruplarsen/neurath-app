import { useEffect, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import { AgentTag } from '@/components/AgentAvatar'
import { Icon } from '@/components/icons'
import { ContextMenu } from '@/components/ContextMenu'
import { MultiAdd, SelectionBar } from '@/components/TicketBulk'
import { bulkMenu, removeMany, restoreMany, type BulkDone } from '@/data/ticket-bulk'
import { boardOrder, clearTicketSelection, pickTicket, selectTickets, setSelectMode, showingBoard, useTicketSelection } from '@/data/ticket-select'
import { usePersistentState } from '@/data/persist'
import { BOARD_HEIGHT_KEY, BOARD_OPEN_KEY, DONE_SHOWN, dragType, inColumn, ticketStatus, useFreshTickets, useTickets } from '@/data/tickets'
import { AGENTLESS_HINT, COLUMN_LABEL, TICKET_COLUMNS, type TicketColumn, type TicketView } from '../../../shared/tickets'
import { plainError } from '@/data/floating-chat'
import { WslStrip } from '@/components/WslStrip'

type Keys = { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }

export function TicketBoard({ coordinator, onOpen, picked, switcher, fill }: { coordinator: string; onOpen: (t: TicketView) => void; picked?: string | null; switcher?: ReactNode; fill?: boolean }) {
  const { value, reload } = useTickets(coordinator)
  const [openChoice, setOpen] = usePersistentState(BOARD_OPEN_KEY, true)
  const open = fill || openChoice
  const [height, setHeight] = usePersistentState(BOARD_HEIGHT_KEY, 300)
  const [layout, setLayout] = usePersistentState<'grid' | 'stacked'>('board.layout', 'grid')
  const [opening, setOpening] = useState(false)
  const [adding, setAdding] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number; card: TicketView | null; column: TicketColumn | null } | null>(null)
  const [undo, setUndo] = useState<string[] | null>(null)
  const sel = useTicketSelection(coordinator)
  const [over, setOver] = useState<TicketColumn | null>(null)
  const [allDone, setAllDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<Record<string, string>>({})
  const [dragging, setDragging] = useState<TicketView | null>(null)
  const stuck = (column: TicketColumn) => !!dragging && !dragging.chat && column !== 'todo'
  const tickets = (value ?? []).flatMap((t) => (pending[t.id] === 'gone' ? [] : pending[t.id] ? [{ ...t, column: 'done' as const, state: 'closed', updatedAt: pending[t.id] }] : [t]))
  const fresh = useFreshTickets(coordinator, value)
  useEffect(() => showingBoard(coordinator), [coordinator])

  const act = (p: Promise<unknown>) =>
    p.then(
      () => {
        setError(null)
        return reload()
      },
      (e) => setError(plainError(e))
    )
  const add = (titles: string[]) => {
    void act(window.neurath.call('tickets.create', coordinator, titles.length === 1 ? { title: titles[0], column: 'todo' } : titles.map((title) => ({ title, column: 'todo' }))))
  }
  const shownIn = Object.fromEntries(TICKET_COLUMNS.map((c) => {
    const all = inColumn(tickets, c)
    return [c, c === 'done' && !allDone ? all.slice(0, DONE_SHOWN) : all]
  })) as Record<TicketColumn, TicketView[]>
  const order = boardOrder(shownIn)
  const selected = tickets.filter((t) => sel.ids.has(t.id))
  const bulk = (p: () => Promise<BulkDone | void>) => {
    void p().then(
      (r) => {
        clearTicketSelection()
        setError(r?.note ?? null)
        if (r?.removed?.length) setUndo(r.removed)
        return reload()
      },
      (e) => setError(plainError(e))
    )
  }
  useEffect(() => {
    if (!undo) return
    const t = setTimeout(() => setUndo(null), 8000)
    return () => clearTimeout(t)
  }, [undo])
  useEffect(() => {
    if (!sel.ids.size && !sel.mode) return
    const esc = (e: globalThis.KeyboardEvent) => {
      const at = document.activeElement
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.menu') || (at && at !== document.body && !at.closest('.board'))) return
      clearTicketSelection()
    }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [sel.ids.size, sel.mode])
  const columnKeys = (column: TicketColumn) => (e: KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey
    if (mod && e.key.toLowerCase() === 'a' && !(e.target as HTMLElement).closest('input, textarea')) {
      e.preventDefault()
      return selectTickets(coordinator, shownIn[column].map((t) => t.id))
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && selected.length && !(e.target as HTMLElement).closest('input, textarea')) {
      e.preventDefault()
      return bulk(() => removeMany(coordinator, selected))
    }
    const card = (e.target as HTMLElement).closest<HTMLElement>('.board-card')
    if (!card || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const list = shownIn[column]
    const i = list.findIndex((t) => t.id === card.dataset.id)
    let next: TicketView | undefined
    if (e.key === 'ArrowUp') next = list[Math.max(0, i - 1)]
    else if (e.key === 'ArrowDown') next = list[Math.min(list.length - 1, i + 1)]
    else if (e.key === 'Home') next = list[0]
    else if (e.key === 'End') next = list[list.length - 1]
    else {
      const step = e.key === 'ArrowLeft' ? -1 : 1
      for (let c = TICKET_COLUMNS.indexOf(column) + step; c >= 0 && c < TICKET_COLUMNS.length && !next; c += step) next = shownIn[TICKET_COLUMNS[c]][Math.min(i, shownIn[TICKET_COLUMNS[c]].length - 1)]
    }
    if (!next) return
    if (e.shiftKey) pickTicket(coordinator, next, { metaKey: false, ctrlKey: false, shiftKey: true }, order)
    document.querySelector<HTMLElement>(`.board-card[data-id="${next.id}"]`)?.focus()
  }
  const onCard = (t: TicketView, e: Keys) => {
    if (pickTicket(coordinator, t, e, order)) return
    selectTickets(coordinator, [], t.id)
    if (t.chat) onOpen(t)
  }
  const drop = (column: TicketColumn) => (e: DragEvent) => {
    e.preventDefault()
    setOver(null)
    const id = e.dataTransfer.getData(dragType)
    const t = tickets.find((x) => x.id === id)
    setDragging(null)
    if (t && !t.chat && column !== 'todo') return setError(AGENTLESS_HINT)
    if (t && t.column !== column) void act(window.neurath.call('tickets.update', coordinator, id, { column }))
  }
  const remove = (t: TicketView) => {
    const close = !!t.state && t.state !== 'closed'
    setPending((p) => ({ ...p, [t.id]: close ? new Date().toISOString() : 'gone' }))
    const settle = () =>
      setPending((p) => {
        const { [t.id]: _, ...rest } = p
        return rest
      })
    void act(close ? window.neurath.call('coordinator.close', coordinator, t.chat) : window.neurath.call('tickets.remove', coordinator, t.id)).finally(settle)
  }


  return (
    <section className="board" data-open={open} data-fill={fill || undefined} data-layout={fill ? layout : undefined} style={open && !fill ? { height } : undefined} aria-label="Ticket board">
      <header className="board-head drag">
        {fill ? <span className="board-label">Board</span> : <button type="button" className="board-toggle" aria-expanded={open} aria-label={open ? 'Collapse the board' : 'Show the board'} onClick={() => (setOpening(!open), setOpen(!open))} title={open ? 'Collapse the board, so the chat gets the full height' : 'Show the board'}>
          <Icon name="chevronDown" size={12} />
        </button>}
        {error && (
          <span className="board-error" role="alert" title={error}>
            {error}
          </span>
        )}
        {switcher && <WslStrip />}
        {open && (
          <button type="button" className="board-select" data-action="ui.selectTickets" aria-pressed={sel.mode} onClick={() => setSelectMode(!sel.mode)} title={sel.mode ? 'Stop selecting (Esc)' : 'Select tickets to move or remove several at once (or ⌘-click, Shift-click, ⌘A in a column)'}>
            <Icon name="checks" size={12} />
            Select
          </button>
        )}
        {fill && (
          <button type="button" className="board-select" data-action="ui.set" aria-pressed={layout === 'grid'} onClick={() => setLayout(layout === 'grid' ? 'stacked' : 'grid')} title={layout === 'grid' ? 'Show the columns stacked in one list' : 'Show the columns as a 2×2 grid, each scrolling on its own'}>
            <Icon name={layout === 'grid' ? 'list' : 'grid'} size={12} />
            {layout === 'grid' ? 'Stacked' : 'Grid'}
          </button>
        )}
        {switcher}
      </header>
      {open && <SelectionBar coordinator={coordinator} sel={sel} selected={selected} undo={undo} onRun={bulk} onUndo={() => (setUndo(null), void act(restoreMany(coordinator, undo ?? [])))} />}
      <ContextMenu
        at={menu}
        onClose={() => setMenu(null)}
        label="Ticket actions"
        items={
          menu
            ? bulkMenu({ coordinator, card: menu.card, column: menu.column, selected, columnTickets: menu.column ? inColumn(tickets, menu.column) : [], onOpen, run: bulk, onAdd: () => setAdding(true) })
            : []
        }
      />
      {open && (
        <div className={`board-cols${opening ? ' is-opening' : ''}`}>
          {TICKET_COLUMNS.map((column) => {
            const all = inColumn(tickets, column)
            const shown = shownIn[column]
            return (
              <div
                key={column}
                className={`board-col${over === column ? ' is-over' : ''}`}
                data-column={column}
                data-refuses={stuck(column) || undefined}
                onKeyDown={columnKeys(column)}
                onContextMenu={(e) => {
                  if ((e.target as HTMLElement).closest('input, textarea, a')) return
                  e.preventDefault()
                  const id = (e.target as HTMLElement).closest<HTMLElement>('.board-card')?.dataset.id
                  const card = tickets.find((t) => t.id === id) ?? null
                  if (card && !sel.ids.has(card.id)) selectTickets(coordinator, [card.id], card.id)
                  setMenu({ x: e.clientX, y: e.clientY, card, column })
                }}
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes(dragType)) return
                  if (stuck(column)) {
                    e.dataTransfer.dropEffect = 'none'
                    setError(AGENTLESS_HINT)
                    return setOver(null)
                  }
                  e.preventDefault()
                  setOver(column)
                }}
                onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(null)}
                onDrop={drop(column)}
              >
                <div className="board-col-head">
                  <span>{COLUMN_LABEL[column]}</span>
                  <span className="board-count">{all.length}</span>
                  {column === 'todo' && (
                    <button type="button" className="icon-btn board-add" data-action="local" aria-label="Add tickets" title="Add tickets: one per line" onClick={() => setAdding(true)}>
                      <Icon name="plus" size={13} />
                    </button>
                  )}
                  {column === 'done' && (
                    <button
                      type="button"
                      className="board-clear"
                      aria-label="Clear Done"
                      disabled={!all.length}
                      title={all.length ? `Remove all ${all.length} Done tickets (undo here or from History); their tasks stay as they are` : 'Nothing done yet'}
                      onClick={() => bulk(() => removeMany(coordinator, all))}
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="board-cards">
                  {column === 'todo' && adding && <MultiAdd onAdd={(titles) => (setAdding(false), add(titles))} onClose={() => setAdding(false)} />}
                  {shown.map((t) => (
                    <Card
                      key={t.id}
                      ticket={t}
                      fresh={fresh.has(`${t.id}:${t.column}`)}
                      picked={!!t.chat && t.chat === picked}
                      selected={sel.ids.has(t.id)}
                      selecting={sel.mode || sel.ids.size > 0}
                      onPick={onCard}
                      onRemove={remove}
                      onDrag={(on) => {
                        setDragging(on ? t : null)
                        if (!on && !t.chat) setTimeout(() => setError((e) => (e === AGENTLESS_HINT ? null : e)), 3000)
                      }}
                    />
                  ))}
                  {!all.length && !(column === 'todo' && adding) && <p className="board-empty">{column === 'todo' ? 'Nothing waiting' : column === 'doing' ? 'No task working' : column === 'needs_you' ? 'Nothing for you' : 'Nothing done yet'}</p>}
                  {all.length > shown.length && (
                    <button type="button" className="board-more" onClick={() => setAllDone(true)}>
                      {all.length - shown.length} more
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
      {open && !fill && (
        <div
          className="board-resize"
          onPointerDown={(e) => {
            e.preventDefault()
            const y0 = e.clientY
            const h0 = height
            const move = (m: PointerEvent) => setHeight(Math.max(140, Math.min(window.innerHeight - 260, h0 + m.clientY - y0)))
            const up = () => {
              window.removeEventListener('pointermove', move)
              window.removeEventListener('pointerup', up)
              document.body.classList.remove('is-resizing', 'is-resizing-rows')
            }
            document.body.classList.add('is-resizing', 'is-resizing-rows')
            window.addEventListener('pointermove', move)
            window.addEventListener('pointerup', up)
          }}
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize the board"
        />
      )}
    </section>
  )
}

function Card({ ticket: t, fresh, picked, selected, selecting, onPick, onRemove, onDrag }: { ticket: TicketView; fresh: boolean; picked: boolean; selected: boolean; selecting: boolean; onPick: (t: TicketView, e: Keys) => void; onRemove: (t: TicketView) => void; onDrag: (on: boolean) => void }) {
  const task = t.state !== null
  const live = task && t.state !== 'closed'
  const openable = !!t.chat
  return (
    <div
      className={`board-card${fresh ? ' is-new' : ''}${picked ? ' is-picked' : ''}${selected ? ' is-selected' : ''}`}
      data-state={t.state ?? 'none'}
      data-column={t.column}
      data-id={t.id}
      data-selecting={selecting || undefined}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(dragType, t.id)
        e.dataTransfer.effectAllowed = 'move'
        onDrag(true)
      }}
      onDragEnd={() => onDrag(false)}
      role="button"
      aria-pressed={selecting ? selected : openable ? picked : undefined}
      tabIndex={0}
      title={`${t.id} · ${t.title}${t.note ? `\n\n${t.note}` : ''}${selecting ? '\n\nClick to select or deselect' : openable ? (picked ? '\n\nClose its chat' : '\n\nOpen its chat under the side pane') : '\n\nNo chat works on this yet, so it stays in To do'}\n⌘-click or Shift-click to select several`}
      onClick={(e) => onPick(t, e)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === ' ' && !selecting) {
          e.preventDefault()
          onPick(t, { ...e, metaKey: true })
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onPick(t, e)
        }
      }}
    >
      <div className="board-card-head">
        <div className="board-card-title">{t.title}</div>
        <span className="board-card-id">{t.id}</span>
      </div>
      <div className="board-card-meta">
        <span className="board-dot" aria-hidden />
        <AgentTag id={t.chat} />
        <span className="board-card-state" title={ticketStatus(t)}>{ticketStatus(t)}</span>
        {t.chatTitle && t.chatTitle !== t.title && (
          <span className="board-card-chat" title={`Chat: ${t.chatTitle}`}>
            <Icon name="chat" size={11} />
            {t.chatTitle}
          </span>
        )}
        {t.pr &&
          (t.pr.url ? (
            <a className="board-pr" href={t.pr.url} target="_blank" rel="noreferrer" title={`Open #${t.pr.number} on GitHub`} onClick={(e) => e.stopPropagation()}>
              #{t.pr.number}
            </a>
          ) : (
            <span className="board-pr">#{t.pr.number}</span>
          ))}
      </div>
      <button
        type="button"
        className="icon-btn board-card-remove"
        aria-label={live ? `Close ${t.title}` : `Remove ${t.title}`}
        title={!live ? 'Remove this ticket from the board' : t.state === 'running' ? 'Wait for its turn to end before closing its task' : 'Close its task and archive its chat'}
        disabled={t.state === 'running'}
        onClick={(e) => {
          e.stopPropagation()
          onRemove(t)
        }}
      >
        <Icon name="close" size={11} />
      </button>
    </div>
  )
}
