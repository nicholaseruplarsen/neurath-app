import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Icon } from '@/components/icons'
import { AgentIcon, MyAvatar, ProfileLink } from '@/components/AgentAvatar'
import { iconFor, useAvatars } from '@/data/avatars'
import { usePersistentState } from '@/data/persist'
import { closeChatInPane, gridKeys } from '@/data/task-links'
import { DIAGRAM_RESET_EVENT, DIAGRAM_VIEW_KEY, STATE_LABEL, diagramSummary, ZOOM_MAX, defaultCamera, ZOOM_MIN, ago, cannotOpen, isMeta, opensBelow, edgeOf, layoutDiagram, openInPane, useCamera, useDiagram, useLeaving, usePulses, useSize, withoutDone, zoomAt, type DiagramFlow, type DiagramMode, type DiagramNode, type DiagramView } from '@/data/diagram'
import type { Pane } from '@/data/task-links'
import { OrgChart } from '@/components/OrgChart'

export function HarnessDiagram({ pane, placement }: { pane: Pane; placement: 'top' | 'side' }) {
  const { value, error } = useDiagram()
  const live = useMemo(() => withoutDone(value?.nodes), [value?.nodes])
  const [mode, setMode] = usePersistentState<DiagramMode>(DIAGRAM_VIEW_KEY, 'tree')
  return (
    <div className="hd-wrap">
      {mode === 'org' ? <OrgChart pane={pane} placement={placement} nodes={value?.nodes} error={error} /> : <TreeDiagram pane={pane} placement={placement} value={value} error={error} live={live} />}
      <ViewToggle mode={mode} setMode={setMode} />
    </div>
  )
}

const MODES: { id: DiagramMode; label: string; about: string }[] = [
  { id: 'tree', label: 'Tree', about: 'Who sends work to whom, with each task’s title and the messages between them' },
  { id: 'org', label: 'Organization', about: 'Top-down org chart: who reports to whom, with roles' }
]

function ViewToggle({ mode, setMode }: { mode: DiagramMode; setMode: (m: DiagramMode) => void }) {
  const refs = useRef<Partial<Record<DiagramMode, HTMLButtonElement | null>>>({})
  const key = (e: ReactKeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const next = mode === 'tree' ? 'org' : 'tree'
    setMode(next)
    refs.current[next]?.focus()
  }
  return (
    <div className="seg hd-mode" role="radiogroup" aria-label="Diagram view" onKeyDown={key} onPointerDown={(e) => e.stopPropagation()}>
      {MODES.map((m) => (
        <button key={m.id} ref={(el) => void (refs.current[m.id] = el)} type="button" role="radio" aria-checked={m.id === mode} tabIndex={m.id === mode ? 0 : -1} className={m.id === mode ? 'is-on' : undefined} onClick={() => setMode(m.id)} title={m.about}>
          {m.label}
        </button>
      ))}
    </div>
  )
}

