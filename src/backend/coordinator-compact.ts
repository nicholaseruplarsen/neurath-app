import { closeSync, openSync, readSync, statSync } from 'node:fs'
import type { ManagedChat } from './chats'

export const COMPACT_AT = 120_000
const COMPACT_NOW_WINDOW = 100_000
const TAIL_BYTES = 512 * 1024

function tailOf(log: string): string {
  const size = statSync(log).size
  const start = Math.max(0, size - TAIL_BYTES)
  const buf = Buffer.alloc(size - start)
  const fd = openSync(log, 'r')
  try {
    readSync(fd, buf, 0, buf.length, start)
  } finally {
    closeSync(fd)
  }
  return buf.toString('utf8')
}

export function contextAfterLastCall(log: string | null): number {
  if (!log) return 0
  let lines: string[]
  try {
    lines = tailOf(log).split('\n')
  } catch {
    return 0
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]
    if (line.includes('"compact_boundary"')) return 0
    if (!line.includes('"usage"') || !line.includes('"assistant"')) continue
    try {
      const o = JSON.parse(line) as { type?: string; message?: { usage?: Record<string, number> } }
      const u = o.type === 'assistant' ? o.message?.usage : undefined
      const n = u ? (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) : 0
      if (n) return n
    } catch {}
  }
  return 0
}

export function compactDue(managed: ManagedChat | undefined, log: string | null): number | null {
  if (managed?.role !== 'coordinator' || managed.provider === 'codex' || managed.autoCompactWindow) return null
  const n = contextAfterLastCall(log)
  return n > COMPACT_AT ? n : null
}

export function withCompactNow(args: string[]): string[] {
  const at = args.indexOf('--settings')
  if (at < 0) return [...args, '--settings', JSON.stringify({ autoCompactWindow: COMPACT_NOW_WINDOW })]
  const out = [...args]
  out[at + 1] = JSON.stringify({ ...JSON.parse(out[at + 1]), autoCompactWindow: COMPACT_NOW_WINDOW })
  return out
}
