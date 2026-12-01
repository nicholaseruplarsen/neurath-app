import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PinnedMessage, PinRequest } from '../shared/pins'

const file = (dir: string) => join(dir, 'pins.json')

function read(dir: string): Record<string, PinnedMessage[]> {
  try {
    return existsSync(file(dir)) ? (JSON.parse(readFileSync(file(dir), 'utf8')) as Record<string, PinnedMessage[]>) : {}
  } catch {
    return {}
  }
}

function write(dir: string, all: Record<string, PinnedMessage[]>): void {
  const tmp = `${file(dir)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(all))
  renameSync(tmp, file(dir))
}

export function pinsOf(dir: string, chat: string): PinnedMessage[] {
  return read(dir)[chat] ?? []
}

export function setPin(dir: string, r: PinRequest): PinnedMessage[] {
  if (!r?.chat || !Number.isInteger(r.index) || r.index < 0) throw new Error('That message has no place in a chat log to pin')
  const all = read(dir)
  const old = all[r.chat] ?? []
  const had = old.some((p) => p.index === r.index)
  const on = r.on ?? !had
  const rest = old.filter((p) => p.index !== r.index)
  const text = (r.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 400)
  const next = on ? [...rest, { index: r.index, text: text || old.find((p) => p.index === r.index)?.text || '', from: r.from ?? null, at: r.at ?? null, pinnedAt: new Date().toISOString() }] : rest
  if (next.length) all[r.chat] = next
  else delete all[r.chat]
  write(dir, all)
  return next
}
