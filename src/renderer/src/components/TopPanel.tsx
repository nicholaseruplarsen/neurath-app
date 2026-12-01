import { useEffect, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { TicketBoard } from '@/components/TicketBoard'
import { HarnessDiagram } from '@/components/HarnessDiagram'
import { CodeView } from '@/components/CodeView'
import { AreaSwitch } from '@/components/Areas'
import { StatsArea } from '@/components/StatsPanel'
import { WslArea } from '@/components/WslMonitor'
import { WslStrip } from '@/components/WslStrip'
import { HistoryArea } from '@/components/HistoryPanel'
import { usePersistentState } from '@/data/persist'
import { BOARD_HEIGHT_KEY, BOARD_OPEN_KEY } from '@/data/tickets'
import { coordinatorKey, useAreas, useAreasScope, viewsFor } from '@/data/areas'
import { gridKeys, type Pane } from '@/data/task-links'
import type { TicketView } from '../../../shared/tickets'

export function TopPanel({ coordinator, pane, onOpenTicket }: { coordinator: string; pane: Pane; onOpenTicket: (t: TicketView) => void }) {
  const scope = useAreasScope()
  const [areas, setArea] = useAreas(pane)
  const [, setCoordinator] = usePersistentState<string | null>(coordinatorKey(pane), null)
  useEffect(() => setCoordinator(coordinator), [coordinator, setCoordinator])
  const [picked] = usePersistentState<string | null>(gridKeys(pane).selected, null)
  const views = viewsFor(scope)
  const view = views.includes(areas.top) ? areas.top : 'board'
  const [switched, setSwitched] = useState(false)
  const switcher = <AreaSwitch views={views} value={view} onChange={(v) => v !== view && (setSwitched(true), setArea('top', v))} label={scope?.label} switched={switched} />
  if (view === 'board') return <TicketBoard coordinator={coordinator} picked={picked} onOpen={onOpenTicket} switcher={switcher} />
  if (view === 'diagram') return <DiagramTop pane={pane} switcher={switcher} />
  if (view === 'code') return <CodeTop pane={pane} switcher={switcher} />
  if (view === 'stats')
    return (
      <TopShell label="Stats" summary={null} switcher={switcher}>
        <div className="area-body area-speed">
          <StatsArea />
        </div>
      </TopShell>
    )
  if (view === 'wsl')
    return (
      <TopShell label="DEVBOX" summary={null} switcher={switcher}>
        <div className="area-body area-speed">
          <WslArea />
        </div>
      </TopShell>
    )
  if (view === 'history')
    return (
      <TopShell label="History" summary={null} switcher={switcher}>
        <div className="area-body area-speed">
          <HistoryArea />
        </div>
      </TopShell>
    )
  if (view === 'speed')
    return (
      <TopShell label="Speed" summary={null} switcher={switcher}>
        <div className="area-body area-speed">{scope!.speed}</div>
      </TopShell>
    )
  return (
    <TopShell label={scope!.label} summary={null} switcher={switcher}>
      <div className="area-body">{scope!.sessions}</div>
    </TopShell>
  )
}

function DiagramTop({ pane, switcher }: { pane: Pane; switcher: ReactNode }) {
  return (
    <TopShell label="Diagram" summary={null} switcher={switcher}>
      <HarnessDiagram pane={pane} placement="top" />
    </TopShell>
  )
}

function CodeTop({ pane, switcher }: { pane: Pane; switcher: ReactNode }) {
  return (
    <TopShell label="Code" summary={null} switcher={switcher}>
      <CodeView pane={pane} placement="top" />
    </TopShell>
  )
}

function TopShell({ label, summary, switcher, children }: { label: string; summary: string | null; switcher: ReactNode; children: ReactNode }) {
  const [open, setOpen] = usePersistentState(BOARD_OPEN_KEY, true)
  const [height, setHeight] = usePersistentState(BOARD_HEIGHT_KEY, 300)
  const [opening, setOpening] = useState(false)
  const resize = (e: ReactPointerEvent) => {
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
  }
  return (
    <section className={`board${opening ? ' is-opening' : ''}`} data-open={open} style={open ? { height } : undefined} aria-label={label}>
      <header className="board-head drag">
        <button type="button" className="board-toggle" aria-expanded={open} aria-label={open ? `Collapse the ${label.toLowerCase()}` : `Show the ${label.toLowerCase()}`} onClick={() => (setOpening(!open), setOpen(!open))} title={open ? `Collapse the ${label.toLowerCase()}, so the chat gets the full height` : `Show the ${label.toLowerCase()}`}>
          <Icon name="chevronDown" size={12} />
        </button>
        {summary && <span className="board-summary">{summary}</span>}
        <WslStrip />
        {switcher}
      </header>
      {open && children}
      {open && <div className="board-resize" onPointerDown={resize} role="separator" aria-orientation="horizontal" aria-label={`Resize the ${label.toLowerCase()}`} />}
    </section>
  )
}

