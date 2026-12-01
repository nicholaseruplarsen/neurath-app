import { lstat, open, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from './sessions/jsonl'
import type { RunningCall } from '../shared/running-calls'

interface Call {
  id: string
  name: string
  input: Record<string, unknown>
  at: string | null
  ended: boolean
  file: string | null
  background: boolean
}

interface LogState {
  offset: number
  calls: Map<string, Call>
}

const logs = new Map<string, LogState>()
const reading = new Map<string, Promise<Map<string, Call>>>()
const LAUNCHED = /Output is being written to: (\S+\.output)/
const NOTIFIED = /<task-notification>[\s\S]*?<\/task-notification>/g
const TAIL_BYTES = 24 * 1024
const MAX_LINES = 40

function readLog(path: string): Promise<Map<string, Call>> {
  const p = reading.get(path) ?? readNew(path).finally(() => reading.delete(path))
  reading.set(path, p)
  return p
}

async function readNew(path: string): Promise<Map<string, Call>> {
  const size = (await stat(path)).size
  let state = logs.get(path)
  if (!state || size < state.offset) state = { offset: 0, calls: new Map() }
  if (size > state.offset) {
    const calls = state.calls
    const fh = await open(path, 'r')
    let text: string
    try {
      const buf = Buffer.alloc(size - state.offset)
      await fh.read(buf, 0, buf.length, state.offset)
      text = buf.toString('utf8')
    } finally {
      await fh.close()
    }
    const whole = text.lastIndexOf('\n') + 1
    state.offset += Buffer.byteLength(text.slice(0, whole))
    for (const line of text.slice(0, whole).split('\n')) {
      if (line.includes('<task-notification>')) {
        for (const m of line.replaceAll('\\n', '\n').matchAll(NOTIFIED)) {
          const id = m[0].match(/<tool-use-id>([^<]+)<\/tool-use-id>/)?.[1]
          const call = id ? calls.get(id) : undefined
          if (call) call.ended = true
        }
      }
      if (!line.includes('"tool_use"') && !line.includes('"tool_result"')) continue
      const e = parse(line)
      const content = e?.message?.content
      if (!Array.isArray(content) || e.isSidechain || (e.type !== 'assistant' && e.type !== 'user')) continue
      for (const b of content) {
        if (b?.type === 'tool_use' && typeof b.id === 'string') {
          const input = (b.input && typeof b.input === 'object' ? b.input : {}) as Record<string, unknown>
          calls.set(b.id, { id: b.id, name: String(b.name), input, at: e.timestamp ?? null, ended: false, file: null, background: false })
        } else if (b?.type === 'tool_result' && typeof b.tool_use_id === 'string') {
          const call = calls.get(b.tool_use_id)
          if (!call) continue
          const said = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((c: any) => c?.text ?? '').join('\n') : ''
          const file = e.toolUseResult?.backgroundTaskId ? (said.match(LAUNCHED)?.[1] ?? null) : null
          if (file && !b.is_error) {
            call.background = true
            call.file = file
          } else call.ended = true
        }
      }
    }
    for (const [id, c] of calls) if (c.ended) calls.delete(id)
  }
  logs.set(path, state)
  return state.calls
}

async function tasksDir(sessionId: string): Promise<string | null> {
  const uid = process.getuid?.() ?? 0
  const roots = [...new Set([process.env.CLAUDE_CODE_TMPDIR, '/private/tmp', '/tmp'].filter((r): r is string => !!r))]
  for (const root of roots) {
    const base = join(root, `claude-${uid}`)
    const projects = await readdir(base).catch(() => [] as string[])
    for (const p of projects) {
      const dir = join(base, p, sessionId, 'tasks')
      if (await stat(dir).then((s) => s.isDirectory(), () => false)) return dir
    }
  }
  return null
}

const EXITED = /^\[(exited with code -?\d+|killed)\]$/

async function tailOf(path: string): Promise<RunningCall['output']> {
  const s = await lstat(path).catch(() => null)
  if (!s?.isFile()) return null
  const fh = await open(path, 'r')
  try {
    const len = Math.min(s.size, TAIL_BYTES)
    const buf = Buffer.alloc(len)
    await fh.read(buf, 0, len, s.size - len)
    let text = buf.toString('utf8')
    if (s.size > len) text = text.slice(text.indexOf('\n') + 1)
    const lines = text
      .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
      .split('\n')
      .map((l) => {
        const parts = l.split('\r').filter((p) => p.trim())
        return (parts[parts.length - 1] ?? '').trimEnd()
      })
    while (lines.length && !lines[lines.length - 1]) lines.pop()
    if (EXITED.test(lines[lines.length - 1] ?? '')) return null
    return { lines: lines.slice(-MAX_LINES), more: lines.length > MAX_LINES || s.size > len, bytes: s.size, updatedAt: s.mtime.toISOString() }
  } finally {
    await fh.close()
  }
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null)

export async function runningCalls(logPath: string, sessionId: string): Promise<RunningCall[]> {
  const calls = [...(await readLog(logPath)).values()]
  if (!calls.length) return []
  const dir = await tasksDir(sessionId)
  const claimed = new Set(calls.flatMap((c) => (c.file ? [c.file] : [])))
  const loose = dir
    ? (
        await Promise.all(
          (await readdir(dir).catch(() => [] as string[]))
            .filter((f) => f.endsWith('.output'))
            .map(async (f) => {
              const p = join(dir, f)
              const s = await lstat(p).catch(() => null)
              return s?.isFile() && !claimed.has(p) ? { path: p, born: s.birthtimeMs } : null
            })
        )
      )
        .filter((f): f is { path: string; born: number } => f !== null)
        .sort((a, b) => b.born - a.born)
    : []
  const taken = new Set<string>()
  const out: RunningCall[] = []
  for (const c of calls) {
    const shell = c.name === 'Bash'
    let output: RunningCall['output'] = null
    let found = false
    if (c.file) {
      found = await lstat(c.file).then((s) => s.isFile(), () => false)
      output = found ? await tailOf(c.file) : null
      if (!found || !output) continue
    } else if (shell) {
      const since = c.at ? Date.parse(c.at) - 3000 : 0
      for (const f of loose) {
        if (f.born < since || taken.has(f.path)) continue
        const tail = await tailOf(f.path)
        if (!tail) continue
        taken.add(f.path)
        found = true
        output = tail
        break
      }
    }
    out.push({
      id: c.id,
      name: c.name,
      description: str(c.input.description) ?? str(c.input.prompt)?.split('\n')[0] ?? null,
      command: str(c.input.command),
      background: c.background,
      startedAt: c.at,
      output,
      outputSeen: shell ? (found ? 'file' : dir ? 'none' : 'unavailable') : 'not-shell'
    })
  }
  return out
}
