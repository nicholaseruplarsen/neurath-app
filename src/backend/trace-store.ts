import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, unlinkSync, promises as fsp } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { brotliCompress, brotliCompressSync, brotliDecompressSync, constants as Z, gzipSync } from 'node:zlib'
import { SPAN_KINDS, type SpanAttrs, type SpanKind } from '../shared/trace'


export interface Rec {
  n: number
  parent: number
  root: number
  kind: SpanKind
  ok: boolean
  name: string
  start: number
  dur: number
  attrs?: SpanAttrs
  boot?: number
  host?: string
}

const MAGIC = Buffer.from('TRC1').readUInt32LE(0)
const HEADER = 48
const FRAME_SPANS = 4096
const FLUSH_MS = 30_000
const RING = 40_000
export const KEEP_DAYS = 7
export const KEEP_BYTES = 500 * 1024 * 1024

const KIND_CODE = new Map<SpanKind, number>(SPAN_KINDS.map((k, i) => [k, i]))

const LISTED_KINDS = new Set<SpanKind>(['send', 'turn', 'py', 'frame', 'ui', 'boot'])
export const LISTED_MIN_MS = 50
export const isListedKind = (k: SpanKind | undefined): boolean => !!k && (LISTED_KINDS.has(k) || k === 'hop')
export const isNotable = (r: Rec): boolean =>
  r.kind === 'hop' || (!r.parent && r.kind !== 'count' && r.kind !== 'sample' && (LISTED_KINDS.has(r.kind) || r.dur >= LISTED_MIN_MS * 1000 || typeof r.attrs?.n === 'string'))

export function traceDir(): string {
  if (process.env.HARNESS_TRACE_DIR) return process.env.HARNESS_TRACE_DIR
  if (process.env.HARNESS_AGENT_DIR) return join(dirname(process.env.HARNESS_AGENT_DIR), 'traces')
  return join(homedir(), '.neurath', 'traces')
}

class Out {
  buf = Buffer.allocUnsafe(1024)
  len = 0
  private room(n: number) {
    if (this.len + n <= this.buf.length) return
    const next = Buffer.allocUnsafe(Math.max(this.buf.length * 2, this.len + n))
    this.buf.copy(next, 0, 0, this.len)
    this.buf = next
  }
  byte(b: number) {
    this.room(1)
    this.buf[this.len++] = b
  }
  uint(v: number) {
    this.room(8)
    v = Math.max(0, Math.round(v))
    while (v >= 128) {
      this.buf[this.len++] = (v % 128) | 128
      v = Math.floor(v / 128)
    }
    this.buf[this.len++] = v
  }
  int(v: number) {
    v = Math.round(v)
    this.uint(v >= 0 ? v * 2 : -v * 2 - 1)
  }
  bytes(b: Buffer) {
    this.room(b.length)
    b.copy(this.buf, this.len)
    this.len += b.length
  }
  done(): Buffer {
    return this.buf.subarray(0, this.len)
  }
}

class In {
  at = 0
  constructor(readonly buf: Buffer) {}
  byte(): number {
    return this.buf[this.at++]
  }
  uint(): number {
    let v = 0
    let mul = 1
    for (;;) {
      const b = this.buf[this.at++]
      v += (b & 127) * mul
      if (b < 128) return v
      mul *= 128
    }
  }
  int(): number {
    const z = this.uint()
    return z % 2 === 0 ? z / 2 : -(z + 1) / 2
  }
  slice(n: number): Buffer {
    const out = this.buf.subarray(this.at, this.at + n)
    this.at += n
    return out
  }
}

export function encodeBody(host: string, recs: Rec[]): Buffer {
  const dict = new Map<string, number>()
  const words: string[] = []
  const word = (s: string) => {
    let i = dict.get(s)
    if (i === undefined) {
      dict.set(s, (i = words.length))
      words.push(s)
    }
    return i
  }
  const cols = Array.from({ length: 9 }, () => new Out())
  const [ids, parents, roots, kinds, names, starts, durs, attrs, boots] = cols
  let prevN = 0
  let prevStart = 0
  let prevBoot = 0
  for (const r of recs) {
    ids.int(r.n - prevN)
    prevN = r.n
    parents.uint(r.parent ? r.n - r.parent : 0)
    roots.uint(r.root && r.root !== r.n ? r.n - r.root : 0)
    kinds.byte(((KIND_CODE.get(r.kind) ?? 0) << 1) | (r.ok ? 0 : 1))
    names.uint(word(r.name))
    starts.int(r.start - prevStart)
    prevStart = r.start
    durs.uint(r.dur)
    boots.int((r.boot ?? 0) - prevBoot)
    prevBoot = r.boot ?? 0
    const a = r.attrs ? Object.entries(r.attrs) : []
    attrs.uint(a.length)
    for (const [k, v] of a) {
      attrs.uint(word(k))
      if (typeof v === 'number' && Number.isFinite(v)) attrs.uint(Math.abs(Math.round(v)) * 4 + (v < 0 ? 3 : 1))
      else attrs.uint(word(String(v)) * 2)
    }
  }
  const out = new Out()
  out.uint(word(host))
  out.uint(words.length)
  for (const w of words) {
    const b = Buffer.from(w, 'utf8')
    out.uint(b.length)
    out.bytes(b)
  }
  for (const c of cols) {
    const b = c.done()
    out.uint(b.length)
    out.bytes(b)
  }
  return out.done()
}

