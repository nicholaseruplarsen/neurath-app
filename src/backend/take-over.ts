import { execFileSync } from 'node:child_process'
import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs'

const TAIL_BYTES = 512 * 1024
const POLL_MS = 2000
const WAIT_MAX_MS = 6 * 60 * 60_000

export function midTurn(path: string): boolean {
  let fd: number
  try {
    fd = openSync(path, 'r')
  } catch {
    return false
  }
  let text: string
  try {
    const size = fstatSync(fd).size
    const len = Math.min(size, TAIL_BYTES)
    const buf = Buffer.alloc(len)
    readSync(fd, buf, 0, len, size - len)
    text = buf.toString('utf8')
  } finally {
    closeSync(fd)
  }
  const lines = text.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    let o: { type?: string; subtype?: string; isMeta?: boolean; isCompactSummary?: boolean; message?: { stop_reason?: string | null; content?: unknown } }
    try {
      o = JSON.parse(lines[i])
    } catch {
      continue
    }
    if (o.type === 'system' && (o.subtype === 'turn_duration' || o.subtype === 'stop_hook_summary')) return false
    if (o.type === 'assistant') {
      const stop = o.message?.stop_reason
      return stop !== 'end_turn' && stop !== 'stop_sequence'
    }
    if (o.type === 'system' && o.subtype === 'compact_boundary') return false
    if (o.type === 'user' && (o.isCompactSummary || localCommand(o.message?.content))) return false
    if (o.type === 'user' && !o.isMeta) return true
  }
  return false
}

function localCommand(content: unknown): boolean {
  const text = typeof content === 'string' ? content : Array.isArray(content) && content.length === 1 && typeof content[0]?.text === 'string' ? content[0].text : null
  return text !== null && /^\s*<local-command-(stdout|stderr)>/.test(text)
}

const waiting = new Map<string, number>()

export const waitingCount = (chat: string): number => waiting.get(chat) ?? 0

export function sendWhenIdle(chat: string, path: string, send: () => void, now = Date.now()): boolean {
  if (!midTurn(path)) {
    send()
    return false
  }
  waiting.set(chat, waitingCount(chat) + 1)
  const tick = () => {
    if (midTurn(path) && Date.now() - now < WAIT_MAX_MS) return void setTimeout(tick, POLL_MS)
    waiting.set(chat, waitingCount(chat) - 1)
    if (!waitingCount(chat)) waiting.delete(chat)
    try {
      send()
    } catch (e) {
      console.error('take over: send failed', e)
    }
  }
  setTimeout(tick, POLL_MS)
  return true
}

export const STALL_MS = Number(process.env.HARNESS_TAKE_OVER_STALL_MS) || 2 * 60_000

export function ownerActivity(path: string, pid: number): { check: () => boolean } {
  let last = Date.now()
  let size = -1
  let cpu = -1
  const sample = (): { size: number; cpu: number; kids: boolean } => {
    let s = -1
    try {
      s = statSync(path).size
    } catch {
    }
    let c = -1
    let kids = false
    try {
      c = execFileSync('ps', ['-o', 'time=', '-p', String(pid)], { encoding: 'utf8' }).trim().split(':').reduce((a, x) => a * 60 + Number(x), 0)
    } catch {
    }
    try {
      kids = execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }).trim().length > 0
    } catch {
    }
    return { size: s, cpu: c, kids }
  }
  return {
    check: () => {
      const now = sample()
      if (now.size !== size || now.cpu - cpu > 0.05 || now.kids) last = Date.now()
      size = now.size
      cpu = now.cpu
      return Date.now() - last < STALL_MS
    }
  }
}
