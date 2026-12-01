import { memo, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Icon } from '@/components/icons'
import { AgentIcon } from '@/components/AgentAvatar'
import { ContextMenu } from '@/components/ContextMenu'
import { usePersistentState } from '@/data/persist'
import { ZOOM_MAX, ZOOM_MIN, ago, useCamera, useDiagram, usePanZoom, useSize } from '@/data/diagram'
import { baseName, churnShare, codeSummary, editorsByFile, layoutCode, neighbours, step, useCodeGraph, useCodeLive, type Editor } from '@/data/code-graph'
import { openInExplorer } from '@/data/venture'
import { gridKeys, toggleChatInPane, type Pane } from '@/data/task-links'

export function CodeGraph({ pane, placement }: { pane: Pane; placement: 'top' | 'side' }) {
  const { value: graph, error, reload } = useCodeGraph()
  const { value: live } = useCodeLive()
  const { value: diagram } = useDiagram()
  const boxRef = useRef<HTMLDivElement>(null)
  const size = useSize(boxRef)
  const layout = useMemo(() => (graph && size.w ? layoutCode(graph, size.w, size.h - 40) : null), [graph, size.w, size.h])
  const editors = useMemo(() => editorsByFile(live, diagram?.nodes), [live, diagram])
  const [camera, setCamera, resetCamera] = useCamera(`code.camera:${pane}:${placement}`, layout, size)
  const { easing, handlers, zoomBy, reset, reveal, zoomKey } = usePanZoom(boxRef, camera, setCamera, resetCamera, size, '.hd-zoom, .hd-foot, .hd-tip', !!graph)
  const [hover, setHover] = useState<number | null>(null)
  const [picked, setPicked] = usePersistentState<string | null>(`code.picked:${pane}:${placement}`, null)
  const [menu, setMenu] = useState<{ x: number; y: number; i: number } | null>(null)
  const files = graph?.files
  const pickedIndex = files && picked ? files.findIndex((f) => f.path === picked) : -1
  const active = hover ?? (pickedIndex >= 0 ? pickedIndex : null)
  const near = useMemo(() => (files && active !== null ? neighbours(files, active) : null), [files, active])
  const rel = useMemo(() => {
    const m = new Map<number, 'out' | 'in' | 'both'>()
    for (const i of near?.imports ?? []) m.set(i, 'out')
    for (const i of near?.importers ?? []) m.set(i, m.has(i) ? 'both' : 'in')
    return m
  }, [near])

  const [chatOpen] = usePersistentState<string | null>(gridKeys(pane).selected, null)
  const openEditor = (e: Editor) => e.chat && toggleChatInPane({ id: e.chat, title: e.name, cwd: e.cwd }, pane)
  const open = (i: number) => graph && openInExplorer(`${graph.root}/${graph.files[i].path}`, false)
  const pick = (i: number) => {
    if (!files || !layout) return
    setPicked(files[i].path)
    reveal(layout.boxes[i])
  }
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (zoomKey(e) || !files || !layout || e.metaKey || e.ctrlKey || e.altKey) return
    const at = pickedIndex >= 0 ? pickedIndex : null
    if (e.key === 'Escape' && at !== null) setPicked(null)
    else if (e.key === 'Home') pick(0)
    else if (e.key === 'End') pick(files.length - 1)
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') pick(at === null ? 0 : step(layout.boxes, at, e.key))
    else if (e.key === 'Enter' && at !== null) open(at)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const lines = useMemo(
    () =>
      layout && (
        <g className="cg-edges">
          {layout.edges.map((e) => (
            <path key={`${e.from}>${e.to}`} className="cg-edge" d={e.d} />
          ))}
        </g>
      ),
    [layout]
  )
  const editing = useMemo(() => {
    const names = new Map<string, Editor>()
    for (const list of editors.values()) for (const e of list) if (!names.has(e.name)) names.set(e.name, e)
    return [...names.values()]
  }, [editors])
  const tipBox = layout && active !== null ? layout.boxes[active] : null
  const tipAbove = !!tipBox && camera.y + (tipBox.y + tipBox.h / 2) * camera.k > size.h / 2

  return (
    <div className="hd-wrap">
      <div
        className="hd cg"
        ref={boxRef}
        tabIndex={0}
        aria-label="Code graph: arrow keys move between files, Enter opens one; drag or scroll to move, pinch or ⌘ + scroll to zoom, ⌘0 to fit"
        onKeyDown={onKeyDown}
        {...handlers}
        onClick={(e) => e.target === e.currentTarget && setPicked(null)}
      >
        {!graph ? (
          <div className="hd-empty muted small">
            {error ? (
              <>
                Can’t read the repo: {error}{' '}
                <button type="button" className="hd-vision-link" onClick={() => void reload()}>
                  Try again
                </button>
              </>
            ) : (
              'Reading the repo…'
            )}
          </div>
        ) : !graph.files.length ? (
          <p className="hd-empty muted small">No source files in {graph.root}.</p>
        ) : (
          layout && (
            <div
              className={`hd-canvas${easing ? ' is-easing' : ''}${active !== null ? ' has-active' : ''}`}
              style={{ width: layout.w, height: layout.h, transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.k})`, '--hd-k': camera.k } as CSSProperties}
              onClick={(e) => e.target === e.currentTarget && setPicked(null)}
            >
              <svg className="hd-lines" width={layout.w} height={layout.h} aria-hidden>
                {layout.regions.map((r) => (
                  <rect key={r.id} className="hd-region" x={r.box.x} y={r.box.y} width={r.box.w} height={r.box.h} rx={10} />
                ))}
                {lines}
                {active !== null &&
                  layout.edges
                    .filter((e) => e.from === active || e.to === active)
                    .map((e) => <path key={`hot:${e.from}>${e.to}`} className={`cg-edge is-hot ${e.from === active ? 'is-out' : 'is-in'}`} d={e.d} />)}
              </svg>
              {layout.regions.map((r) => (
                <div key={r.id} className="cg-region-name" style={{ transform: `translate(${r.box.x + 10}px, ${r.box.y + 4}px)`, width: r.box.w - 20 }} title={`${r.name}: ${r.count} files`}>
                  {r.name} <span className="cg-region-count">{r.count}</span>
                </div>
              ))}
              {graph.files.map((f, i) => {
                const b = layout.boxes[i]
                return b ? (
                  <FileNode
                    key={f.path}
                    i={i}
                    path={f.path}
                    lines={f.lines}
                    churn={f.churn}
                    tint={churnShare(f.churn, graph.maxChurn)}
                    x={b.x}
                    y={b.y}
                    w={b.w}
                    h={b.h}
                    rel={active === null ? null : i === active ? 'self' : (rel.get(i) ?? 'none')}
                    picked={i === pickedIndex}
                    editors={editors.get(f.path)}
                    onHover={setHover}
                    onOpen={open}
                    onMenu={(i, x, y) => setMenu({ i, x, y })}
                  />
                ) : null
              })}
            </div>
          )
        )}
        {graph && layout && active !== null && tipBox && near && (
          <div className="hd-tip cg-tip" role="tooltip" style={{ transform: `translate(${Math.max(8, Math.min(camera.x + tipBox.x * camera.k, size.w - 312))}px, ${tipAbove ? camera.y + tipBox.y * camera.k - 6 : camera.y + (tipBox.y + tipBox.h) * camera.k + 6}px)${tipAbove ? ' translateY(-100%)' : ''}` }}>
            <div className="hd-tip-head">{graph.files[active].path}</div>
            <div className="muted">
              {graph.files[active].lines.toLocaleString()} lines · {graph.files[active].churn ? `${graph.files[active].churn} commit${graph.files[active].churn === 1 ? '' : 's'} this week` : 'no commits this week'}
            </div>
            {editors.get(graph.files[active].path)?.map((e) => (
              <div key={e.branch} className="cg-tip-editor">
                {e.name} is editing it ({e.branch}), saved {ago(new Date(e.at).toISOString())}
              </div>
            ))}
            <TipList label="Imports" tone="out" items={near.imports.map((j) => graph.files[j].path)} />
            <TipList label="Imported by" tone="in" items={near.importers.map((j) => graph.files[j].path)} />
          </div>
        )}
        {graph && (
          <footer className="hd-foot small" onPointerDown={(e) => e.stopPropagation()}>
            <span className="hd-legend cg-legend" title={`Tinted by commits in the last 7 days; the most any file had is ${graph.maxChurn}`}>
              <i className="cg-churn-swatch" aria-hidden /> commits this week (0–{graph.maxChurn})
            </span>
            <span className="hd-legend cg-legend">
              <i className="cg-live-swatch" aria-hidden /> editing now
            </span>
            <span className="hd-last muted">
              {editing.length
                ? editing.map((e, k) => (
                    <span key={e.branch}>
                      {k > 0 && ', '}
                      <button
                        type="button"
                        className={`cg-editor${chatOpen && e.chat === chatOpen ? ' is-on' : ''}`}
                        disabled={!e.chat}
                        aria-pressed={e.chat ? chatOpen === e.chat : undefined}
                        onClick={() => openEditor(e)}
                        title={e.chat ? `${chatOpen === e.chat ? 'Close' : 'Open'} ${e.name}’s chat under the side pane (${e.branch})` : `No chat found working in ${e.branch}`}
                      >
                        {e.name}
                      </button>
                    </span>
                  ))
                : 'No agent is editing a file'}{' '}
              · {codeSummary(graph, live)}
            </span>
          </footer>
        )}
        {layout && (
          <div className="hd-zoom" role="group" aria-label="Zoom">
            <button type="button" className="icon-btn" onClick={() => zoomBy(0.8)} disabled={camera.k <= ZOOM_MIN + 0.001} title={camera.k <= ZOOM_MIN + 0.001 ? 'Zoomed out as far as it goes' : 'Zoom out (⌘−)'} aria-label="Zoom out">
              −
            </button>
            <span className="hd-zoom-pct" aria-live="polite">
              {Math.round(camera.k * 100)}%
            </span>
            <button type="button" className="icon-btn" onClick={() => zoomBy(1.25)} disabled={camera.k >= ZOOM_MAX - 0.001} title={camera.k >= ZOOM_MAX - 0.001 ? 'Zoomed in as far as it goes' : 'Zoom in (⌘+)'} aria-label="Zoom in">
              +
            </button>
            <button type="button" className="icon-btn" onClick={reset} disabled={!camera.user} title={camera.user ? 'Fit the whole graph (⌘0)' : 'Already fits the whole graph'} aria-label="Fit the whole graph">
              <Icon name="expand" size={12} />
            </button>
          </div>
        )}
      </div>
      <ContextMenu
          at={graph ? menu : null}
          onClose={() => setMenu(null)}
          items={menu && graph ? [
            { label: 'Open in the File explorer', key: 'o', run: () => open(menu.i) },
            ...(editors.get(graph.files[menu.i].path) ?? []).filter((e) => e.chat).map((e) => ({ label: `Open ${e.name}’s chat`, run: () => openEditor(e) })),
            { label: 'Copy path', key: 'c', separator: true, run: () => void navigator.clipboard.writeText(`${graph.root}/${graph.files[menu.i].path}`) },
            { label: 'Copy relative path', key: 'r', run: () => void navigator.clipboard.writeText(graph.files[menu.i].path) }
          ] : []}
        />
    </div>
  )
}

function TipList({ label, tone, items }: { label: string; tone: 'out' | 'in'; items: string[] }) {
  return (
    <div className={`cg-tip-list is-${tone}`}>
      <span className="cg-tip-label">
        {label} {items.length}
      </span>
      {items.length ? items.map((p) => <span key={p}>{baseName(p)}</span>) : <span className="muted">nothing in the repo</span>}
    </div>
  )
}

const FileNode = memo(function FileNode({
  i,
  path,
  lines,
  churn,
  tint,
  x,
  y,
  w,
  h,
  rel,
  picked,
  editors,
  onHover,
  onOpen,
  onMenu
}: {
  i: number
  path: string
  lines: number
  churn: number
  tint: number
  x: number
  y: number
  w: number
  h: number
  rel: 'self' | 'out' | 'in' | 'both' | 'none' | null
  picked: boolean
  editors: Editor[] | undefined
  onHover: (i: number | null) => void
  onOpen: (i: number) => void
  onMenu: (i: number, x: number, y: number) => void
}) {
  const who = editors?.map((e) => `${e.name} is editing it (${e.branch})`).join('\n')
  return (
    <button
      type="button"
      tabIndex={-1}
      className={`cg-node${picked ? ' is-picked' : ''}${editors?.length ? ' is-live' : ''}`}
      data-rel={rel ?? undefined}
      style={{ transform: `translate(${x}px, ${y}px)`, width: w, height: h, '--churn': tint } as CSSProperties}
      onPointerEnter={() => onHover(i)}
      onPointerLeave={() => onHover(null)}
      onClick={() => onOpen(i)}
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu(i, e.clientX, e.clientY)
      }}
      title={`${path}\n${lines.toLocaleString()} lines · ${churn} commit${churn === 1 ? '' : 's'} this week${who ? `\n${who}` : ''}\nClick to open it in the File explorer`}
    >
      {editors?.slice(0, 2).map((e) => (e.agent ? <AgentIcon key={e.branch} name={e.agent} size={14} /> : <i key={e.branch} className="cg-live-dot" aria-hidden />))}
      <span className="hd-name">{baseName(path)}</span>
    </button>
  )
})
