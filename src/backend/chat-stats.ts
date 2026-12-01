import { open, stat } from 'node:fs/promises'
import type { ChatStats } from '../shared/agent'

interface State {
  offset: number
  ino: number
  stats: ChatStats
  lastId: string | null
  last: { input: number; cacheRead: number; cacheWrite: number; output: number; ms: number }
  ready: number | null
  callStart: number | null
  toolsSince: number | null
}

const CHUNK = 4 * 1024 * 1024
const NL = 0x0a
const states = new Map<string, State>()
const running = new Map<string, Promise<ChatStats | null>>()

const empty = (): ChatStats => ({ turns: 0, steps: 0, toolCalls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, modelMs: 0, toolMs: 0, firstTokenMs: 0, firstTokenCalls: 0 })
const fresh = (ino: number): State => ({ offset: 0, ino, stats: empty(), lastId: null, last: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, ms: 0 }, ready: null, callStart: null, toolsSince: null })

function take(s: State, line: string): void {
  if (!line.includes('"type"')) return
  let d: any
  try {
    d = JSON.parse(line)
  } catch {
    return
  }
  if (!d || d.isSidechain) return
  const at = typeof d.timestamp === 'string' ? Date.parse(d.timestamp) : NaN
  const t = s.stats
  if (d.type === 'user') {
    const c = d.message?.content
    const said = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b: any) => b?.type === 'text').map((b: any) => b.text).join('') : ''
    if (said.trim() && !d.isMeta && !d.isCompactSummary && !said.startsWith('<command-') && !said.startsWith('<local-command')) t.turns++
    const result = Array.isArray(c) && c.some((b: any) => b?.type === 'tool_result')
    if (result && s.toolsSince !== null && !Number.isNaN(at)) {
      t.toolMs += Math.max(0, at - s.toolsSince)
      s.toolsSince = at
    } else if (!result) s.toolsSince = null
    if (!Number.isNaN(at)) s.ready = at
    return
  }
  if (d.type !== 'assistant' || !d.message) return
  const id = String(d.message.id ?? d.uuid ?? '')
  const content: any[] = Array.isArray(d.message.content) ? d.message.content : []
  t.toolCalls += content.filter((b) => b?.type === 'tool_use').length
  if (id !== s.lastId) {
    s.lastId = id
    s.last = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, ms: 0 }
    s.callStart = s.ready
    t.steps++
    if (s.callStart !== null && !Number.isNaN(at)) {
      t.firstTokenMs += Math.max(0, at - s.callStart)
      t.firstTokenCalls++
    }
  }
  s.toolsSince = content.some((b) => b?.type === 'tool_use') && !Number.isNaN(at) ? at : null
  const u = d.message.usage
  if (u) {
    const now = { input: u.input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, output: u.output_tokens ?? 0 }
    t.input += now.input - s.last.input
    t.cacheRead += now.cacheRead - s.last.cacheRead
    t.cacheWrite += now.cacheWrite - s.last.cacheWrite
    t.output += now.output - s.last.output
    s.last = { ...now, ms: s.last.ms }
  }
  if (!Number.isNaN(at) && s.callStart !== null) {
    const ms = Math.max(0, at - s.callStart)
    t.modelMs += ms - s.last.ms
    s.last.ms = ms
  }
  if (!Number.isNaN(at)) s.ready = at
}

async function update(path: string): Promise<ChatStats | null> {
  let st
  try {
    st = await stat(path)
  } catch {
    return null
  }
  let s = states.get(path)
  if (!s || s.ino !== st.ino || st.size < s.offset) s = fresh(st.ino)
  if (st.size > s.offset) {
    const fh = await open(path, 'r')
    try {
      let carry = Buffer.alloc(0)
      let at = s.offset
      while (at < st.size) {
        const buf = Buffer.alloc(Math.min(CHUNK, st.size - at))
        const { bytesRead } = await fh.read(buf, 0, buf.length, at)
        if (!bytesRead) break
        const allStart = at - carry.length
        at += bytesRead
        const all = carry.length ? Buffer.concat([carry, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead)
        const end = all.lastIndexOf(NL)
        if (end < 0) {
          carry = Buffer.from(all)
          continue
        }
        for (const line of all.subarray(0, end).toString('utf8').split('\n')) if (line) take(s, line)
        s.offset = allStart + end + 1
        carry = Buffer.from(all.subarray(end + 1))
      }
    } finally {
      await fh.close()
    }
  }
  if (states.size > 64) states.delete(states.keys().next().value!)
  states.set(path, s)
  return { ...s.stats }
}

export function chatStats(path: string | null): Promise<ChatStats | null> {
  if (!path) return Promise.resolve(null)
  const was = running.get(path)
  if (was) return was
  const p = update(path).finally(() => running.delete(path))
  running.set(path, p)
  return p
}
