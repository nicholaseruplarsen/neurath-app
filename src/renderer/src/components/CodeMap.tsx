import { useMemo, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { AgentIcon } from '@/components/AgentAvatar'
import { ContextMenu } from '@/components/ContextMenu'
import { PaneResizer } from '@/components/PaneResizer'
import { usePersistentState } from '@/data/persist'
import { useDiagram } from '@/data/diagram'
import { editorsByFile, neighbours, step, useChunked, useCodeGraph, useCodeLive, type Editor } from '@/data/code-graph'
import {
  AGE_STEPS,
  AREAS,
  COLOUR_KEY,
  COLOUR_MODES,
  PANEL_KEY,
  PANEL_OPEN_KEY,
  SIZE_KEY,
  SIZE_MODES,
  areaOf,
  compact,
  tokenNote,
  tokensOf,
  fanIn,
  figure,
  filesUnder,
  findFolder,
  folderTree,
  layoutMap,
  pickedKey,
  rootKey,
  shortPath,
  since,
  trail,
  useBoxSize,
  useFileHistory,
  warmth,
  weigh,
  worthALook,
  type ColourMode,
  type SizeMode
} from '@/data/code-map'
import { openInExplorer } from '@/data/venture'
import { gridKeys, toggleChatInPane, type Pane } from '@/data/task-links'
import type { CodeGraph } from '../../../shared/code-graph'

export function CodeMap({ pane, placement, switcher }: { pane: Pane; placement: 'top' | 'side'; switcher: ReactNode }) {
  const { value: graph, error, reload } = useCodeGraph()
  const { value: live } = useCodeLive()
  const { value: diagram } = useDiagram()
  const editors = useMemo(() => editorsByFile(live, diagram?.nodes), [live, diagram])
  const [chosen, setSize] = usePersistentState<SizeMode>(SIZE_KEY, 'traffic')
  const sizeModes = SIZE_MODES.map((m) => ({ ...m, off: m.id === 'tokens' && graph && !graph.tokenizer ? tokenNote(graph) : undefined }))
  const size: SizeMode = sizeModes.find((m) => m.id === chosen)?.off ? 'lines' : chosen
  const [colour, setColour] = usePersistentState<ColourMode>(COLOUR_KEY, 'area')
  const [panelW, setPanelW] = usePersistentState<number | null>(PANEL_KEY, null)
  const [panelOpen, setPanelOpen] = usePersistentState(PANEL_OPEN_KEY, true)
  const [rootPath, setRootPath] = usePersistentState<string>(rootKey(pane, placement), '')
  const [picked, setPicked] = usePersistentState<string | null>(pickedKey(pane, placement), null)
  const [menu, setMenu] = useState<{ x: number; y: number; i: number } | null>(null)
  const [boxRef, box] = useBoxSize()

  const tree = useMemo(() => (graph ? folderTree(graph) : null), [graph])
  const importers = useMemo(() => (graph ? fanIn(graph.files) : []), [graph])
  const root = (tree && findFolder(tree, rootPath)) ?? tree
  const tiles = useMemo(() => {
    if (!graph || !root || !box.w || !box.h) return []
    return layoutMap(root, (i) => weigh(graph.files[i], size, importers[i], editors.has(graph.files[i].path)), box.w, box.h)
  }, [graph, root, size, importers, editors, box.w, box.h])
  const fileTiles = useMemo(() => tiles.filter((t) => t.kind === 'file'), [tiles])
  const drawn = useChunked(tiles.length)
  const pickedIndex = graph && picked ? graph.files.findIndex((f) => f.path === picked) : -1
  const near = useMemo(() => (graph && pickedIndex >= 0 ? neighbours(graph.files, pickedIndex) : null), [graph, pickedIndex])
  const related = useMemo(() => new Set([...(near?.imports ?? []), ...(near?.importers ?? [])]), [near])

  const [chatOpen] = usePersistentState<string | null>(gridKeys(pane).selected, null)
  const openEditor = (e: Editor) => e.chat && toggleChatInPane({ id: e.chat, title: e.name, cwd: e.cwd }, pane)
  const open = (i: number) => graph && openInExplorer(`${graph.root}/${graph.files[i].path}`, false)
  const pick = (i: number | null) => setPicked(i === null || !graph ? null : graph.files[i].path)
  const reveal = (i: number) => {
    if (!graph) return
    const p = shortPath(graph.files[i].path)
    if (rootPath && !p.startsWith(`${rootPath}/`)) setRootPath('')
    pick(i)
  }
  const up = () => tree && root && root.path && setRootPath(trail(tree, root.path).at(-2)?.path ?? '')
  const cycle = <T,>(list: { id: T }[], now: T) => list[(list.findIndex((x) => x.id === now) + 1) % list.length].id

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (!graph || e.metaKey || e.ctrlKey || e.altKey) return
    const at = fileTiles.findIndex((t) => t.id === pickedIndex)
    const move = { ArrowUp: 'ArrowUp', k: 'ArrowUp', ArrowDown: 'ArrowDown', j: 'ArrowDown', ArrowLeft: 'ArrowLeft', h: 'ArrowLeft', ArrowRight: 'ArrowRight', l: 'ArrowRight' }[e.key] as 'ArrowUp' | undefined
    if (move && fileTiles.length) pick(fileTiles[at < 0 ? 0 : step(fileTiles.map((t) => t.box), at, move)].id as number)
    else if (e.key === 'Home' && fileTiles.length) pick(fileTiles[0].id as number)
    else if (e.key === 'End' && fileTiles.length) pick(fileTiles.at(-1)!.id as number)
    else if (e.key === 'Enter' && pickedIndex >= 0) open(pickedIndex)
    else if (e.key === 'Escape' && pickedIndex >= 0) pick(null)
    else if ((e.key === 'Backspace' || e.key === 'u') && root?.path) up()
    else if (e.key === 't') setSize(cycle(sizeModes.filter((m) => !m.off), size))
    else if (e.key === 'c') setColour(cycle(COLOUR_MODES, colour))
    else if (e.key === 'p') setPanelOpen(!panelOpen)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const crumbs = tree && root ? trail(tree, root.path) : []
  const mode = (
    <div className="cm-tools">
      {switcher}
      <span className="view-switch cm-switch" role="radiogroup" aria-label="Size by">
        {sizeModes.map((m) => (
          <button key={m.id} type="button" role="radio" aria-checked={size === m.id} className={size === m.id ? 'is-on' : undefined} disabled={!!m.off}onClick={() => setSize(m.id)} title={m.off ?? `${m.about}${m.id === 'tokens' && graph ? `; ${tokenNote(graph)}` : ''} (t)`}>
            {m.label}
          </button>
        ))}
      </span>
      <span className="view-switch cm-switch" role="radiogroup" aria-label="Colour by">
        {COLOUR_MODES.map((m) => (
          <button key={m.id} type="button" role="radio" aria-checked={colour === m.id} className={colour === m.id ? 'is-on' : undefined} onClick={() => setColour(m.id)} title={`${m.about} (c)`}>
            {m.label}
          </button>
        ))}
      </span>
      <nav className="cm-crumbs" aria-label="Folder shown">
        {crumbs.map((d, k) => (
          <span key={d.path}>
            {k > 0 && <span className="cm-crumb-sep">/</span>}
            <button type="button" className="cm-crumb" disabled={k === crumbs.length - 1} onClick={() => setRootPath(d.path)} title={k === crumbs.length - 1 ? 'The folder shown' : `Show ${d.path || 'the whole repo'} (⌫ goes up)`}>
              {d.name}
            </button>
          </span>
        ))}
      </nav>
      <button type="button" className={`cm-panel-toggle${panelOpen ? ' is-on' : ''}`} aria-pressed={panelOpen} onClick={() => setPanelOpen(!panelOpen)} title={panelOpen ? 'Hide the details panel (p)' : 'Show the details panel (p)'}>
        Details
      </button>
    </div>
  )

  if (!graph || !tree || !root)
    return (
      <div className="cm">
        {mode}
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
      </div>
    )

  const now = Date.now()
  return (
    <div className="cm">
      {mode}
      <div className="cm-body" style={{ '--cm-panel': `${panelW ?? 280}px` } as CSSProperties}>
        <div className="cm-map-wrap">
          <div
            className={`cm-map${pickedIndex >= 0 ? ' has-pick' : ''}`}
            ref={boxRef}
            tabIndex={0}
            role="tree"
            aria-label="Code map: arrow keys or hjkl move between files, Enter opens one, ⌫ goes up a folder, t changes the size, c the colour"
            onKeyDown={onKeyDown}
            onClick={(e) => e.target === e.currentTarget && pick(null)}
          >
            {!graph.files.length && <p className="hd-empty muted small">No source files in {graph.root}.</p>}
            {(drawn < tiles.length ? tiles.slice(0, drawn) : tiles).map((t) => {
              const s = { transform: `translate(${t.box.x}px, ${t.box.y}px)`, width: t.box.w, height: t.box.h } as CSSProperties
              if (t.kind === 'folder')
                return (
                  <div key={`d:${t.id}`} className="cm-folder" data-depth={Math.min(t.depth, 3)} style={s}>
                    {t.label && (
                      <button type="button" className="cm-folder-name" onClick={() => setRootPath(t.id as string)} title={`${t.id}: show only this folder`}>
                        <span>{t.name}</span>
                        <span className="cm-folder-figure">{folderFigure(graph, findFolder(tree, t.id as string), size, importers)}</span>
                      </button>
                    )}
                  </div>
                )
              const i = t.id as number
              const f = graph.files[i]
              const who = editors.get(f.path)
              const area = areaOf(f.path)
              const tone = colour === 'area' ? null : warmth(f, colour, graph.maxChurn, now)
              return (
                <button
                  key={f.path}
                  type="button"
                  tabIndex={-1}
                  role="treeitem"
                  aria-selected={i === pickedIndex}
                  className={`cm-tile${i === pickedIndex ? ' is-picked' : ''}${related.has(i) ? ' is-related' : ''}${who ? ' is-live' : ''}`}
                  data-area={area}
                  data-tone={colour === 'area' ? undefined : colour}
                  style={{ ...s, '--warm': tone ?? 0 } as CSSProperties}
                  onClick={() => pick(i === pickedIndex ? null : i)}
                  onDoubleClick={() => open(i)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    pick(i)
                    setMenu({ x: e.clientX, y: e.clientY, i })
                  }}
                  title={`${shortPath(f.path)}\n${f.lines.toLocaleString()} lines${f.tokens === null ? '' : ` · ${f.tokens.toLocaleString()} ≈ Claude tokens`} · ${f.churn} commit${f.churn === 1 ? '' : 's'} this week · imported by ${importers[i]} · last commit ${since(f.touched, now)}${who ? `\n${who.map((e) => `${e.name} is editing it`).join('\n')}` : ''}\nClick to select · double-click to open`}
                >
                  {t.label && (
                    <>
                      {who?.slice(0, 2).map((e) => (e.agent ? <AgentIcon key={e.branch} name={e.agent} size={13} /> : <i key={e.branch} className="cg-live-dot" aria-hidden />))}
                      <span className="cm-tile-name">{f.path.slice(f.path.lastIndexOf('/') + 1)}</span>
                      {t.box.h >= 30 && <span className="cm-tile-figure">{figure(f, size, importers[i])}</span>}
                    </>
                  )}
                </button>
              )
            })}
          </div>
          <footer className="cm-foot small">
            <Legend colour={colour} maxChurn={graph.maxChurn} />
            <span className="cm-keys muted" aria-hidden>
              <kbd>hjkl</kbd> move <kbd>⏎</kbd> open <kbd>⌫</kbd> up <kbd>t</kbd> size <kbd>c</kbd> colour <kbd>p</kbd> panel
            </span>
          </footer>
        </div>
        {panelOpen && (
          <aside className="cm-panel" aria-label="Details">
            <PaneResizer setWidth={setPanelW} label="Resize the details panel" min={220} keep={320} />
            <div className="cm-panel-scroll">
            {pickedIndex >= 0 ? (
              <FilePanel
                graph={graph}
                i={pickedIndex}
                size={size}
                importers={importers}
                editors={editors.get(graph.files[pickedIndex].path) ?? []}
                chatOpen={chatOpen}
                onEditor={openEditor}
                onOpen={() => open(pickedIndex)}
                onPick={reveal}
                onClose={() => pick(null)}
              />
            ) : (
              <FolderPanel graph={graph} under={filesUnder(root)} name={root.path || 'neurath'} size={size} importers={importers} editors={editors} chatOpen={chatOpen} onEditor={openEditor} onPick={reveal} />
            )}
            </div>
          </aside>
        )}
      </div>
      <ContextMenu
        at={menu}
        onClose={() => setMenu(null)}
        items={
          menu
            ? [
                { label: 'Open in the File explorer', key: 'o', run: () => open(menu.i) },
                ...(editors.get(graph.files[menu.i].path) ?? []).filter((e) => e.chat).map((e) => ({ label: `Open ${e.name}’s chat`, run: () => openEditor(e) })),
                { label: 'Show its folder', run: () => setRootPath(shortPath(graph.files[menu.i].path).split('/').slice(0, -1).join('/')), disabled: findFolder(tree, shortPath(graph.files[menu.i].path).split('/').slice(0, -1).join('/')) ? undefined : 'Its folder is joined to the one above' },
                { label: 'Copy path', key: 'c', separator: true, run: () => void navigator.clipboard.writeText(`${graph.root}/${graph.files[menu.i].path}`) },
                { label: 'Copy relative path', key: 'r', run: () => void navigator.clipboard.writeText(graph.files[menu.i].path) }
              ]
            : []
        }
      />
    </div>
  )
}

