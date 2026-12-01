import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { ContextMenu } from '@/components/ContextMenu'
import { usePersistentState } from '@/data/persist'
import { FILTERS, FILTER_KEYS, isFilter, listOf, statsOf, type Filter } from '@/data/traces'
import { usePolled } from '@/data/polled'
import type { MenuItem } from '@/data/menu'
import { KIND_LABEL, type Span, type TraceStats, type TraceSummary } from '../../../shared/trace'

const ROWS_SHOWN = 12
const MAX_SPANS = 3000
const cache = new Map<string, Span[]>()

const ms = (v: number) => (v < 1 ? `${v.toFixed(2)} ms` : v < 1000 ? `${Math.round(v)} ms` : v < 60_000 ? `${(v / 1000).toFixed(2)} s` : `${Math.floor(v / 60_000)}m ${Math.round((v % 60_000) / 1000)}s`)
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
const bytes = (b: number) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`)

function load(id: string): Promise<Span[]> {
  const hit = cache.get(id)
  if (hit) return Promise.resolve(hit)
  return window.neurath.call<Span[]>('trace.get', id).then((spans) => {
    if (spans.length) cache.set(id, spans)
    if (cache.size > 40) cache.delete(cache.keys().next().value!)
    return spans
  })
}

export function TracesScreen({ trace, demo }: { trace?: string; demo: boolean }) {
  if (demo) return <p className="convs-empty muted">Traces are this machine’s own record of what Neurath did, so they aren’t part of the demo.</p>
  return (
    <div className="tr-screen">
      <TracesPanel initial={trace} screen />
    </div>
  )
}

export function TracesPanel({ initial, screen = false }: { initial?: string; screen?: boolean } = {}) {
  const [saved, setFilter] = usePersistentState<Filter>('traces.filter', 'send')
  const filter = isFilter(saved) ? saved : 'send'
  const [open, setOpen] = usePersistentState<string | null>('traces.open', null)
  useEffect(() => {
    if (initial) setOpen(initial)
  }, [initial, setOpen])
  const [more, setMore] = useState(false)
  const list = usePolled(`trace.list:${filter}`, () => listOf(filter), 30_000)
  const stats = usePolled('trace.stats', statsOf, 60_000, false)
  const rows = list.value ?? []
  const shown = more ? rows : rows.slice(0, ROWS_SHOWN)
  const listRef = useRef<HTMLUListElement>(null)
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null)
  useEffect(() => {
    for (const r of rows.slice(0, ROWS_SHOWN)) void load(r.trace).catch(() => undefined)
  }, [rows])
  const focusRow = (i: number) => listRef.current?.querySelectorAll<HTMLElement>('[role="option"]')[i]?.focus()
  const pick = (i: number) => {
    const r = shown[Math.max(0, Math.min(shown.length - 1, i))]
    if (!r) return
    setOpen(r.trace)
    focusRow(shown.indexOf(r))
  }
  const at = shown.findIndex((r) => r.trace === open)
  const onKey = (e: KeyboardEvent) => {
    const keys: Record<string, () => void> = {
      ArrowDown: () => pick(at + 1),
      ArrowUp: () => pick(at - 1),
      Home: () => pick(0),
      End: () => pick(shown.length - 1),
      Escape: () => setOpen(null)
    }
    const run = keys[e.key]
    if (!run) return
    e.preventDefault()
    run()
  }
  const rowMenu = (e: MouseEvent, r: TraceSummary) => {
    e.preventDefault()
    setMenu({
      at: { x: e.clientX, y: e.clientY },
      items: [
        { label: 'Open trace', action: 'local', run: () => setOpen(r.trace) },
        { label: 'Copy trace id', action: 'local', run: () => void navigator.clipboard.writeText(r.trace) },
        { label: 'Copy spans as JSON', action: 'local', run: () => void load(r.trace).then((s) => navigator.clipboard.writeText(JSON.stringify(s, null, 1))) }
      ]
    })
  }
  return (
    <section className="sp-section tr" aria-label="Traces">
      <div className="tr-head">
        {screen ? (
          <h1 className="tr-title">Traces</h1>
        ) : (
          <h4 className="sp-h">
            Traces{' '}
            <a className="tr-wide" href={`#/traces${open ? `/${encodeURIComponent(open)}` : ''}`} title="Open Traces as a screen of its own, wider">
              Open wide
            </a>
          </h4>
        )}
        <div className="tr-filters" role="radiogroup" aria-label="Show">
          {FILTER_KEYS.map((f) => (
            <button key={f} type="button" role="radio" aria-checked={f === filter} className={`btn btn-sm tr-filter${f === filter ? ' is-on' : ''}`} title={FILTERS[f].title} data-action="local" onClick={() => setFilter(f)}>
              {FILTERS[f].label}
            </button>
          ))}
        </div>
      </div>
      <StatsLine stats={stats.value} />
      {list.error && (
        <p className="hx-agents-error small">
          Can’t read traces: {list.error}{' '}
          <button type="button" className="btn btn-sm" data-action="local" onClick={() => void list.reload()}>
            Try again
          </button>
        </p>
      )}
      {!list.error && list.value === null && <p className="muted small">Reading traces…</p>}
      {list.value !== null && rows.length === 0 && <p className="muted small">Nothing here yet. {filter === 'send' ? 'Send a message and it shows here, from Enter to its first token.' : 'Traces appear as Neurath works; try another filter.'}</p>}
      {rows.length > 0 && (
        <ul className="tr-list" role="listbox" aria-label="Traces" ref={listRef} onKeyDown={onKey}>
          {shown.map((r, i) => (
            <li
              key={r.trace}
              role="option"
              aria-selected={r.trace === open}
              tabIndex={r.trace === open || (at < 0 && i === 0) ? 0 : -1}
              className={`tr-row${r.trace === open ? ' is-open' : ''}`}
              title={`${KIND_LABEL[r.kind]} on ${r.host} at ${new Date(r.start).toLocaleString()} · ${r.spans} spans${r.chat ? ` · chat ${r.chat}` : ''}`}
              onClick={() => setOpen(r.trace === open ? null : r.trace)}
              onContextMenu={(e) => rowMenu(e, r)}
            >
              <span className="tr-when">{clock(r.start)}</span>
              <span className="tr-kind" data-kind={r.kind}>
                {KIND_LABEL[r.kind]}
              </span>
              <span className="tr-name sp-ellipsis">{r.name}</span>
              <span className="tr-n muted">{r.spans}</span>
              <span className={`sp-time${!r.ok ? ' is-slow' : ''}`}>{ms(r.dur)}</span>
            </li>
          ))}
        </ul>
      )}
      {rows.length > ROWS_SHOWN && (
        <button type="button" className="btn btn-sm tr-more" data-action="local" onClick={() => setMore(!more)}>
          {more ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
      {open && <Waterfall key={open} id={open} onClose={() => (setOpen(null), focusRow(Math.max(0, at)))} />}
      <ContextMenu at={menu?.at ?? null} items={menu?.items ?? []} onClose={() => setMenu(null)} label="Trace" />
    </section>
  )
}

function StatsLine({ stats }: { stats: { here: TraceStats; away: TraceStats | null } | null }) {
  if (!stats?.here || typeof stats.here.spans !== 'number') return null
  const nested = stats.away as (TraceStats & { here?: TraceStats }) | null
  const away = nested && typeof nested.spans === 'number' ? nested : (nested?.here ?? null)
  const line = (s: TraceStats) =>
    `${s.host}: ${s.spans.toLocaleString()} spans in ${bytes(s.bytes)}${s.bytesPerSpan !== null ? `, ${s.bytesPerSpan} B each` : ''}${s.otlpBytesPerSpan !== null ? ` (OpenTelemetry JSON: ${s.otlpBytesPerSpan} B, gzipped ${s.otlpGzipBytesPerSpan ?? '?'} B)` : ''}${s.wrapperUs !== null ? ` · tracer ${s.wrapperUs} µs a span` : ''}${s.counted ? ` · ${s.counted.toLocaleString()} unchanged polls counted` : ''}`
  return (
    <p className="muted small tr-stats" title={`Kept on this machine only: ${stats.here.dir}. Seven days and 500 MB per host, oldest day first.`}>
      {line(stats.here)}
      {away && (
        <>
          <br />
          {line(away)}
        </>
      )}
    </p>
  )
}

interface Row {
  s: Span
  depth: number
  kids: number
}

function rowsOf(spans: Span[], folded: Set<string>): Row[] {
  const ids = new Set(spans.map((s) => s.id))
  const kids = new Map<string | null, Span[]>()
  for (const s of spans) {
    const p = s.parent && ids.has(s.parent) ? s.parent : null
    const list = kids.get(p)
    if (list) list.push(s)
    else kids.set(p, [s])
  }
  const out: Row[] = []
  const walk = (parent: string | null, depth: number) => {
    for (const s of (kids.get(parent) ?? []).sort((a, b) => a.start - b.start)) {
      if (out.length >= MAX_SPANS) return
      const n = kids.get(s.id)?.length ?? 0
      out.push({ s, depth, kids: n })
      if (n && !folded.has(s.id)) walk(s.id, depth + 1)
    }
  }
  walk(null, 0)
  return out
}

function Waterfall({ id, onClose }: { id: string; onClose: () => void }) {
  const [spans, setSpans] = useState<Span[] | null>(() => cache.get(id) ?? null)
  const [error, setError] = useState<string | null>(null)
  const [folded, setFolded] = useState<Set<string>>(() => new Set())
  const [focus, setFocus] = useState(0)
  const [openedMs, setOpenedMs] = useState<number | null>(null)
  const asked = useRef(performance.now())
  const ref = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null)
  useEffect(() => {
    if (spans) return
    let live = true
    load(id).then(
      (s) => live && setSpans(s),
      (e: Error) => live && setError(e.message)
    )
    return () => {
      live = false
    }
  }, [id, spans])
  useLayoutEffect(() => {
    if (spans && openedMs === null) setOpenedMs(Math.round(performance.now() - asked.current))
  }, [spans, openedMs])
  const rows = useMemo(() => (spans ? rowsOf(spans, folded) : []), [spans, folded])
  if (error) return <p className="hx-agents-error small">Can’t open this trace: {error}</p>
  if (!spans) return <p className="muted small tr-wf-wait">Opening the trace…</p>
  if (!spans.length) return <p className="muted small">This trace is no longer stored (traces are kept 7 days), or its host is unreachable.</p>
  const t0 = Math.min(...spans.map((s) => s.start))
  const total = Math.max(0.001, Math.max(...spans.map((s) => s.start + s.dur)) - t0)
  const toggle = (sid: string) =>
    setFolded((f) => {
      const n = new Set(f)
      if (n.has(sid)) n.delete(sid)
      else n.add(sid)
      return n
    })
  const move = (i: number) => {
    const next = Math.max(0, Math.min(rows.length - 1, i))
    setFocus(next)
    ref.current?.querySelectorAll<HTMLElement>('[role="treeitem"]')[next]?.focus()
  }
  const onKey = (e: KeyboardEvent) => {
    const r = rows[focus]
    const keys: Record<string, () => void> = {
      ArrowDown: () => move(focus + 1),
      ArrowUp: () => move(focus - 1),
      Home: () => move(0),
      End: () => move(rows.length - 1),
      ArrowLeft: () => r && r.kids && !folded.has(r.s.id) && toggle(r.s.id),
      ArrowRight: () => r && r.kids && folded.has(r.s.id) && toggle(r.s.id),
      Enter: () => r && r.kids && toggle(r.s.id),
      Escape: onClose
    }
    const run = keys[e.key]
    if (!run) return
    e.preventDefault()
    e.stopPropagation()
    run()
  }
  const spanMenu = (e: MouseEvent, s: Span) => {
    e.preventDefault()
    setMenu({
      at: { x: e.clientX, y: e.clientY },
      items: [
        { label: 'Copy name', action: 'local', run: () => void navigator.clipboard.writeText(s.name) },
        { label: 'Copy span as JSON', action: 'local', run: () => void navigator.clipboard.writeText(JSON.stringify(s, null, 1)) },
        { label: folded.has(s.id) ? 'Unfold' : 'Fold', action: 'local', disabled: rows.find((r) => r.s.id === s.id)?.kids ? undefined : 'Nothing under this span', run: () => toggle(s.id) },
        { label: 'Close trace', action: 'local', run: onClose }
      ]
    })
  }
  const ticks = [0, 0.25, 0.5, 0.75, 1]
  return (
    <div className="tr-wf" ref={ref} role="tree" aria-label="Span waterfall" onKeyDown={onKey}>
      <div className="tr-wf-head">
        <span className="muted small">
          {spans.length} spans · {ms(total)}
          {openedMs !== null ? ` · opened in ${openedMs} ms` : ''}
        </span>
        <div className="tr-axis" aria-hidden>
          {ticks.map((t) => (
            <span key={t} style={{ left: `${t * 100}%` }}>
              {ms(t * total)}
            </span>
          ))}
        </div>
      </div>
      {rows.map((r, i) => {
        const s = r.s
        const left = ((s.start - t0) / total) * 100
        const width = Math.max(0.15, (s.dur / total) * 100)
        const attrs = Object.entries(s.attrs ?? {})
          .map(([k, v]) => `${k}: ${v}`)
          .join('\n')
        return (
          <div
            key={s.id}
            role="treeitem"
            aria-level={r.depth + 1}
            aria-expanded={r.kids ? !folded.has(s.id) : undefined}
            tabIndex={i === focus ? 0 : -1}
            className={`tr-span${s.ok ? '' : ' is-err'}`}
            data-action="local"
            title={`${KIND_LABEL[s.kind]} on ${s.host}: ${s.name}\n${ms(s.dur)} at +${ms(s.start - t0)}${attrs ? `\n${attrs}` : ''}`}
            onFocus={() => setFocus(i)}
            onClick={() => r.kids && toggle(s.id)}
            onContextMenu={(e) => spanMenu(e, s)}
          >
            <span className="tr-label" style={{ paddingLeft: `${r.depth * 12}px` }}>
              <span className="tr-caret" aria-hidden>
                {r.kids ? (folded.has(s.id) ? '▸' : '▾') : ''}
              </span>
              <span className="tr-kind" data-kind={s.kind}>
                {s.kind}
              </span>
              <span className="sp-ellipsis">{s.name}</span>
            </span>
            <span className="tr-lane">
              <span className="tr-bar" data-kind={s.kind} style={{ left: `${left}%`, width: `${width}%` }} />
              <span className="tr-dur" style={left + width > 80 ? { right: `${100 - left}%`, paddingRight: 4 } : { left: `${left + width}%`, paddingLeft: 4 }}>
                {ms(s.dur)}
              </span>
            </span>
          </div>
        )
      })}
      {spans.length > MAX_SPANS && <p className="muted small">Showing the first {MAX_SPANS} of {spans.length} spans.</p>}
      <ContextMenu at={menu?.at ?? null} items={menu?.items ?? []} onClose={() => setMenu(null)} label="Span" />
    </div>
  )
}
