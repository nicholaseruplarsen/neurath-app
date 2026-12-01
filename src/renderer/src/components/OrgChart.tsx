import { useMemo, useRef, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Icon } from '@/components/icons'
import { AgentIcon, MyAvatar } from '@/components/AgentAvatar'
import { iconFor, useAvatars } from '@/data/avatars'
import { usePersistentState } from '@/data/persist'
import { closeChatInPane, gridKeys, type Pane } from '@/data/task-links'
import { STATE_LABEL, ZOOM_MAX, ZOOM_MIN, cannotOpen, openInPane, useCamera, usePanZoom, useSize, type DiagramNode } from '@/data/diagram'
import '@/styles/org.css'
import { ICON, ICON_COLS, ICON_GAP, fallbackRole, layoutOrg, orgPeople, orgTier, type OrgGroup, type OrgTier } from '@/data/org-layout'

export function OrgChart({ pane, placement, nodes, error }: { pane: Pane; placement: 'top' | 'side'; nodes: DiagramNode[] | undefined; error: string | null }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const size = useSize(boxRef)
  const layout = useMemo(() => (nodes && size.w ? layoutOrg(nodes, size.w, size.h) : null), [nodes, size.w, size.h])
  const [saved, setCamera, resetCamera] = useCamera(`diagram.org.camera:${pane}:${placement}`, layout, size)
  const camera = layout && saved.user && layout.w * saved.k <= size.w ? { ...saved, x: Math.min(Math.max(saved.x, 0), size.w - layout.w * saved.k) } : saved
  const { easing, handlers, zoomBy, reset, zoomKey, reveal } = usePanZoom(boxRef, camera, setCamera, resetCamera, size, '.hd-zoom, .hd-foot', !!layout)
  const [selected] = usePersistentState<string | null>(gridKeys(pane).selected, null)
  const counts = useMemo(() => orgCounts(nodes), [nodes])
  const states = useMemo(() => stateCounts(nodes), [nodes])
  const move = (e: ReactKeyboardEvent): boolean => {
    const at = (e.target as HTMLElement).closest<HTMLElement>('.org-person')
    if (!at || !layout || !boxRef.current) return false
    const all = [...boxRef.current.querySelectorAll<HTMLElement>('.org-person')]
    const i = all.indexOf(at)
    const cols = Number(at.dataset.cols) || ICON_COLS
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : e.key in step ? Math.max(0, Math.min(all.length - 1, i + step[e.key])) : -1
    if (to < 0) return false
    e.preventDefault()
    const next = all[to]
    next.focus({ preventScroll: true })
    const g = layout.groups.find((x) => x.id === next.dataset.group)
    if (g) reveal(g)
    return true
  }
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape' && selected) {
      e.preventDefault()
      closeChatInPane(pane)
      return
    }
    if (move(e)) return
    zoomKey(e)
  }
  return (
    <div className="hd" ref={boxRef} data-view="org" tabIndex={0} aria-label="Organization chart: drag or scroll to move, pinch or ⌘ + scroll to zoom, ⌘0 to fit, arrow keys move between task agents" onKeyDown={onKeyDown} {...handlers}>
      {!nodes ? (
        <p className="hd-empty muted small">{error ? `Can’t read the harness: ${error}` : 'Reading the harness…'}</p>
      ) : (
        layout && (
          <div className={`hd-canvas${easing ? ' is-easing' : ''}`} style={{ width: layout.w, height: layout.h, transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.k})`, '--hd-k': camera.k } as CSSProperties}>
            <svg className="hd-lines" width={layout.w} height={layout.h} aria-hidden>
              {layout.lane && (
                <g className="org-lane">
                  <rect x={layout.lane.frame.x} y={layout.lane.frame.y} width={layout.lane.frame.w} height={layout.lane.frame.h} rx={12} />
                  <path d={layout.lane.link} />
                </g>
              )}
              {layout.edges.map((e) => (
                <path key={e.id} className={`hd-edge${e.dashed ? ' is-dashed' : ''}`} d={e.d} />
              ))}
            </svg>
            {layout.lane && (
              <span className="org-lane-label" style={{ transform: `translate(${layout.lane.label.x}px, ${layout.lane.label.y - 12}px)` }}>
                Judges · watching
              </span>
            )}
            {nodes.map((n) => {
              const b = layout.boxes.get(n.id)
              return b ? <OrgNode key={n.id} node={n} picked={selected === n.id} style={{ transform: `translate(${b.x}px, ${b.y}px)`, width: b.w, height: b.h }} onOpen={() => openInPane(n, pane)} /> : null
            })}
            {layout.groups.map((g) => (
              <div key={g.id} className="org-team" role="group" aria-label={`Task agents of ${nodes.find((n) => n.id === g.id)?.name ?? 'this lead'}`} style={{ transform: `translate(${g.x}px, ${g.y}px)`, width: g.w, gridTemplateColumns: `repeat(${g.cols}, ${ICON}px)`, gap: ICON_GAP }}>
                {g.members.map((m) => (
                  <OrgPerson key={m.id} node={m} group={g} picked={selected === m.id} onOpen={() => openInPane(m, pane)} />
                ))}
              </div>
            ))}
          </div>
        )
      )}
      <footer className="hd-foot small" onPointerDown={(e) => e.stopPropagation()}>
        <span className="hd-legend" aria-hidden>
          <i data-state="working" /> {states?.working} working <i data-state="needs_you" /> {states?.needs_you} needs you <i data-state="idle" /> {states?.idle} idle
          {!!states?.done && (
            <>
              {' '}
              <i data-state="done" /> {states.done} done
            </>
          )}
          {!!states?.failed && (
            <>
              {' '}
              <i data-state="failed" /> {states.failed} failed
            </>
          )}
        </span>
        {nodes && <span className="hd-summary muted">{counts}</span>}
      </footer>
      {layout && (
        <div className="hd-zoom" role="group" aria-label="Zoom">
          <button type="button" className="icon-btn" onClick={() => zoomBy(0.8)} disabled={camera.k <= ZOOM_MIN + 0.001} title={camera.k <= ZOOM_MIN + 0.001 ? 'Zoomed out as far as it goes' : 'Zoom out (⌘−)'} aria-label="Zoom out">
            −
          </button>
          <span className="hd-zoom-pct" aria-live="polite">{Math.round(camera.k * 100)}%</span>
          <button type="button" className="icon-btn" onClick={() => zoomBy(1.25)} disabled={camera.k >= ZOOM_MAX - 0.001} title={camera.k >= ZOOM_MAX - 0.001 ? 'Zoomed in as far as it goes' : 'Zoom in (⌘+)'} aria-label="Zoom in">
            +
          </button>
          <button type="button" className="icon-btn" onClick={reset} disabled={!camera.user} title={camera.user ? 'Fit the whole chart (⌘0)' : 'Already fits the whole chart, and follows it as it grows'} aria-label="Fit the whole chart">
            <Icon name="expand" size={12} />
          </button>
        </div>
      )}
    </div>
  )
}

function orgCounts(nodes: DiagramNode[] | undefined): string {
  if (!nodes) return ''
  const people = orgPeople(nodes)
  const tiers: [OrgTier, string][] = [['executive', 'executive'], ['orchestrator', 'orchestrator'], ['lead', 'lead'], ['agent', 'agent'], ['judge', 'judge']]
  return tiers
    .map(([t, word]) => {
      const c = people.filter((n) => orgTier(n) === t).length
      return `${c} ${word}${c === 1 ? '' : 's'}`
    })
    .join(' · ')
}

function stateCounts(nodes: DiagramNode[] | undefined): { working: number; needs_you: number; idle: number; done: number; failed: number } | null {
  if (!nodes) return null
  const c = { working: 0, needs_you: 0, idle: 0, done: 0, failed: 0 }
  for (const p of orgPeople(nodes)) {
    if (p.kind === 'you') continue
    c[p.state === 'done' && p.kind === 'task' ? 'idle' : p.state]++
  }
  return c
}

function OrgPerson({ node, group, picked, onOpen }: { node: DiagramNode; group: OrgGroup; picked: boolean; onOpen: () => void }) {
  const role = fallbackRole(node)
  const tip = [`${node.name}${role ? ` · ${role}` : ''} · ${STATE_LABEL[node.state]}`, ...(node.doing && node.doing !== node.name ? [node.doing] : []), picked ? 'Click to close its chat' : 'Click to open its chat'].join('\n')
  return (
    <button
      type="button"
      className={`org-person${picked ? ' is-picked' : ''}`}
      data-state={node.state}
      data-group={group.id}
      data-cols={group.cols}
      data-node={node.id}
      aria-pressed={picked}
      aria-label={`${node.name}${role ? `, ${role}` : ''}, ${STATE_LABEL[node.state]}`}
      onClick={onOpen}
      title={tip}
    >
      <span className="org-face">
        <OrgIcon node={node} size={ICON} />
      </span>
      <i className="org-pdot" aria-hidden />
    </button>
  )
}

function OrgNode({ node, picked, style, onOpen }: { node: DiagramNode; picked: boolean; style: CSSProperties; onOpen: () => void }) {
  const why = cannotOpen(node)
  const role = fallbackRole(node)
  const watching = node.kind === 'judge'
  return (
    <button
      type="button"
      className={`hd-node org-node${picked ? ' is-picked' : ''}`}
      data-node={node.id}
      data-kind={node.kind}
      data-state={node.state}
      aria-pressed={picked}
      style={style}
      disabled={!!why}
      onClick={onOpen}
      title={`${node.name}${role ? ` · ${role}` : ''}${watching ? ' · watching' : ''}${node.kind === 'you' ? '' : ` · ${STATE_LABEL[node.state]}`}\n${why ?? (picked ? 'Close its chat' : 'Open its chat')}`}
    >
      <span className="org-avatar-wrap">
        <span className="org-avatar">{node.kind === 'you' ? <MyAvatar size={24} /> : <OrgIcon node={node} size={24} />}</span>
        {node.kind !== 'you' && <i className="hd-dot" aria-hidden />}
      </span>
      <span className="org-text">
        <span className="hd-name">{node.name}</span>
        <span className="org-role">
          {role && <b>{role}</b>}
          {watching && <span className="muted">watching</span>}
        </span>
      </span>
    </button>
  )
}

function OrgIcon({ node, size }: { node: DiagramNode; size: number }) {
  const icon = iconFor(useAvatars(), node.name)
  if (icon) return <AgentIcon name={node.name} size={size} />
  return <span className="org-initial">{node.name.slice(0, 1).toUpperCase()}</span>
}
