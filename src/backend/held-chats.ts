import { readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import { ChatRegistry } from './chats'

interface Held {
  clients: Record<string, { at: string; chats: string[] }>
}

const FRESH_MS = 90_000

const file = (dir: string): string => join(dir, 'held-chats.json')

function read(dir: string): Held {
  try {
    const h = JSON.parse(readFileSync(file(dir), 'utf8')) as Held
    return h && typeof h.clients === 'object' && h.clients ? h : { clients: {} }
  } catch {
    return { clients: {} }
  }
}

export function heldChats(dir: string, now = Date.now()): Set<string> {
  const held = new Set<string>()
  for (const c of Object.values(read(dir).clients)) if (now - Date.parse(c.at) < FRESH_MS) for (const id of c.chats) held.add(id)
  return held
}

export function reportHeld(dir: string, client: string, chats: string[], now = Date.now()): void {
  const h = read(dir)
  for (const [k, c] of Object.entries(h.clients)) if (now - Date.parse(c.at) >= FRESH_MS) delete h.clients[k]
  h.clients[client] = { at: new Date(now).toISOString(), chats: [...new Set(chats.filter((c) => typeof c === 'string'))].slice(0, 500) }
  const tmp = `${file(dir)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(h))
  renameSync(tmp, file(dir))
  settleDeferred(dir, now)
}

export function archiveUnlessHeld(dir: string, id: string): boolean {
  const registry = new ChatRegistry(dir)
  if (heldChats(dir).has(id)) {
    registry.update(id, { archiveWhenLeft: true })
    return false
  }
  registry.update(id, { archived: true, archiveWhenLeft: undefined })
  return true
}

export function keepChat(dir: string, id: string): void {
  const registry = new ChatRegistry(dir)
  if (registry.get(id)?.archiveWhenLeft) registry.update(id, { archiveWhenLeft: undefined })
}

export function settleDeferred(dir: string, now = Date.now()): void {
  const registry = new ChatRegistry(dir)
  const waiting = registry.read().filter((c) => c.archiveWhenLeft && !c.archived)
  if (!waiting.length) return
  const held = heldChats(dir, now)
  for (const c of waiting) if (!held.has(c.id)) registry.update(c.id, { archived: true, archiveWhenLeft: undefined })
}
