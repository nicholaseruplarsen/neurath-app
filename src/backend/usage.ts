import { spawn } from 'node:child_process'
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import type { ChatCommands, ChatUsage, UsageWindow } from '../shared/agent'
import { chatStats } from './chat-stats'
import { addReading, limitBurn, type LimitReading } from './limit-burn'

interface Recorded {
  limits?: { session: UsageWindow | null; week: UsageWindow | null; seenAt: string }
  sessions?: Record<string, { model?: string; contextWindow?: number }>
  limitHistory?: LimitReading[]
}

const usageFile = (dir: string) => join(dir, 'usage.json')

function readRecorded(dir: string): Recorded {
  try {
    return JSON.parse(readFileSync(usageFile(dir), 'utf8')) as Recorded
  } catch {
    return {}
  }
}

function writeRecorded(dir: string, r: Recorded): void {
  const p = usageFile(dir)
  writeFileSync(`${p}.tmp`, JSON.stringify(r))
  renameSync(`${p}.tmp`, p)
}

const window = (w: { utilization?: number; resetsAt?: number } | undefined): UsageWindow | null =>
  w && typeof w.utilization === 'number' ? { utilization: w.utilization, resetsAt: typeof w.resetsAt === 'number' ? new Date(w.resetsAt * 1000).toISOString() : null } : null

export function recordUsage(dir: string, sessionId: string, msg: any): void {
  if (msg?.type === 'rate_limit_event' && msg.rate_limit_info) {
    const w = msg.rate_limit_info.unifiedWindows ?? {}
    const r = readRecorded(dir)
    const limits = { session: window(w.five_hour), week: window(w.seven_day), seenAt: new Date().toISOString() }
    writeRecorded(dir, { ...r, limits, limitHistory: addReading(r.limitHistory, { at: limits.seenAt, session: limits.session, week: limits.week }) })
  } else if (msg?.type === 'system' && msg.subtype === 'init' && typeof msg.model === 'string') {
    const r = readRecorded(dir)
    const s = r.sessions ?? {}
    writeRecorded(dir, { ...r, sessions: { ...s, [sessionId]: { ...s[sessionId], model: msg.model } } })
  } else if (msg?.type === 'result' && msg.modelUsage && typeof msg.modelUsage === 'object') {
    const windows = Object.values(msg.modelUsage as Record<string, { contextWindow?: number }>)
      .map((m) => m.contextWindow)
      .filter((n): n is number => typeof n === 'number')
    if (!windows.length) return
    const r = readRecorded(dir)
    const s = r.sessions ?? {}
    writeRecorded(dir, { ...r, sessions: { ...s, [sessionId]: { ...s[sessionId], contextWindow: Math.max(...windows) } } })
  }
}

function sessionLog(id: string): string | null {
  const projects = join(process.env.HARNESS_CLAUDE_DIR || process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects')
  try {
    for (const d of readdirSync(projects)) {
      const f = join(projects, d, `${id}.jsonl`)
      if (existsSync(f)) return f
    }
  } catch {
  }
  return null
}

const TAIL = 4 * 1024 * 1024
const contextCache = new Map<string, { key: string; value: { used: number; model: string | null } | null }>()

function contextFromLog(path: string): { used: number; model: string | null } | null {
  let fd: number
  try {
    fd = openSync(path, 'r')
  } catch {
    return null
  }
  try {
    const st = fstatSync(fd)
    const key = `${st.size}:${st.mtimeMs}`
    const hit = contextCache.get(path)
    if (hit?.key === key) return hit.value
    const start = Math.max(0, st.size - TAIL)
    const buf = Buffer.alloc(st.size - start)
    readSync(fd, buf, 0, buf.length, start)
    const lines = buf.toString('utf8').split('\n')
    let value: { used: number; model: string | null } | null = null
    for (let i = lines.length - 1; i >= 0 && !value; i--) {
      const line = lines[i]
      if (!line.includes('"usage"') && !line.includes('compact_boundary')) continue
      let o: any
      try {
        o = JSON.parse(line)
      } catch {
        continue
      }
      if (o.isSidechain) continue
      if (o.type === 'system' && o.subtype === 'compact_boundary' && typeof o.compactMetadata?.postTokens === 'number') value = { used: o.compactMetadata.postTokens, model: null }
      else if (o.type === 'assistant' && o.message?.usage) {
        const u = o.message.usage
        const used = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0)
        if (used > 0) value = { used, model: typeof o.message.model === 'string' ? o.message.model : null }
      }
    }
    contextCache.set(path, { key, value })
    return value
  } finally {
    closeSync(fd)
  }
}

export function chatUsage(dir: string, sessionId: string | null): ChatUsage {
  const r = readRecorded(dir)
  const recorded = sessionId ? r.sessions?.[sessionId] : undefined
  const log = sessionId ? sessionLog(sessionId) : null
  const ctx = log ? contextFromLog(log) : null
  const model = recorded?.model ?? ctx?.model ?? null
  const window = recorded?.contextWindow ?? (model?.includes('[1m]') ? 1_000_000 : null)
  return { model, context: ctx ? { used: ctx.used, window } : null, limits: r.limits ? { ...r.limits, burn: { session: limitBurn(r.limitHistory, 'session'), week: limitBurn(r.limitHistory, 'week') } } : null }
}