export function decodeBody(body: Buffer): Rec[] {
  const r = new In(body)
  const hostWord = r.uint()
  const words: string[] = []
  for (let i = r.uint(); i > 0; i--) words.push(r.slice(r.uint()).toString('utf8'))
  const host = words[hostWord]
  const cols = Array.from({ length: 9 }, () => new In(Buffer.from(r.slice(r.uint()))))
  const [ids, parents, roots, kinds, names, starts, durs, attrs, boots] = cols
  const out: Rec[] = []
  let n = 0
  let start = 0
  let boot = 0
  while (ids.at < ids.buf.length) {
    n += ids.int()
    const p = parents.uint()
    const ro = roots.uint()
    const ks = kinds.byte()
    const name = words[names.uint()]
    start += starts.int()
    const dur = durs.uint()
    boot += boots.int()
    let a: SpanAttrs | undefined
    for (let i = attrs.uint(); i > 0; i--) {
      a ??= {}
      const k = words[attrs.uint()]
      const v = attrs.uint()
      a[k] = v % 2 === 0 ? words[v / 2] : v % 4 === 1 ? (v - 1) / 4 : -(v - 3) / 4
    }
    out.push({ n, parent: p ? n - p : 0, root: ro ? n - ro : n, kind: SPAN_KINDS[ks >> 1] ?? 'rpc', ok: (ks & 1) === 0, name, start, dur, attrs: a, boot, host })
  }
  return out
}

function header(body: Buffer, recs: Rec[]): Buffer {
  const h = Buffer.alloc(HEADER)
  let minN = Infinity
  let maxN = 0
  let t0 = Infinity
  let t1 = 0
  for (const r of recs) {
    minN = Math.min(minN, r.n)
    maxN = Math.max(maxN, r.n)
    t0 = Math.min(t0, r.start)
    t1 = Math.max(t1, r.start + r.dur)
  }
  h.writeUInt32LE(MAGIC, 0)
  h.writeUInt32LE(body.length, 4)
  h.writeUInt32LE(recs.length, 8)
  h.writeUInt32LE(recs[0]?.boot ?? 0, 12)
  h.writeDoubleLE(minN, 16)
  h.writeDoubleLE(maxN, 24)
  h.writeDoubleLE(t0, 32)
  h.writeDoubleLE(t1, 40)
  return h
}

export interface FrameHead {
  at: number
  len: number
  n: number
  boot: number
  minN: number
  maxN: number
  t0: number
  t1: number
}

const dayOf = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const BROTLI = { params: { [Z.BROTLI_PARAM_QUALITY]: 9, [Z.BROTLI_PARAM_LGWIN]: 22 } }

export class TraceStore {
  private buffer: Rec[] = []
  private ring: Rec[] = []
  private writing: Promise<void> = Promise.resolve()
  private timer: ReturnType<typeof setInterval> | null = null
  private heads = new Map<string, { size: number; heads: FrameHead[] }>()
  private frames = new Map<string, Rec[]>()
  private lastOtlp: { spans: number; json: number; gzip: number } | null = null
  readonly host: string

  constructor(
    readonly dir: string,
    host: string,
    private readonly on = true
  ) {
    this.host = host
    if (!on) return
    this.findUnindexed()
    setTimeout(() => void this.indexOld().catch(() => undefined), 15_000).unref()
    this.timer = setInterval(() => void this.flush(), FLUSH_MS)
    this.timer.unref()
    setTimeout(() => this.maintain(), 60_000).unref()
    setInterval(() => this.maintain(), 3600_000).unref()
    process.once('exit', () => this.flushSync())
  }

  private notes: Rec[] = []
  private noteKeys = new Set<string>()
  private rootSpans = new Map<string, number>()
  private notesLoaded = false
  private unindexed: { day: string; upTo: number }[] = []

