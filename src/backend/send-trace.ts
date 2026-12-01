import { appendFileSync, closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { mergeTraces, type SendHop, type SendTrace, type SendTraceLine } from '../shared/send-trace'
import { record } from './tracer'

const MAX_BYTES = 4 * 1024 * 1024
const READ_BYTES = 768 * 1024

let file = join(process.env.HARNESS_AGENT_DIR || join(homedir(), '.neurath', 'agent'), 'send-trace.jsonl')
const sizeOf = (path: string): number => {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}

export function useSendTraceDir(dir: string): void {
  file = join(dir, 'send-trace.jsonl')
}

export const traceMachine = (): string => (process.env.HARNESS_AWAY === '1' ? process.env.HARNESS_AWAY_NAME || 'devbox' : 'mac')

export function traceHop(nonce: unknown, chat: unknown, k: SendHop, extra: { note?: string; text?: string; home?: string; at?: number; w?: string } = {}): void {
  if (typeof nonce !== 'string' || !nonce) return
  const line: SendTraceLine = { n: nonce, ch: typeof chat === 'string' ? chat : '', k, at: extra.at ?? Date.now(), w: extra.w ?? traceMachine(), ...(extra.note ? { note: extra.note.slice(0, 120) } : {}), ...(extra.text ? { text: extra.text.slice(0, 60) } : {}), ...(extra.home ? { home: extra.home } : {}) }
  record('hop', k, line.at * 1000, 0, { n: nonce, ch: line.ch, w: line.w, ...(line.text ? { t: line.text.replace(/\s+/g, ' ').slice(0, 40) } : {}) })
  try {
    mkdirSync(dirname(file), { recursive: true })
    if (sizeOf(file) > MAX_BYTES) renameSync(file, `${file}.1`)
    appendFileSync(file, `${JSON.stringify(line)}\n`)
  } catch (e) {
    console.log(`${new Date().toISOString()} send trace not written: ${(e as Error).message}`)
  }
}

function tail(path: string, bytes: number): string {
  let fd: number
  try {
    fd = openSync(path, 'r')
  } catch {
    return ''
  }
  try {
    const size = fstatSync(fd).size
    const len = Math.min(size, bytes)
    const buf = Buffer.alloc(len)
    readSync(fd, buf, 0, len, size - len)
    const text = buf.toString('utf8')
    return len < size ? text.slice(text.indexOf('\n') + 1) : text
  } finally {
    closeSync(fd)
  }
}

function parsedLine(raw: string): SendTraceLine | null {
  try {
    return JSON.parse(raw) as SendTraceLine
  } catch {
    return null
  }
}

export function traceLines(filter: { chat?: string; nonce?: string } = {}): SendTraceLine[] {
  const out: SendTraceLine[] = []
  let text = tail(file, READ_BYTES)
  if (text.length < READ_BYTES / 2) text = tail(`${file}.1`, READ_BYTES / 2) + text
  for (const raw of text.split('\n')) {
    if (!raw) continue
    if (filter.nonce && !raw.includes(filter.nonce)) continue
    if (filter.chat && !filter.nonce && !raw.includes(filter.chat)) continue
    const line = parsedLine(raw)
    if (line) out.push(line)
  }
  return out
}

export function traceLinesSince(since: number): SendTraceLine[] {
  const read = (f: string) => {
    try {
      return readFileSync(f, 'utf8')
    } catch {
      return ''
    }
  }
  const now = read(file)
  const first = parsedLine(now.slice(0, now.indexOf('\n')))
  const text = !first || first.at > since ? read(`${file}.1`) + now : now
  const out: SendTraceLine[] = []
  for (const raw of text.split('\n')) {
    const at = raw ? Number(/"at":(\d+)/.exec(raw)?.[1]) : 0
    if (!(at >= since - 60_000)) continue
    const line = parsedLine(raw)
    if (line) out.push(line)
  }
  return out
}

export function traces(filter: { chat?: string; nonce?: string; limit?: number } = {}): SendTrace[] {
  const lines = traceLines(filter)
  if (filter.chat && !filter.nonce) {
    const nonces = new Set(lines.filter((l) => l.ch === filter.chat).map((l) => l.n))
    return mergeTraces(lines.filter((l) => nonces.has(l.n))).slice(0, filter.limit ?? 20)
  }
  return mergeTraces(lines).slice(0, filter.limit ?? 20)
}