function folderFigure(g: CodeGraph, d: ReturnType<typeof findFolder>, size: SizeMode, importers: number[]): string {
  if (!d) return ''
  const under = filesUnder(d)
  if (size === 'lines') return compact(under.reduce((n, i) => n + g.files[i].lines, 0))
  if (size === 'tokens') return compact(under.reduce((n, i) => n + tokensOf(g.files[i]), 0))
  if (size === 'imports') return `←${under.reduce((n, i) => n + importers[i], 0)}`
  const c = under.reduce((n, i) => n + g.files[i].churn, 0)
  return c ? `${c}×` : ''
}

function Legend({ colour, maxChurn }: { colour: ColourMode; maxChurn: number }) {
  if (colour === 'area')
    return (
      <span className="cm-legend">
        {AREAS.map((a) => (
          <span key={a.id}>
            <i className="cm-swatch" data-area={a.id} aria-hidden /> {a.label}
          </span>
        ))}
        <span>
          <i className="cg-live-swatch cm-live-swatch" aria-hidden /> editing now
        </span>
      </span>
    )
  return (
    <span className="cm-legend">
      <i className="cm-ramp" data-tone={colour} aria-hidden />
      <span className="muted">{colour === 'heat' ? `0 → ${maxChurn} commits this week` : `${AGE_STEPS.at(-1)} → ${AGE_STEPS[0]}`}</span>
      <span>
        <i className="cg-live-swatch cm-live-swatch" aria-hidden /> editing now
      </span>
    </span>
  )
}