  private note(r: Rec): void {
    const key = `${r.boot}:${r.n}`
    if (this.noteKeys.has(key)) return
    this.noteKeys.add(key)
    this.notes.push(r)
  }

  add(recs: Rec[]): void {
    if (!this.on || !recs.length) return
    const batch = new Map<string, number>()
    for (const r of recs) {
      this.buffer.push(r)
      this.ring.push(r)
      const key = `${r.boot}:${r.root}`
      batch.set(key, (batch.get(key) ?? 0) + 1)
    }
    const fresh = new Set<string>()
    for (const r of recs) {
      if (!isNotable(r)) continue
      this.note(r)
      if (r.parent) continue
      const key = `${r.boot}:${r.n}`
      fresh.add(key)
      this.rootSpans.set(key, batch.get(key) ?? 1)
    }
    for (const [key, n] of batch) {
      const had = this.rootSpans.get(key)
      if (had !== undefined && !fresh.has(key)) this.rootSpans.set(key, had + n)
    }
    if (this.ring.length > RING * 1.25) {
      this.ring = this.ring.slice(-RING)
      this.ringMin = Infinity
      for (const r of this.ring) if (r.start < this.ringMin) this.ringMin = r.start
    } else for (const r of recs) if (r.start < this.ringMin) this.ringMin = r.start
    this.ringKeys = null
    if (this.buffer.length >= FRAME_SPANS) void this.flush()
  }

  recent(): Rec[] {
    return this.ring
  }

  private ringMin = Infinity
  private ringKeys: Set<string> | null = null
  private inRing = (r: Rec) => {
    if (r.start + r.dur < this.ringMin) return false
    if (!this.ringKeys) this.ringKeys = new Set(this.ring.map((x) => `${x.boot}:${x.n}`))
    return this.ringKeys.has(`${r.boot}:${r.n}`)
  }

  private take(): Rec[] {
    const recs = this.buffer
    this.buffer = []
    return recs
  }

  flush(): Promise<void> {
    if (!this.buffer.length) return this.writing
    const recs = this.take()
    this.writing = this.writing.then(async () => {
      for (let i = 0; i < recs.length; i += FRAME_SPANS) {
        const part = recs.slice(i, i + FRAME_SPANS)
        const raw = encodeBody(this.host, part)
        const body = await new Promise<Buffer>((res, rej) => brotliCompress(raw, BROTLI, (e, b) => (e ? rej(e) : res(b))))
        this.noteOtlp(part, body.length + HEADER)
        const day = dayOf(Date.now())
        await fsp.mkdir(this.dir, { recursive: true })
        await fsp.appendFile(join(this.dir, `${day}.trc`), Buffer.concat([header(body, part), body]))
        const lines = this.noteLines(part)
        if (lines) await fsp.appendFile(join(this.dir, `${day}.idx`), lines)
      }
    }).catch((e) => console.error(`${new Date().toISOString()} trace store: frame not written: ${(e as Error).message}`))
    return this.writing
  }

  flushSync(): void {
    const recs = this.take()
    if (!recs.length) return
    try {
      mkdirSync(this.dir, { recursive: true })
      for (let i = 0; i < recs.length; i += FRAME_SPANS) {
        const part = recs.slice(i, i + FRAME_SPANS)
        const body = brotliCompressSync(encodeBody(this.host, part), BROTLI)
        appendFileSync(join(this.dir, `${dayOf(Date.now())}.trc`), Buffer.concat([header(body, part), body]))
        const lines = this.noteLines(part)
        if (lines) appendFileSync(join(this.dir, `${dayOf(Date.now())}.idx`), lines)
      }
    } catch {
    }
  }

  private noteLines(recs: Rec[], spans?: Map<string, number>): string {
    let out = ''
    for (const r of recs) {
      if (!isNotable(r)) continue
      const count = r.parent ? 0 : (spans ?? this.rootSpans).get(`${r.boot}:${r.n}`) ?? 1
      out += `${JSON.stringify([r.n, r.boot ?? 0, r.parent, r.root, r.kind, r.name, Math.round(r.start), Math.round(r.dur), r.ok ? 1 : 0, r.attrs ?? 0, count])}\n`
    }
    return out
  }

  private readNotes(day: string): void {
    let text = ''
    try {
      text = readFileSync(join(this.dir, `${day}.idx`), 'utf8')
    } catch {
      return
    }
    for (const line of text.split('\n')) {
      if (!line) continue
      try {
        const [n, boot, parent, root, kind, name, start, dur, ok, attrs, spans] = JSON.parse(line) as [number, number, number, number, SpanKind, string, number, number, number, SpanAttrs | 0, number]
        if (this.noteKeys.has(`${boot}:${n}`)) continue
        this.note({ n, boot, parent, root, kind, name, start, dur, ok: ok === 1, ...(attrs ? { attrs } : {}), host: this.host })
        if (!parent && !this.rootSpans.has(`${boot}:${n}`)) this.rootSpans.set(`${boot}:${n}`, spans)
      } catch {
        continue
      }
    }
  }

