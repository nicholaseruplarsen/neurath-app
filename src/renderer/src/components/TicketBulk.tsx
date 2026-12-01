import { useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/icons'
import { moveMany, plural, removeMany, type BulkDone } from '@/data/ticket-bulk'
import { setSelectMode, type TicketSelection } from '@/data/ticket-select'
import { COLUMN_LABEL, TICKET_COLUMNS, type TicketView } from '../../../shared/tickets'

export function SelectionBar({ coordinator, sel, selected, undo, onRun, onUndo }: { coordinator: string; sel: TicketSelection; selected: TicketView[]; undo: string[] | null; onRun: (p: () => Promise<BulkDone | void>) => void; onUndo: () => void }) {
  const [moving, setMoving] = useState(false)
  if (undo && !selected.length)
    return (
      <div className="board-bulk" role="status">
        <span className="board-bulk-count">Removed {plural(undo.length, 'ticket')}</span>
        <button type="button" className="board-bulk-btn" onClick={onUndo} title="Bring them back (also in History)">
          Undo
        </button>
      </div>
    )
  if (!sel.mode && !selected.length) return null
  return (
    <div className="board-bulk" role="toolbar" aria-label="Selected tickets">
      <span className="board-bulk-count">{selected.length ? `${selected.length} selected` : 'Click tickets to select them'}</span>
      {moving ? (
        TICKET_COLUMNS.map((c) => (
          <button
            key={c}
            type="button"
            className="board-bulk-btn"
            autoFocus={c === 'todo'}
            disabled={selected.every((t) => t.column === c) || (c !== 'todo' && selected.every((t) => !t.chat))}
            title={selected.every((t) => t.column === c) ? 'They are there already' : c !== 'todo' && selected.every((t) => !t.chat) ? 'No chat on them yet, so they stay in To do' : `Move to ${COLUMN_LABEL[c]}`}
            onClick={() => (setMoving(false), onRun(() => moveMany(coordinator, selected, c)))}
            onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setMoving(false))}
          >
            {COLUMN_LABEL[c]}
          </button>
        ))
      ) : (
        <>
          <button type="button" className="board-bulk-btn" data-action="local" disabled={!selected.length} title={selected.length ? 'Move the selected tickets to another column' : 'Select tickets first'} onClick={() => setMoving(true)}>
            Move to…
          </button>
          <button
            type="button"
            className="board-bulk-btn is-danger"
            disabled={!selected.length || selected.every((t) => t.state === 'running')}
            title={!selected.length ? 'Select tickets first' : selected.every((t) => t.state === 'running') ? 'Wait for their turns to end' : 'Remove the selected tickets (⌫; undo here or from History). Their tasks stay open'}
            onClick={() => onRun(() => removeMany(coordinator, selected))}
          >
            <Icon name="trash" size={12} />
            Remove
          </button>
        </>
      )}
      <button type="button" className="board-bulk-btn" title="Clear the selection (Esc)" onClick={() => (setMoving(false), setSelectMode(false))}>
        Clear
      </button>
    </div>
  )
}

export function MultiAdd({ onAdd, onClose }: { onAdd: (titles: string[]) => void; onClose: () => void }) {
  const [draft, setDraft] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  const lines = draft.split('\n').map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean)
  useEffect(() => ref.current?.focus(), [])
  const commit = () => {
    setDraft('')
    if (lines.length) onAdd(lines)
    else onClose()
  }
  return (
    <div className="board-new-wrap">
      <textarea
        ref={ref}
        className="input board-new"
        rows={Math.min(8, Math.max(1, draft.split('\n').length))}
        placeholder="Title, then Enter. One per line for several"
        aria-label="New tickets, one per line"
        data-action="local"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            commit()
          }
          if (e.key === 'Escape') {
            e.stopPropagation()
            setDraft('')
            onClose()
          }
        }}
        onBlur={commit}
      />
      {lines.length > 1 && <span className="board-new-count">{lines.length} tickets · Enter adds them</span>}
    </div>
  )
}
