import { useState, type CSSProperties } from 'react'
import { Icon, type IconName } from '@/components/icons'
import { TicketBoard } from '@/components/TicketBoard'
import { HarnessDiagram } from '@/components/HarnessDiagram'
import { CodeView } from '@/components/CodeView'
import { SplitResizer } from '@/components/PaneResizer'
import { usePersistentState } from '@/data/persist'
import { VIEW_TITLE, coordinatorKey, spare, useAreas, useAreasScope, viewsFor, type AreaView } from '@/data/areas'
import { gridKeys, toggleChatInPane, type Pane } from '@/data/task-links'
import { ChatSplit } from '@/components/ChatSplit'
import { StatsArea } from '@/components/StatsPanel'
import { WslArea } from '@/components/WslMonitor'
import { HistoryArea } from '@/components/HistoryPanel'
import { warmTab } from '@/data/warm'
import { updatePersistent } from '@/data/persist'

const ICON: Record<AreaView, IconName> = { sessions: 'chat', board: 'overview', diagram: 'graph', code: 'code', speed: 'gauge', stats: 'sparkle', wsl: 'chip', history: 'rewind' }
const NAME: Record<AreaView, string> = { sessions: 'Sessions', board: 'Board', diagram: 'Diagram', code: 'Code', speed: 'Speed', stats: 'Stats', wsl: 'DEVBOX', history: 'History' }

export function AreaSwitch({ value, onChange, views, label, switched }: { value: AreaView; onChange: (v: AreaView) => void; views: AreaView[]; label?: string; switched?: boolean }) {
  return (
    <span className="view-switch area-switch" role="tablist" aria-label="Show" data-switched={switched || undefined}>
      {views.map((v) => {
        const name = v === 'sessions' && label ? label : NAME[v]
        const about = v === 'sessions' && label ? VIEW_TITLE.sessions.toLowerCase() : VIEW_TITLE[v]
        return (
          <button key={v} type="button" role="tab" aria-selected={value === v} aria-label={name} className={value === v ? 'is-on' : undefined} onPointerEnter={value === v ? undefined : () => warmTab(v)} onClick={() => onChange(v)} title={about.startsWith(name) ? about : `${name}: ${about}`}>
            <Icon name={ICON[v]} size={12} />
            <span className="view-switch-label">{name}</span>
          </button>
        )
      })}
    </span>
  )
}

export function SideArea({ pane }: { pane: Pane }) {
  const scope = useAreasScope()
  const [areas, setArea] = useAreas(pane)
  const [share, setShare] = usePersistentState(`${pane}.areas.splitShare`, 0.5)
  const [coordinator] = usePersistentState<string | null>(coordinatorKey(pane), null)
  const [picked] = usePersistentState<string | null>(gridKeys(pane).selected, null)
  const [moved, setMoved] = useState<'side' | 'split' | null>(null)
  if (!scope) return null
  const views = viewsFor(scope)
  const render = (v: AreaView) =>
    v === 'speed' && scope.speed ? (
      scope.speed
    ) : v === 'stats' ? (
      <StatsArea />
    ) : v === 'wsl' ? (
      <WslArea />
    ) : v === 'history' ? (
      <HistoryArea />
    ) : v === 'sessions' ? (
      scope.sessions
    ) : v === 'board' ? (
      coordinator ? (
        <TicketBoard coordinator={coordinator} fill picked={picked} onOpen={(t) => t.chat && toggleChatInPane({ id: t.chat, title: t.chatTitle ?? t.title, cwd: t.cwd ?? '' }, pane)} />
      ) : (
        <p className="convs-empty muted">Open a coordinator chat here to see its board.</p>
      )
    ) : v === 'code' ? (
      <div className="area-diagram">
        <CodeView pane={pane} placement="side" />
      </div>
    ) : (
      <div className="area-diagram">
        <HarnessDiagram pane={pane} placement="side" />
      </div>
    )
  return (
    <ChatSplit pane={pane}>
    <div className={`side-views${areas.split ? ' is-split' : ''}`} style={{ '--split-share': share } as CSSProperties}>
      <div className="side-part">
        <header className="side-head">
          <AreaSwitch views={views} value={areas.side} onChange={(v) => v !== areas.side && (setMoved('side'), setArea('side', v))} label={scope.label} />
          {!areas.split && (
            <button type="button" className="icon-btn side-split" aria-label="Split" title="Split this pane: another view under this one" onClick={() => (setMoved('split'), setArea('split', spare(areas, views)))}>
              <Icon name="list" size={13} />
            </button>
          )}
          <button type="button" className="icon-btn side-hide" data-action="ui.showGrid" aria-label="Hide the side pane" title="Hide the side pane (the side pane button in the chat header brings it back)" onClick={() => updatePersistent<boolean | null>(gridKeys(pane).open, null, false)}>
            <Icon name="sidebar" size={13} />
          </button>
        </header>
        <div key={areas.side} className={`side-body${moved === 'side' ? ' is-switched' : ''}`}>{render(areas.side)}</div>
      </div>
      {areas.split && (
        <>
          <SplitResizer share={share} setShare={setShare} label="Resize the split" />
          <div className={`side-part is-lower${moved === 'split' ? ' is-opening' : ''}`}>
            <header className="side-head">
              <AreaSwitch views={views} value={areas.split} onChange={(v) => v !== areas.split && (setMoved('split'), setArea('split', v))} label={scope.label} />
              <button type="button" className="icon-btn side-split" aria-label="Close the split" title="Close this half of the split" onClick={() => setArea('split', null)}>
                <Icon name="close" size={12} />
              </button>
            </header>
            <div key={areas.split} className={`side-body${moved === 'split' ? ' is-switched' : ''}`}>{render(areas.split)}</div>
          </div>
        </>
      )}
    </div>
    </ChatSplit>
  )
}
