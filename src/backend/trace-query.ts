import type { SendTrace } from '../shared/send-trace'
import type { Span, SpanAttrs, SpanKind, TraceQuery, TraceStats, TraceSummary, TraceTopQuery, TraceTopRow } from '../shared/trace'
import { isListedKind, LISTED_MIN_MS, type Rec } from './trace-store'
import { BOOT, countedCalls, pendingSpans, record, store, traceHost, wrapperUs } from './tracer'

const HOUR_US = 3600e6
const ID = /^([a-z0-9_-]+):(\d+):(\d+)$/i

const idOf = (host: string, boot: number, n: number) => `${host}:${boot}:${n}`

export function toSpan(r: Rec): Span {
  const host = r.host ?? traceHost()
  const boot = r.boot ?? BOOT
  return {
    id: idOf(host, boot, r.n),
    parent: r.parent ? idOf(host, boot, r.parent) : null,
    trace: idOf(host, boot, r.root),
    kind: r.kind,
    name: r.name,
    host,
    start: r.start / 1000,
    dur: r.dur / 1000,
    ok: r.ok,
    ...(r.attrs ? { attrs: r.attrs } : {})
  }
}

const range = (q: TraceQuery): [number, number] => {
  const to = q.until ? q.until * 1000 : Date.now() * 1000
  return [q.since ? q.since * 1000 : to - HOUR_US, to]
}

export function listTraces(q: TraceQuery = {}): TraceSummary[] {
  const [from, to] = range(q)
  const roots = new Map<string, Rec>()
  const sizes = new Map<string, number>()
  const minUs = (q.minMs ?? 0) * 1000
  const indexed = isListedKind(q.kind) || (q.minMs ?? 0) >= LISTED_MIN_MS
  for (const r of indexed ? store.notable(from, to) : store.scan(from, to)) {
    const key = `${r.boot}:${r.root}`
    if (!indexed) sizes.set(key, (sizes.get(key) ?? 0) + 1)
    else if (!r.parent) sizes.set(key, store.spansOf(r))
    if (r.parent || r.n !== r.root) continue
    if (q.kind ? r.kind !== q.kind : r.kind === 'count' || r.kind === 'sample' || r.kind === 'hop') continue
    if (q.name && !r.name.includes(q.name)) continue
    if (q.chat && r.attrs?.ch !== q.chat) continue
    if (r.dur < minUs) continue
    roots.set(key, r)
  }
  return [...roots.entries()]
    .sort((a, b) => b[1].start - a[1].start)
    .slice(0, Math.min(q.limit ?? 50, 500))
    .map(([key, r]) => {
      const s = toSpan(r)
      return { trace: s.id, kind: s.kind, name: s.name, host: s.host, start: s.start, dur: s.dur, ok: s.ok, spans: sizes.get(key) ?? 1, ...(typeof r.attrs?.ch === 'string' ? { chat: r.attrs.ch } : {}), ...(typeof r.attrs?.n === 'string' ? { nonce: r.attrs.n } : {}) }
    })
}

export function traceSpans(id: string): Span[] {
  const m = ID.exec(id)
  if (!m || m[1] !== traceHost()) return []
  const boot = Number(m[2])
  const n = Number(m[3])
  let root: Rec | undefined
  for (const r of store.byNumber(boot, n, n)) {
    root = r
    break
  }
  if (!root) return []
  const top = root.root
  if (top !== n) return traceSpans(idOf(traceHost(), boot, top))
  const out: Rec[] = []
  for (const r of store.scan(root.start, root.start + root.dur + 60e6)) if (r.boot === boot && r.root === n) out.push(r)
  return out.sort((a, b) => a.start - b.start || a.n - b.n).map(toSpan)
}

export function nonceSpans(nonce: string, aroundMs: number): Span[] {
  const at = aroundMs * 1000
  const out: Span[] = []
  for (const r of store.scan(at - 120e6, at + 600e6)) if (r.attrs?.n === nonce && r.kind === 'rpc' && !r.parent) out.push(...traceSpans(idOf(r.host ?? traceHost(), r.boot ?? BOOT, r.n)))
  return out
}

export function turnAfter(chat: string, enterMs: number): Span[] {
  const at = enterMs * 1000
  let best: Rec | undefined
  for (const r of store.scan(at - 5e6, at + 600e6)) if (r.kind === 'turn' && r.attrs?.ch === chat && r.start >= at - 5e6 && (!best || r.start < best.start)) best = r
  return best ? traceSpans(idOf(best.host ?? traceHost(), best.boot ?? BOOT, best.n)) : []
}