  private loadNotes(): void {
    if (this.notesLoaded) return
    this.notesLoaded = true
    const cutoff = dayOf(Date.now() - KEEP_DAYS * 86_400_000)
    for (const day of this.days()) if (day >= cutoff) this.readNotes(day)
    this.notes.sort((a, b) => a.start - b.start)
  }

  private findUnindexed(): void {
    const cutoff = dayOf(Date.now() - 2 * 86_400_000)
    for (const day of this.days()) {
      if (day < cutoff || existsSync(join(this.dir, `${day}.idx`))) continue
      try {
        this.unindexed.push({ day, upTo: statSync(join(this.dir, `${day}.trc`)).size })
      } catch {
        continue
      }
    }
  }

  async indexOld(): Promise<void> {
    for (const { day, upTo } of this.unindexed.splice(0)) {
      const recs: Rec[] = []
      const spans = new Map<string, number>()
      for (const h of this.headsOf(day)) {
        if (h.at >= upTo) break
        for (const r of this.readFrame(day, h)) {
          const key = `${r.boot}:${r.root}`
          spans.set(key, (spans.get(key) ?? 0) + 1)
          if (isNotable(r)) recs.push(r)
        }
        await new Promise((res) => setImmediate(res))
      }
      const lines = this.noteLines(recs, spans)
      if (lines) await fsp.appendFile(join(this.dir, `${day}.idx`), lines)
      if (this.notesLoaded) {
        for (const r of recs) {
          this.note(r)
          if (!r.parent && !this.rootSpans.has(`${r.boot}:${r.n}`)) this.rootSpans.set(`${r.boot}:${r.n}`, spans.get(`${r.boot}:${r.n}`) ?? 1)
        }
        this.notes.sort((a, b) => a.start - b.start)
      }
    }
  }

  notable(from: number, to: number): Rec[] {
    this.loadNotes()
    const out: Rec[] = []
    for (const r of this.notes) if (r.start + r.dur >= from && r.start <= to) out.push(r)
    return out
  }

  spansOf(r: Rec): number {
    return this.rootSpans.get(`${r.boot}:${r.n}`) ?? 1
  }

  private noteOtlp(recs: Rec[], ours: number): void {
    const hex = (n: number, w: number) => n.toString(16).padStart(w, '0').slice(-w)
    const spans = recs.map((r) => ({
      traceId: hex(r.boot ?? 0, 16) + hex(r.root, 16),
      spanId: hex(r.n, 16),
      ...(r.parent ? { parentSpanId: hex(r.parent, 16) } : {}),
      name: r.name,
      kind: 1,
      startTimeUnixNano: String(Math.round(r.start) * 1000),
      endTimeUnixNano: String(Math.round(r.start + r.dur) * 1000),
      attributes: [{ key: 'neurath.kind', value: { stringValue: r.kind } }, ...Object.entries(r.attrs ?? {}).map(([key, v]) => ({ key, value: typeof v === 'number' ? { intValue: String(v) } : { stringValue: v } }))],
      status: { code: r.ok ? 1 : 2 }
    }))
    const json = Buffer.from(JSON.stringify({ resourceSpans: [{ resource: { attributes: [{ key: 'host.name', value: { stringValue: this.host } }] }, scopeSpans: [{ scope: { name: 'neurath' }, spans }] }] }))
    const prev = this.lastOtlp
    this.lastOtlp = { spans: (prev?.spans ?? 0) + recs.length, json: (prev?.json ?? 0) + json.length, gzip: (prev?.gzip ?? 0) + gzipSync(json).length }
    this.oursWritten += ours
  }
  private oursWritten = 0

  otlp(): { spans: number; json: number; gzip: number; ours: number } | null {
    return this.lastOtlp ? { ...this.lastOtlp, ours: this.oursWritten } : null
  }

  days(): string[] {
    try {
      return readdirSync(this.dir)
        .filter((f) => /^\d{4}-\d\d-\d\d\.trc$/.test(f))
        .map((f) => f.slice(0, 10))
        .sort()
    } catch {
      return []
    }
  }

