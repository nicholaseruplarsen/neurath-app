import { closeSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { performance } from 'node:perf_hooks'
import type { SpanAttrs } from '../shared/trace'
import { BOOT, newSpanNumber, record, store, traceEnabled } from './tracer'


const CHUNK = 1024 * 1024
const BUDGET_MS = 40
const BACKFILL_MS = 2 * 86_400_000
const IDLE_CLOSE_MS = 10 * 60_000

interface Pending {
  name: string
  start: number
  end: number
  attrs: SpanAttrs
}

interface Turn {
  n: number
  start: number
  last: number
  attrs: SpanAttrs
  tools: Map<string, Pending>
  models: Map<string, Pending>
  input: number
  at: number
}

interface LogState {
  offset: number
  size: number
  turn: Turn | null
}

const us = (iso: unknown) => (typeof iso === 'string' ? Date.parse(iso) * 1000 : NaN)

const toolInput = (name: string, input: Record<string, unknown> | undefined): string => {
  if (!input) return ''
  const pick = input.description ?? input.file_path ?? input.pattern ?? input.query ?? input.url ?? input.command ?? input.method ?? input.ticket ?? input.agent
  return typeof pick === 'string' ? (name === 'Read' || name === 'Edit' || name === 'Write' ? basename(pick) : pick).slice(0, 60) : ''
}

type Block = { type?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; is_error?: boolean }
type Line = {
  type?: string
  timestamp?: string
  isMeta?: boolean
  isSidechain?: boolean
  id?: string
  requestRef?: string
  params?: { model?: string }
  message?: { role?: string; content?: string | Block[]; model?: string; stop_reason?: string | null; usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number } }
}

export class TurnIngest {
  private states = new Map<string, LogState>()
  private file: string
  private busy = false

  constructor(
    private readonly logs: () => { chat: string; path: string }[],
    dir = store.dir
  ) {
    this.file = join(dir, 'turn-offsets.json')
    try {
      for (const [k, v] of Object.entries(JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, number>)) this.states.set(k, { offset: v, size: 0, turn: null })
    } catch {
    }
  }

  start(everyMs = 20_000): void {
    if (!traceEnabled()) return
    const loop = (ms: number) =>
      setTimeout(() => {
        this.tick()
        loop(this.behind ? 1000 : everyMs)
      }, ms).unref()
    loop(15_000)
  }

  private behind = false
  private next = 0