function TreeDiagram({ pane, placement, value, error, live }: { pane: Pane; placement: 'top' | 'side'; value: DiagramView | null; error: string | null; live: DiagramNode[] | undefined }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const size = useSize(boxRef)
  const shown = useLeaving(live, 320)
  const leavingIds = useMemo(() => new Set(shown.filter((s) => s.leaving).map((s) => s.node.id)), [shown])
  const flows = value?.flows
  const layout = useMemo(() => (size.w ? layoutDiagram(shown.map((s) => s.node), flows ?? [], size.w, size.h) : null), [shown, flows, size.w, size.h])
  const { pulses, done } = usePulses(flows)
  const paths = useRef(new Map<string, SVGPathElement>())
  const [tip, setTip] = useState<{ edge: string; x: number; y: number; pinned: boolean } | null>(null)
  const latest = useMemo(() => {
    const m = new Map<string, DiagramFlow>()
    if (layout) for (const f of flows ?? []) {
      const e = edgeOf(layout.edges, f)
      if (e) m.set(e.edge.id, f)
    }
    return m
  }, [layout, flows])
  const names = useMemo(() => new Map((value?.nodes ?? []).map((n) => [n.id, n.name])), [value])
  const last = flows?.at(-1)
  const [camera, setCamera, resetCamera] = useCamera(`diagram.camera:${pane}:${placement}`, layout, size)
  const [easing, setEasing] = useState(false)
  const [selected] = usePersistentState<string | null>(gridKeys(pane).selected, null)
  const open = (node: DiagramNode) => openInPane(node, pane)
  const glide = () => {
    setEasing(true)
    window.setTimeout(() => setEasing(false), 320)
  }
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      setEasing(false)
      const r = el.getBoundingClientRect()
      if (e.ctrlKey || e.metaKey) setCamera((c) => zoomAt(c, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), { x: e.clientX - r.left, y: e.clientY - r.top }))
      else setCamera((c) => ({ ...c, x: c.x - e.deltaX, y: c.y - e.deltaY, user: true }))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [setCamera, !!value])
  const drag = useRef<{ id: number; x0: number; y0: number; cx: number; cy: number; moved: boolean } | null>(null)
  const dragged = useRef(false)
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('.hd-zoom, .hd-tip')) return
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, cx: camera.x, cy: camera.y, moved: false }
    dragged.current = false
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const dx = e.clientX - d.x0
    const dy = e.clientY - d.y0
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    if (!d.moved) {
      d.moved = true
      e.currentTarget.setPointerCapture(e.pointerId)
      setEasing(false)
      setTip((t) => (t?.pinned ? t : null))
    }
    setCamera((c) => ({ ...c, x: d.cx + dx, y: d.cy + dy, user: true }))
  }
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== e.pointerId) return
    dragged.current = drag.current.moved
    drag.current = null
  }
  const centre = () => ({ x: size.w / 2, y: size.h / 2 })
  const zoomBy = (f: number) => {
    glide()
    setCamera((c) => zoomAt(c, f, centre()))
  }
  const reset = () => {
    glide()
    resetCamera()
  }
  const atDefault = !!layout && Math.abs(camera.k - 1) < 0.001 && camera.user && (() => {
    const d = defaultCamera(layout.w, layout.h, size)
    return Math.abs(d.x - camera.x) < 1 && Math.abs(d.y - camera.y) < 1
  })()
  const resetView = () => {
    if (!layout) return
    glide()
    setCamera(defaultCamera(layout.w, layout.h, size))
  }
  const resetViewRef = useRef(resetView)
  resetViewRef.current = resetView
  useEffect(() => {
    const on = () => resetViewRef.current()
    window.addEventListener(DIAGRAM_RESET_EVENT, on)
    return () => window.removeEventListener(DIAGRAM_RESET_EVENT, on)
  }, [])
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape' && selected) {
      e.preventDefault()
      closeChatInPane(pane)
      return
    }
    if (!(e.metaKey || e.ctrlKey)) return
    if (e.key === '=' || e.key === '+') zoomBy(1.25)
    else if (e.key === '-' || e.key === '_') zoomBy(0.8)
    else if (e.key === '0') reset()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const tipFlow = tip ? latest.get(tip.edge) : undefined
  const pointAt = (e: ReactMouseEvent) => {
    const r = boxRef.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left - camera.x) / camera.k, y: (e.clientY - r.top - camera.y) / camera.k }
  }
  return (
      <div
        className="hd"
        ref={boxRef}
        data-mode={layout?.mode}
        tabIndex={0}
        aria-label="Harness diagram: drag or scroll to move, pinch or ⌘ + scroll to zoom, ⌘0 to fit"
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClickCapture={(e) => {
          if (!dragged.current) return
          dragged.current = false
          e.stopPropagation()
          e.preventDefault()
        }}
        onClick={(e) => e.target === e.currentTarget && setTip(null)}
      >
        {!value ? (
          <p className="hd-empty muted small">{error ? `Can’t read the harness: ${error}` : 'Reading the harness…'}</p>
        ) : (
          layout && (
            <div
              className={`hd-canvas${easing ? ' is-easing' : ''}`}
              style={{ width: layout.w, height: layout.h, transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.k})`, '--hd-k': camera.k } as CSSProperties}
              onClick={(e) => e.target === e.currentTarget && setTip(null)}
            >
              <svg className="hd-lines" width={layout.w} height={layout.h} aria-hidden>
                {layout.regions.map((r) => (
                  <rect key={r.id} className="hd-region" x={r.box.x} y={r.box.y} width={r.box.w} height={r.box.h} rx={10} />
                ))}
                {layout.watch && (
                  <g className="hd-watch">
                    <rect x={layout.watch.frame.x} y={layout.watch.frame.y} width={layout.watch.frame.w} height={layout.watch.frame.h} rx={14} />
                    <path d={layout.watch.link} />
                  </g>
                )}
                {layout.edges.map((e) => (
                  <g key={e.id}>
                    <path
                      ref={(el) => {
                        if (el) paths.current.set(e.id, el)
                        else paths.current.delete(e.id)
                      }}
                      className={`hd-edge${e.direct ? ' is-direct' : ''}${tip?.edge === e.id ? ' is-picked' : ''}${leavingIds.has(e.a) || leavingIds.has(e.b) ? ' is-leaving' : ''}`}
                      d={e.d}
                    />
                    {latest.has(e.id) && (
                      <path
                        className="hd-edge-hit"
                        d={e.d}
                        onPointerEnter={(ev) => setTip((t) => (t?.pinned ? t : { edge: e.id, ...pointAt(ev), pinned: false }))}
                        onPointerLeave={() => setTip((t) => (t?.pinned ? t : null))}
                        onClick={(ev) => setTip((t) => (t?.pinned && t.edge === e.id ? null : { edge: e.id, ...pointAt(ev), pinned: true }))}
                      />
                    )}
                  </g>
                ))}
                {pulses.map((p) => {
                  const on = edgeOf(layout.edges, p.flow)
                  return on ? <Pulse key={p.key} path={paths.current.get(on.edge.id) ?? null} forward={on.forward} onDone={() => done(p.key)} /> : null
                })}
              </svg>
              {shown.map(({ node, leaving }) => {
                const b = layout.boxes.get(node.id)
                return b ? <Node key={node.id} node={node} leaving={leaving} picked={selected === node.id} style={{ transform: `translate(${b.x}px, ${b.y}px)`, width: b.w, height: b.h }} onOpen={() => open(node)} /> : null
              })}
              {tip && tipFlow && (
                <div className="hd-tip" style={{ transform: `translate(${Math.min(tip.x + 10, layout.w - 300)}px, ${tip.y + 12}px)` }} role="tooltip">
                  <div className="hd-tip-head">
                    {names.get(tipFlow.from) ?? 'Someone'} → {names.get(tipFlow.to) ?? 'someone'}
                    <span className="muted"> · {tipFlow.kind === 'update' ? 'update' : tipFlow.kind === 'task' ? 'new task' : 'message'} · {ago(tipFlow.at)}</span>
                  </div>
                  <div className="hd-tip-text">{tipFlow.text || '(no text)'}</div>
                </div>
              )}
            </div>
          )
        )}
        <footer className="hd-foot small" onPointerDown={(e) => e.stopPropagation()}>
          <span className="hd-legend" aria-hidden>
            <i data-state="working" /> working <i data-state="needs_you" /> needs you <i data-state="idle" /> idle
          </span>
          <span className="hd-last muted" title={last ? `${names.get(last.from) ?? ''} → ${names.get(last.to) ?? ''}\n\n${last.text}` : undefined}>
            {last ? `Last: ${names.get(last.from) ?? 'someone'} → ${names.get(last.to) ?? 'someone'}, ${ago(last.at)}` : value ? 'No messages in the last hours' : ''}
          </span>
          {value && <span className="hd-summary muted">{diagramSummary(value)}</span>}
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
            <button type="button" className="icon-btn" onClick={reset} disabled={!camera.user} title={camera.user ? 'Fit the whole diagram (⌘0)' : 'Already fits the whole diagram, and follows it as it grows'} aria-label="Fit the whole diagram">
              <Icon name="expand" size={12} />
            </button>
            <button type="button" className="icon-btn" onClick={resetView} disabled={atDefault} title={atDefault ? 'Already at the default view (100%, centred)' : 'Reset view: 100%, centred'} aria-label="Reset view">
              <Icon name="resetView" size={12} />
            </button>
          </div>
        )}
      </div>
  )
}

function Node({ node, leaving, picked, style, onOpen }: { node: DiagramNode; leaving: boolean; picked: boolean; style: CSSProperties; onOpen: () => void }) {
  const why = cannotOpen(node)
  const where = picked ? 'Close its chat' : opensBelow(node) || node.id === 'judge:speed' ? 'Open its chat under the side pane' : node.kind === 'judge' ? 'Open its reviews' : 'Open it'
  const meta = isMeta(node)
  return (
    <button
      type="button"
      data-meta={meta || undefined}
      className={`hd-node${leaving ? ' is-leaving' : ''}${picked ? ' is-picked' : ''}`}
      aria-pressed={opensBelow(node) ? picked : undefined}
      data-node={node.id}
      data-kind={node.kind}
      data-state={node.state}
      style={style}
      disabled={!!why || leaving}
      onClick={onOpen}
      title={`${node.name}${node.doing ? `: ${node.doing}` : ''}${meta ? ': watches every agent' : ''}${node.kind === 'you' ? '' : ` · ${STATE_LABEL[node.state]}`}\n${why ?? where}`}
    >
      {node.kind !== 'you' && <i className="hd-dot" aria-hidden />}
      {node.kind === 'you' || node.kind === 'judge' ? (
        <>
          {node.kind === 'you' ? <MyAvatar size={16} /> : <NodeIcon node={node} />}
          <span className="hd-name">{node.name}</span>
        </>
      ) : (
        <ProfileLink id={node.id} name={node.name} className="hd-profile" nested>
          <NodeIcon node={node} />
          <span className="hd-name">{node.name}</span>
        </ProfileLink>
      )}
      {node.doing && <span className="hd-doing">{node.doing}</span>}
      {meta && <span className="hd-doing">watches all</span>}
      {node.kind !== 'you' && node.state !== 'idle' && <span className="hd-state">{STATE_LABEL[node.state]}</span>}
    </button>
  )
}

function NodeIcon({ node }: { node: DiagramNode }) {
  const icon = iconFor(useAvatars(), node.name)
  if (icon) return <AgentIcon name={node.name} size={16} />
  return node.kind === 'jarvis' ? <Icon name="sparkle" size={12} /> : null
}

function Pulse({ path, forward, onDone }: { path: SVGPathElement | null; forward: boolean; onDone: () => void }) {
  const ref = useRef<SVGCircleElement>(null)
  useLayoutEffect(() => {
    const dot = ref.current
    if (!path || !dot) return void onDone()
    const len = path.getTotalLength()
    const steps = 24
    const frames = Array.from({ length: steps + 1 }, (_, i) => {
      const p = path.getPointAtLength((forward ? i / steps : 1 - i / steps) * len)
      return { transform: `translate(${p.x}px, ${p.y}px)`, opacity: i === 0 || i === steps ? 0 : 1 }
    })
    const dur = parseFloat(getComputedStyle(dot).getPropertyValue('--dur')) || 160
    path.classList.add('is-hot')
    const run = dot.animate(frames, { duration: Math.max(700, dur * 6), easing: 'cubic-bezier(0.45, 0, 0.25, 1)', fill: 'forwards' })
    let finished = false
    run.onfinish = () => {
      finished = true
      setTimeout(() => path.classList.remove('is-hot'), 1200)
      onDone()
    }
    return () => {
      if (finished) return
      run.cancel()
      path.classList.remove('is-hot')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return <circle ref={ref} className="hd-pulse" r={3.5} cx={0} cy={0} />
}