export function sendWaterfall(t: SendTrace, calls: Span[], turn: Span[]): Span[] {
  const id = `send:${t.nonce}`
  const hops = [...t.hops].sort((a, b) => a.at - b.at)
  const first = hops[0]?.at ?? t.at
  const turnEnd = turn.filter((s) => !s.parent).map((s) => s.start + s.dur)
  const last = Math.max(first, ...hops.map((h) => h.at), ...turnEnd)
  const during = new Set<string>()
  for (const s of [...calls].sort((a, b) => a.start - b.start)) if (s.start <= last + 1000 && (!s.parent || during.has(s.parent) || !calls.some((c) => c.id === s.parent))) during.add(s.id)
  calls = calls.filter((s) => during.has(s.id))
  const root: Span = { id, parent: null, trace: id, kind: 'send', name: `send${t.text ? ` “${t.text.slice(0, 40)}”` : ''}`, host: 'window', start: first, dur: last - first, ok: !!hops.find((h) => h.k === 'token' || h.k === 'shown'), attrs: { ch: t.chat, n: t.nonce, ...(t.home ? { home: t.home } : {}), ...(t.skew ? { skew: Math.round(t.skew) } : {}) } }
  const segs: Span[] = []
  for (let i = 1; i < hops.length; i++) {
    const a = hops[i - 1]
    const b = hops[i]
    segs.push({ id: `${id}:${i}`, parent: id, trace: id, kind: 'hop', name: `${a.k} → ${b.k}`, host: b.w ?? '', start: a.at, dur: Math.max(0, b.at - a.at), ok: true, ...(b.note ? { attrs: { note: b.note } } : {}) })
  }
  const adopt = (spans: Span[]) => spans.map((s) => (s.parent ? s : { ...s, parent: id }))
  return [root, ...segs, ...adopt(calls), ...adopt(turn)].map((s) => ({ ...s, trace: id }))
}

const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))] ?? 0

export function callerOf(r: Pick<Rec, 'kind' | 'name' | 'attrs'>): string {
  if (typeof r.attrs?.ag === 'string') return `agent:${r.attrs.ag}`
  if (typeof r.attrs?.c === 'string') return r.attrs.c
  if (r.kind === 'count' && r.name.startsWith('rpc headless ')) return 'headless'
  return 'window'
}

export const methodOf = (r: Pick<Rec, 'kind' | 'name'>): string => (r.kind === 'count' ? r.name.replace(/^rpc (headless )?/, '') : r.name.replace(/^poll /, ''))

export function topRows(recs: Iterable<Rec>, q: TraceTopQuery, hostOf: (r: Rec) => string): TraceTopRow[] {
  const group = q.group === 'caller' || q.by === 'caller'
  const names = q.names?.length ? new Set(q.names) : null
  const groups = new Map<string, { kind: SpanKind; name: string; host: string; caller?: string; durs: number[]; n: number; total: number; max: number }>()
  for (const r of recs) {
    const counted = r.kind === 'count' && (group || names) && r.name.startsWith('rpc ')
    if (!counted && (q.kind ? r.kind !== q.kind : r.kind === 'count' || r.kind === 'sample' || r.kind === 'hop')) continue
    if (q.name && !r.name.includes(q.name)) continue
    if (names && !names.has(r.name) && !names.has(methodOf(r))) continue
    if (q.chat && r.attrs?.ch !== q.chat) continue
    const host = hostOf(r)
    if (q.host && host !== q.host) continue
    const kind: SpanKind = counted ? 'rpc' : r.kind
    const name = counted || group ? methodOf(r) : r.name
    const caller = group ? callerOf(r) : undefined
    const key = `${kind}\0${name}\0${host}\0${caller ?? ''}`
    let g = groups.get(key)
    if (!g) groups.set(key, (g = { kind, name, host, ...(caller ? { caller } : {}), durs: [], n: 0, total: 0, max: 0 }))
    if (counted) {
      const calls = Number(r.attrs?.calls) || 0
      g.n += calls
      g.total += Number(r.attrs?.ms) || 0
      g.max = Math.max(g.max, Number(r.attrs?.maxMs) || 0)
    } else {
      const ms = r.dur / 1000
      g.durs.push(ms)
      g.n++
      g.total += ms
      g.max = Math.max(g.max, ms)
    }
  }
  const by = q.by && q.by !== 'caller' ? q.by : 'total'
  const r1 = (x: number) => Math.round(x * 10) / 10
  return [...groups.values()]
    .map((g) => {
      const s = g.durs.sort((a, b) => a - b)
      return { kind: g.kind, name: g.name, host: g.host, ...(g.caller ? { caller: g.caller } : {}), n: g.n, p50: r1(pct(s, 0.5)), p95: r1(pct(s, 0.95)), max: r1(g.max), total: r1(g.total) }
    })
    .sort((a, b) => b[by] - a[by])
    .slice(0, Math.min(q.limit ?? 30, 200))
}

