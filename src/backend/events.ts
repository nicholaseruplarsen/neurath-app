import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const EVENTS_FILE = process.env.HARNESS_EVENTS_FILE || join(homedir(), '.neurath', 'events.jsonl')
const MAX_BYTES = 4 * 1024 * 1024

export type NeurathEvent = { ts: number; kind: string; [k: string]: unknown }

export function logEvent(kind: string, fields: Record<string, unknown> = {}): void {
  try {
    mkdirSync(dirname(EVENTS_FILE), { recursive: true })
    try {
      if (statSync(EVENTS_FILE).size > MAX_BYTES) renameSync(EVENTS_FILE, EVENTS_FILE.replace(/\.jsonl$/, '.1.jsonl'))
    } catch {
    }
    appendFileSync(EVENTS_FILE, JSON.stringify({ ts: Date.now(), kind, ...fields }) + '\n')
  } catch {
  }
}

function parseEvents(text: string, out: NeurathEvent[], since = 0): void {
  for (const line of text.split('\n')) {
    if (!line) continue
    try {
      const e = JSON.parse(line) as NeurathEvent
      if (typeof e.ts === 'number' && e.ts >= since && typeof e.kind === 'string') out.push(e)
    } catch {
    }
  }
}

export function readEvents(since = 0): NeurathEvent[] {
  const out: NeurathEvent[] = []
  for (const f of [EVENTS_FILE.replace(/\.jsonl$/, '.1.jsonl'), EVENTS_FILE]) {
    try {
      parseEvents(readFileSync(f, 'utf8'), out, since)
    } catch {
    }
  }
  return out.sort((a, b) => a.ts - b.ts)
}

export function firstAtOrAfter<T extends { ts: number }>(list: T[], ts: number): number {
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (list[mid].ts < ts) lo = mid + 1
    else hi = mid
  }
  return lo
}

const stampOf = (file: string): string => {
  try {
    const s = statSync(file)
    return `${s.ino}:${s.size}:${s.mtimeMs}`
  } catch {
    return ''
  }
}

export class EventTail {
  private events: NeurathEvent[] = []
  private offset = 0
  private rotated: string | null = null

  constructor(private file = EVENTS_FILE) {}

  read(since = 0): NeurathEvent[] {
    const old = this.file.replace(/\.jsonl$/, '.1.jsonl')
    const rotated = stampOf(old)
    let size = 0
    try {
      size = statSync(this.file).size
    } catch {
    }
    if (rotated !== this.rotated || size < this.offset) {
      this.rotated = rotated
      this.offset = 0
      this.events = []
      try {
        parseEvents(readFileSync(old, 'utf8'), this.events)
      } catch {
      }
    }
    if (size > this.offset) {
      const fd = openSync(this.file, 'r')
      try {
        const buf = Buffer.alloc(size - this.offset)
        const got = readSync(fd, buf, 0, buf.length, this.offset)
        const end = buf.subarray(0, got).lastIndexOf(10) + 1
        const before = this.events.length
        parseEvents(buf.subarray(0, end).toString('utf8'), this.events)
        this.offset += end
        for (let i = Math.max(1, before); i < this.events.length; i++)
          if (this.events[i].ts < this.events[i - 1].ts) {
            this.events.sort((a, b) => a.ts - b.ts)
            break
          }
      } finally {
        closeSync(fd)
      }
    }
    return this.events.slice(firstAtOrAfter(this.events, since))
  }
}