export async function chatUsageWithStats(dir: string, sessionId: string | null): Promise<ChatUsage> {
  const usage = chatUsage(dir, sessionId)
  const stats = await chatStats(sessionId ? sessionLog(sessionId) : null).catch(() => null)
  return { ...usage, stats }
}

export function askCommands(command: string, args: string[], cwd: string, cache: string): Promise<ChatCommands> {
  return new Promise((done) => {
    const child = spawn(command, [...args, '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], { cwd, stdio: ['pipe', 'pipe', 'ignore'] })
    let settled = false
    const finish = (r: ChatCommands) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.kill()
      if (r.at) {
        try {
          mkdirSync(dirname(cache), { recursive: true })
          writeFileSync(`${cache}.tmp`, JSON.stringify(r))
          renameSync(`${cache}.tmp`, cache)
        } catch {
        }
      }
      done(r)
    }
    const failed = (error: string) => finish({ ...cachedCommands(cache), error })
    const timer = setTimeout(() => failed('Claude Code didn’t answer in time'), 30_000)
    child.on('error', (e) => failed(`Couldn’t start Claude Code: ${e.message}`))
    child.on('close', () => failed('Claude Code exited without listing its commands'))
    child.stdin.on('error', () => undefined)
    child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: 'neurath-commands', request: { subtype: 'initialize' } })}\n`)
    createInterface({ input: child.stdout }).on('line', (line) => {
      let o: any
      try {
        o = JSON.parse(line)
      } catch {
        return
      }
      if (o.type !== 'control_response' || o.response?.request_id !== 'neurath-commands') return
      const r = o.response.response ?? {}
      if (o.response.subtype === 'error' || !Array.isArray(r.commands)) return failed(o.response.error ?? 'Claude Code didn’t list its commands')
      finish({
        commands: r.commands
          .filter((c: any) => typeof c?.name === 'string')
          .map((c: any) => ({ name: c.name, description: typeof c.description === 'string' ? c.description : '', argumentHint: typeof c.argumentHint === 'string' ? c.argumentHint : '' })),
        models: (Array.isArray(r.models) ? r.models : [])
          .filter((m: any) => typeof m?.resolvedModel === 'string' && typeof m.displayName === 'string' && m.value !== 'default')
          .map((m: any) => ({ id: m.resolvedModel, name: m.displayName })),
        at: new Date().toISOString(),
        error: null
      })
    })
  })
}

export function cachedCommands(cache: string): ChatCommands {
  try {
    return JSON.parse(readFileSync(cache, 'utf8')) as ChatCommands
  } catch {
    return { commands: [], models: [], at: null, error: null }
  }
}

export function cachedAt(cache: string): number {
  try {
    return statSync(cache).mtimeMs
  } catch {
    return 0
  }
}

export function codexUsage(path: string | null): ChatUsage {
  const none: ChatUsage = { provider: 'codex', model: null, context: null, limits: null }
  if (!path) return none
  let fd: number | undefined
  try {
    fd = openSync(path, 'r')
    const size = fstatSync(fd).size
    const buf = Buffer.alloc(Math.min(size, TAIL))
    readSync(fd, buf, 0, buf.length, size - buf.length)
    let model: string | null = null
    let found: ChatUsage | null = null
    for (const line of buf.toString('utf8').split('\n').reverse()) {
      if (!line.includes('token_count') && !line.includes('"model"')) continue
      let o: any
      try {
        o = JSON.parse(line)
      } catch {
        continue
      }
      if (!model && o.type === 'turn_context' && typeof o.payload?.model === 'string') model = o.payload.model
      if (found || o.type !== 'event_msg' || o.payload?.type !== 'token_count') continue
      const info = o.payload.info
      const used = info?.last_token_usage?.total_tokens
      const rl = o.payload.rate_limits
      const win = (w: any): UsageWindow | null => (w && typeof w.used_percent === 'number' ? { utilization: w.used_percent / 100, resetsAt: typeof w.resets_at === 'number' ? new Date(w.resets_at * 1000).toISOString() : null } : null)
      const windows = [rl?.primary, rl?.secondary].filter((w) => w && typeof w.used_percent === 'number')
      const session = windows.find((w) => (w.window_minutes ?? 0) <= 24 * 60)
      const week = windows.find((w) => (w.window_minutes ?? 0) > 24 * 60)
      if (typeof used !== 'number' && !windows.length) continue
      found = {
        provider: 'codex',
        model: null,
        context: typeof used === 'number' ? { used, window: typeof info?.model_context_window === 'number' ? info.model_context_window : null } : null,
        limits: windows.length ? { session: win(session), week: win(week), seenAt: typeof o.timestamp === 'string' ? o.timestamp : new Date().toISOString() } : null
      }
    }
    return found ? { ...found, model } : { ...none, model }
  } catch {
    return none
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}