export function topSpans(q: TraceTopQuery = {}): TraceTopRow[] {
  const [from, to] = range(q)
  return topRows(store.scan(from, to), q, (r) => r.host ?? traceHost())
}

export function sendSummaries(q: TraceQuery): TraceSummary[] {
  if (q.kind && q.kind !== 'send') return []
  const [from, to] = range(q)
  const sends = new Map<string, { start: number; end: number; chat: string; text: string; ok: boolean; hops: number }>()
  for (const r of store.notable(from, to)) {
    if (r.kind !== 'hop' || typeof r.attrs?.n !== 'string') continue
    const n = r.attrs.n
    let s = sends.get(n)
    if (!s) sends.set(n, (s = { start: r.start, end: r.start, chat: String(r.attrs.ch ?? ''), text: '', ok: false, hops: 0 }))
    s.start = Math.min(s.start, r.start)
    s.end = Math.max(s.end, r.start)
    s.hops++
    if (typeof r.attrs.t === 'string') s.text = r.attrs.t
    if (r.name === 'token' || r.name === 'shown' || r.name === 'reply') s.ok = true
  }
  return [...sends]
    .filter(([, s]) => (!q.chat || s.chat === q.chat) && (!q.name || `send ${s.text}`.includes(q.name)) && (s.end - s.start) / 1000 >= (q.minMs ?? 0))
    .map(([nonce, s]) => ({ trace: `send:${nonce}`, kind: 'send' as const, name: `send${s.text ? ` “${s.text}”` : ''}`, host: 'window', start: s.start / 1000, dur: (s.end - s.start) / 1000, ok: s.ok, spans: s.hops, chat: s.chat, nonce }))
}

const WINDOW_KINDS = new Set(['frame', 'ui'])
export function ingestWindowSpans(spans: unknown): { kept: number } {
  if (!Array.isArray(spans)) return { kept: 0 }
  let kept = 0
  for (const s of spans.slice(0, 2000) as { k?: unknown; name?: unknown; start?: unknown; dur?: unknown; attrs?: unknown }[]) {
    if (!WINDOW_KINDS.has(String(s?.k)) || typeof s.name !== 'string' || typeof s.start !== 'number' || typeof s.dur !== 'number') continue
    const attrs: SpanAttrs = { src: 'window' }
    if (s.attrs && typeof s.attrs === 'object')
      for (const [k, v] of Object.entries(s.attrs as Record<string, unknown>).slice(0, 12)) if (typeof v === 'number' || typeof v === 'string') attrs[k.slice(0, 16)] = typeof v === 'string' ? v.slice(0, 80) : v
    record(s.k as SpanKind, s.name.slice(0, 80), s.start * 1000, s.dur * 1000, attrs)
    kept++
  }
  return { kept }
}

export function traceStats(): TraceStats {
  const days = store.sizes()
  const spans = days.reduce((s, d) => s + d.spans, 0)
  const bytes = days.reduce((s, d) => s + d.bytes, 0)
  const o = store.otlp()
  return {
    dir: store.dir,
    host: traceHost(),
    days,
    spans,
    bytes,
    bytesPerSpan: spans ? Math.round((bytes / spans) * 100) / 100 : null,
    otlpBytesPerSpan: o ? Math.round((o.json / o.spans) * 10) / 10 : null,
    ...(o ? { otlpGzipBytesPerSpan: Math.round((o.gzip / o.spans) * 10) / 10, measuredSpans: o.spans, oursBytesPerSpanMeasured: Math.round((o.ours / o.spans) * 100) / 100 } : {}),
    wrapperUs: wrapperUs(),
    counted: countedCalls(),
    pending: pendingSpans()
  }
}