function Editors({ list, chatOpen, onEditor }: { list: Editor[]; chatOpen: string | null; onEditor: (e: Editor) => void }) {
  return (
    <ul className="cm-editors">
      {list.map((e) => (
        <li key={e.branch}>
          <button type="button" className={`cm-editor-btn${chatOpen && e.chat === chatOpen ? ' is-on' : ''}`} disabled={!e.chat} onClick={() => onEditor(e)} title={e.chat ? `${chatOpen === e.chat ? 'Close' : 'Open'} ${e.name}’s chat in the side pane` : `No chat found working in ${e.branch}`}>
            {e.agent ? <AgentIcon name={e.agent} size={16} /> : <i className="cg-live-dot" aria-hidden />}
            <span className="cm-editor-name">{e.name}</span>
            <span className="muted">{since(e.at)}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function FilePanel({
  graph,
  i,
  size,
  importers,
  editors,
  chatOpen,
  onEditor,
  onOpen,
  onPick,
  onClose
}: {
  graph: CodeGraph
  i: number
  size: SizeMode
  importers: number[]
  editors: Editor[]
  chatOpen: string | null
  onEditor: (e: Editor) => void
  onOpen: () => void
  onPick: (i: number) => void
  onClose: () => void
}) {
  const f = graph.files[i]
  const near = neighbours(graph.files, i)
  const { commits, error } = useFileHistory(f.path)
  const share =
    size === 'lines'
      ? f.lines / Math.max(1, ...graph.files.map((x) => x.lines))
      : size === 'tokens'
        ? tokensOf(f) / Math.max(1, ...graph.files.map(tokensOf))
        : size === 'imports'
          ? importers[i] / Math.max(1, ...importers)
          : f.churn / Math.max(1, graph.maxChurn)
  const big = size === 'lines' ? f.lines.toLocaleString() : size === 'tokens' ? tokensOf(f).toLocaleString() : size === 'imports' ? String(importers[i]) : String(f.churn)
  const unit = size === 'lines' ? 'lines' : size === 'tokens' ? '≈ Claude tokens' : size === 'imports' ? `file${importers[i] === 1 ? '' : 's'} import it` : `commit${f.churn === 1 ? '' : 's'} this week`
  return (
    <div className="cm-panel-body">
      <div className="cm-panel-label">Selection</div>
      <div className="cm-panel-title" data-area={areaOf(f.path)}>
        <span className="cm-title-text" title={f.path}>
          {f.path.slice(f.path.lastIndexOf('/') + 1)}
        </span>
        <button type="button" className="icon-btn cm-close" onClick={onClose} aria-label="Clear the selection" title="Clear the selection (Esc)">
          ×
        </button>
      </div>
      <div className="cm-panel-path muted" title={f.path}>
        {shortPath(f.path)}
      </div>
      <div className="cm-big" title={size === 'tokens' ? tokenNote(graph) : undefined}>
        {big} <span>{unit}</span>
      </div>
      <div className="cm-bar" aria-hidden>
        <i style={{ transform: `scaleX(${Math.min(1, share)})` }} />
      </div>
      <dl className="cm-stats">
        <div>
          <dt>Lines</dt>
          <dd>{f.lines.toLocaleString()}</dd>
        </div>
        <div title={tokenNote(graph)}>
          <dt>≈ Claude tokens</dt>
          <dd>{f.tokens === null ? '—' : f.tokens.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Commits, 7 days</dt>
          <dd>{f.churn}</dd>
        </div>
        <div>
          <dt>Imported by</dt>
          <dd>{importers[i]}</dd>
        </div>
        <div>
          <dt>Last commit</dt>
          <dd>{since(f.touched)}</dd>
        </div>
      </dl>
      <div className="cm-actions">
        <button type="button" className="btn btn-sm" onClick={onOpen} title="Open it in the File explorer (⏎)">
          Open
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void navigator.clipboard.writeText(f.path)} title="Copy its path in the repo">
          Copy path
        </button>
      </div>
      {editors.length > 0 && (
        <section>
          <h4 className="cm-panel-label">Editing now</h4>
          <Editors list={editors} chatOpen={chatOpen} onEditor={onEditor} />
        </section>
      )}
      <section>
        <h4 className="cm-panel-label">Recent changes</h4>
        {error ? (
          <p className="muted small">Can’t read its history: {error}</p>
        ) : !commits ? (
          <p className="muted small">Reading its history…</p>
        ) : !commits.length ? (
          <p className="muted small">No commits yet: it is new on dev.</p>
        ) : (
          <ul className="cm-commits">
            {commits.map((c) => (
              <li key={c.sha} title={`${c.sha} · ${new Date(c.at).toLocaleString()}\n${c.subject}`}>
                <span className="cm-commit-subject">{c.subject.replace(/\s*\(#\d+\)\s*$/, '')}</span>
                <span className="muted">
                  {c.pr && c.url ? (
                    <a href={c.url} target="_blank" rel="noreferrer" title={`Open #${c.pr} on GitHub`}>
                      #{c.pr}
                    </a>
                  ) : (
                    c.sha
                  )}{' '}
                  · {since(c.at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <FileList title="Imported by" items={near.importers} graph={graph} onPick={onPick} empty="Nothing in the repo imports it" />
      <FileList title="Imports" items={near.imports} graph={graph} onPick={onPick} empty="It imports nothing in the repo" />
    </div>
  )
}

function FileList({ title, items, graph, onPick, empty }: { title: string; items: number[]; graph: CodeGraph; onPick: (i: number) => void; empty: string }) {
  return (
    <section>
      <h4 className="cm-panel-label">
        {title} <span className="muted">{items.length}</span>
      </h4>
      {items.length ? (
        <ul className="cm-files">
          {items.map((j) => (
            <li key={j}>
              <button type="button" onClick={() => onPick(j)} title={`Select ${shortPath(graph.files[j].path)}`}>
                <i className="cm-swatch" data-area={areaOf(graph.files[j].path)} aria-hidden />
                <span>{shortPath(graph.files[j].path)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">{empty}</p>
      )}
    </section>
  )
}

function FolderPanel({
  graph,
  under,
  name,
  size,
  importers,
  editors,
  chatOpen,
  onEditor,
  onPick
}: {
  graph: CodeGraph
  under: number[]
  name: string
  size: SizeMode
  importers: number[]
  editors: Map<string, Editor[]>
  chatOpen: string | null
  onEditor: (e: Editor) => void
  onPick: (i: number) => void
}) {
  const lines = under.reduce((n, i) => n + graph.files[i].lines, 0)
  const tokens = under.reduce((n, i) => n + tokensOf(graph.files[i]), 0)
  const commits = under.reduce((n, i) => n + graph.files[i].churn, 0)
  const live = under.filter((i) => editors.has(graph.files[i].path))
  const people = new Map<string, Editor>()
  for (const i of live) for (const e of editors.get(graph.files[i].path)!) people.set(e.branch, e)
  return (
    <div className="cm-panel-body">
      <div className="cm-panel-label">Folder</div>
      <div className="cm-panel-title">
        <span className="cm-title-text">{name}</span>
      </div>
      {size === 'tokens' ? (
        <>
          <div className="cm-big" title={tokenNote(graph)}>
            {compact(tokens)} <span>tokens in {under.length} files</span>
          </div>
          <div className="cm-panel-path muted" title={tokenNote(graph)}>
            ≈ Claude tokens (Anthropic’s tokenizer)
          </div>
        </>
      ) : (
        <div className="cm-big">
          {compact(lines)} <span>lines in {under.length} files</span>
        </div>
      )}
      <dl className="cm-stats">
        <div title={tokenNote(graph)}>
          <dt>{size === 'tokens' ? 'Lines' : '≈ Claude tokens'}</dt>
          <dd>{size === 'tokens' ? compact(lines) : graph.tokenizer ? compact(tokens) : '—'}</dd>
        </div>
        <div>
          <dt>Commits, 7 days</dt>
          <dd>{commits}</dd>
        </div>
        <div>
          <dt>Being edited</dt>
          <dd>{live.length}</dd>
        </div>
      </dl>
      {people.size > 0 && (
        <section>
          <h4 className="cm-panel-label">Editing now</h4>
          <Editors list={[...people.values()]} chatOpen={chatOpen} onEditor={onEditor} />
        </section>
      )}
      {worthALook(graph, under, importers, size === 'tokens').map((s) => {
        const max = Math.max(...s.items.map((x) => x.value))
        return (
          <section key={s.title}>
            <h4 className="cm-panel-label" title={s.why}>
              {s.title}
            </h4>
            <ul className="cm-worth">
              {s.items.map((x) => (
                <li key={x.i}>
                  <button type="button" onClick={() => onPick(x.i)} title={`Select ${shortPath(graph.files[x.i].path)}`}>
                    <span className="cm-worth-name">{shortPath(graph.files[x.i].path)}</span>
                    <span className="cm-worth-value">{x.text}</span>
                    <span className="cm-worth-bar" aria-hidden>
                      <i data-area={areaOf(graph.files[x.i].path)} style={{ transform: `scaleX(${x.value / max})` }} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