  tick(now = Date.now(), budgetMs = BUDGET_MS): number {
    if (this.busy) return 0
    this.busy = true
    let spans = 0
    const deadline = performance.now() + budgetMs
    try {
      const logs = this.logs()
      this.behind = false
      for (let i = 0; i < logs.length; i++) {
        const { chat, path } = logs[(this.next + i) % logs.length]
        spans += this.read(chat, path, now, deadline)
        if (performance.now() > deadline) {
          this.behind = true
          this.next = (this.next + i + 1) % logs.length
          break
        }
      }
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file, JSON.stringify(Object.fromEntries([...this.states].map(([k, s]) => [k, s.turn ? s.turn.at : s.offset]))))
    } catch (e) {
      console.error(`${new Date().toISOString()} trace turns: ${(e as Error).message}`)
    } finally {
      this.busy = false
    }
    return spans
  }

  private read(chat: string, path: string, now: number, deadline: number): number {
    let size = 0
    let mtime = 0
    try {
      const s = statSync(path)
      size = s.size
      mtime = s.mtimeMs
    } catch {
      return 0
    }
    let st = this.states.get(path)
    if (!st) {
      if (now - mtime > BACKFILL_MS) {
        this.states.set(path, { offset: size, size, turn: null })
        return 0
      }
      this.states.set(path, (st = { offset: 0, size: 0, turn: null }))
    }
    if (size < st.offset) st.offset = 0
    let spans = 0
    if (size > st.offset) {
      const len = Math.min(CHUNK, size - st.offset)
      const buf = Buffer.alloc(len)
      const fd = openSync(path, 'r')
      try {
        readSync(fd, buf, 0, len, st.offset)
      } finally {
        closeSync(fd)
      }
      const cut = buf.lastIndexOf(10)
      if (cut < 0) {
        if (len === CHUNK) st.offset += len
        return 0
      }
      let at = 0
      const backfillFrom = (now - BACKFILL_MS) * 1000
      while (at <= cut) {
        if (performance.now() > deadline) break
        const nl = buf.indexOf(10, at)
        const lineAt = st.offset + at
        const raw = buf.toString('utf8', at, nl)
        at = nl + 1
        if (!raw.includes('"timestamp"')) continue
        let line: Line
        try {
          line = JSON.parse(raw) as Line
        } catch {
          continue
        }
        spans += this.line(st, chat, line, lineAt, backfillFrom)
      }
      st.offset += Math.min(at, cut + 1)
      if (st.offset < size) this.behind = true
    }
    st.size = size
    if (st.turn && size === st.offset && now - mtime > IDLE_CLOSE_MS) spans += this.close(st, 'idle')
    return spans
  }

  private line(st: LogState, chat: string, l: Line, lineAt: number, backfillFrom: number): number {
    const t = us(l.timestamp)
    if (!Number.isFinite(t) || l.isSidechain) return 0
    let spans = 0
    const content = l.message?.content
    const blocks = Array.isArray(content) ? content : []
    if (l.type === 'user' && !l.isMeta && (typeof content === 'string' || (blocks.length && !blocks.some((b) => b.type === 'tool_result')))) {
      const text = typeof content === 'string' ? content : blocks.find((b) => b.type === 'text') ? String((blocks.find((b) => b.type === 'text') as { text?: string }).text ?? '') : ''
      if (st.turn) spans += this.close(st, 'next prompt')
      if (t < backfillFrom) return spans
      st.turn = { n: newSpanNumber(), start: t, last: t, attrs: { ch: chat, p: text.replace(/\s+/g, ' ').slice(0, 48) }, tools: new Map(), models: new Map(), input: t, at: lineAt }
      return spans
    }
    const turn = st.turn
    if (!turn) return 0
    turn.last = Math.max(turn.last, t)
    if (l.type === 'api-request' && typeof l.id === 'string') {
      turn.models.set(l.id, { name: l.params?.model ?? 'model', start: t, end: t, attrs: {} })
      return 0
    }
    if (l.type === 'assistant') {
      const m = l.message
      let call = l.requestRef ? turn.models.get(l.requestRef) : undefined
      if (!call) {
        const key = `gap:${turn.input}`
        call = turn.models.get(key)
        if (!call) turn.models.set(key, (call = { name: m?.model ?? 'model', start: turn.input, end: t, attrs: {} }))
      }
      call.end = Math.max(call.end, t)
      if (m?.model) call.name = m.model
      const u = m?.usage
      if (u?.output_tokens) call.attrs.out = u.output_tokens
      if (u?.input_tokens !== undefined) call.attrs.in = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)
      for (const b of blocks)
        if (b.type === 'tool_use' && b.id && b.name) {
          const what = toolInput(b.name, b.input)
          turn.tools.set(b.id, { name: b.name, start: t, end: t, attrs: what ? { in: what } : {} })
        }
      if (m?.stop_reason === 'end_turn' || m?.stop_reason === 'stop_sequence') spans += this.close(st, '')
      return spans
    }
    if (l.type === 'user')
      for (const b of blocks)
        if (b.type === 'tool_result' && b.tool_use_id) {
          const call = turn.tools.get(b.tool_use_id)
          turn.input = t
          if (!call) continue
          turn.tools.delete(b.tool_use_id)
          spans += this.emitTool(turn, call, t, !b.is_error)
        }
    return spans
  }

  private emitTool(turn: Turn, call: Pending, end: number, ok: boolean): number {
    const mcp = call.name.startsWith('mcp__')
    record(mcp ? 'mcp' : 'tool', mcp ? call.name.split('__').slice(1).join('.') : call.name, call.start, end - call.start, { ...call.attrs, ch: String(turn.attrs.ch) }, { ok, parent: turn.n, root: turn.n })
    return 1
  }

  private close(st: LogState, why: string): number {
    const turn = st.turn
    if (!turn) return 0
    st.turn = null
    let spans = 0
    for (const m of turn.models.values()) {
      record('model', m.name, m.start, m.end - m.start, m.attrs, { parent: turn.n, root: turn.n })
      spans++
    }
    for (const c of turn.tools.values()) spans += this.emitTool(turn, c, turn.last, false)
    store.add([{ n: turn.n, boot: BOOT, parent: 0, root: turn.n, kind: 'turn', ok: why !== 'idle' || turn.tools.size === 0, name: 'turn', start: turn.start, dur: turn.last - turn.start, attrs: { ...turn.attrs, models: turn.models.size, ...(why ? { end: why } : {}) } }])
    return spans + 1
  }
}