  headsOf(day: string): FrameHead[] {
    const file = join(this.dir, `${day}.trc`)
    let size = 0
    try {
      size = statSync(file).size
    } catch {
      return []
    }
    const cached = this.heads.get(day)
    if (cached && cached.size === size) return cached.heads
    const heads = cached && cached.size < size ? [...cached.heads] : []
    let at = heads.length ? heads[heads.length - 1].at + HEADER + heads[heads.length - 1].len : 0
    const fd = openSync(file, 'r')
    try {
      const h = Buffer.alloc(HEADER)
      while (at + HEADER <= size) {
        if (readSync(fd, h, 0, HEADER, at) < HEADER || h.readUInt32LE(0) !== MAGIC) break
        const len = h.readUInt32LE(4)
        if (at + HEADER + len > size) break
        heads.push({ at, len, n: h.readUInt32LE(8), boot: h.readUInt32LE(12), minN: h.readDoubleLE(16), maxN: h.readDoubleLE(24), t0: h.readDoubleLE(32), t1: h.readDoubleLE(40) })
        at += HEADER + len
      }
    } finally {
      closeSync(fd)
    }
    this.heads.set(day, { size, heads })
    return heads
  }

  readFrame(day: string, head: FrameHead): Rec[] {
    const key = `${day}@${head.at}`
    const hit = this.frames.get(key)
    if (hit) return hit
    const fd = openSync(join(this.dir, `${day}.trc`), 'r')
    let recs: Rec[]
    try {
      const body = Buffer.alloc(head.len)
      readSync(fd, body, 0, head.len, head.at + HEADER)
      recs = decodeBody(brotliDecompressSync(body))
    } finally {
      closeSync(fd)
    }
    this.frames.set(key, recs)
    if (this.frames.size > 64) this.frames.delete(this.frames.keys().next().value!)
    return recs
  }

  *scan(from: number, to: number): Generator<Rec> {
    for (const r of this.ring) if (r.start + r.dur >= from && r.start <= to) yield r
    const first = dayOf(from / 1000 - 86_400_000)
    for (const day of this.days().reverse()) {
      if (day < first) break
      for (const h of this.headsOf(day)) {
        if (h.t1 < from || h.t0 > to) continue
        for (const r of this.readFrame(day, h)) if (r.start + r.dur >= from && r.start <= to && !this.inRing(r)) yield r
      }
    }
  }

  *byNumber(boot: number, lo: number, hi: number): Generator<Rec> {
    for (const r of this.ring) if (r.boot === boot && r.n >= lo && r.n <= hi) yield r
    const first = dayOf(boot * 1000 - 86_400_000)
    for (const day of this.days().reverse()) {
      if (day < first) break
      for (const h of this.headsOf(day)) {
        if (h.boot !== boot || h.maxN < lo || h.minN > hi) continue
        for (const r of this.readFrame(day, h)) if (r.boot === boot && r.n >= lo && r.n <= hi && !this.inRing(r)) yield r
      }
    }
  }

  sizes(): { day: string; bytes: number; spans: number }[] {
    return this.days().map((day) => {
      const heads = this.headsOf(day)
      const bytes = heads.reduce((s, h) => s + HEADER + h.len, 0)
      return { day, bytes, spans: heads.reduce((s, h) => s + h.n, 0) }
    })
  }

  maintain(now = Date.now()): string[] {
    const removed: string[] = []
    const cutoff = dayOf(now - KEEP_DAYS * 86_400_000)
    let days = this.days()
    const sizeOf = (d: string) => {
      try {
        return statSync(join(this.dir, `${d}.trc`)).size
      } catch {
        return 0
      }
    }
    let total = days.reduce((s, d) => s + sizeOf(d), 0)
    for (const d of days) {
      if (d >= cutoff && total <= KEEP_BYTES) break
      if (d === dayOf(now)) break
      total -= sizeOf(d)
      try {
        unlinkSync(join(this.dir, `${d}.trc`))
        if (existsSync(join(this.dir, `${d}.idx`))) unlinkSync(join(this.dir, `${d}.idx`))
        removed.push(d)
        this.heads.delete(d)
      } catch {
      }
    }
    days = this.days()
    for (const k of [...this.frames.keys()]) if (!days.includes(k.slice(0, 10))) this.frames.delete(k)
    const oldest = days.length ? new Date(`${days[0]}T00:00:00`).getTime() * 1000 : Infinity
    if (this.notes.length && this.notes[0].start < oldest) {
      this.notes = this.notes.filter((r) => r.start >= oldest)
      this.noteKeys = new Set(this.notes.map((r) => `${r.boot}:${r.n}`))
      for (const k of [...this.rootSpans.keys()]) if (!this.noteKeys.has(k)) this.rootSpans.delete(k)
    }
    return removed
  }
}
