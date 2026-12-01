import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Attachment } from '../shared/attachments'
import type { InboxMessage } from '../shared/inbox'
import { ChatRegistry, type ManagedChat } from './chats'

export const MAC_HOME = 'mac'

export type RelayItem = (
  | {
      id: string
      kind: 'enqueue'
      chat: string
      text: string
      attachments: Attachment[]
      files: string[]
      from?: string
      also?: { origin?: string | null; via?: string; ref?: string }
    }
  | { id: string; kind: 'post'; m: InboxMessage }
  | { id: string; kind: 'handled'; ids: string[] }
) & {
  senders?: ManagedChat[]
}

const outDir = (dir: string) => join(dir, 'relay', 'out')

type NewItem = RelayItem extends infer T ? (T extends RelayItem ? Omit<T, 'id'> : never) : never

function sendersOf(dir: string, item: NewItem): ManagedChat[] {
  const ids = item.kind === 'enqueue' ? [item.from] : item.kind === 'post' ? [item.m.from, item.m.about] : []
  const registry = new ChatRegistry(dir)
  return [...new Set(ids)].flatMap((id) => {
    const c = id ? registry.get(id) : undefined
    return c && !c.home ? [shareable(c)] : []
  })
}

export function relayOut(dir: string, item: NewItem): void {
  mkdirSync(outDir(dir), { recursive: true })
  const id = `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`
  const file = join(outDir(dir), `${id}.json`)
  let senders: ManagedChat[] = []
  try {
    senders = sendersOf(dir, item)
  } catch {
  }
  writeFileSync(`${file}.tmp`, JSON.stringify({ ...item, ...(senders.length ? { senders } : {}), id }))
  renameSync(`${file}.tmp`, file)
}

export function pendingOut(dir: string, max = 50): RelayItem[] {
  let names: string[]
  try {
    names = readdirSync(outDir(dir)).filter((n) => n.endsWith('.json')).sort().slice(0, max)
  } catch {
    return []
  }
  return names.flatMap((n) => {
    try {
      return [JSON.parse(readFileSync(join(outDir(dir), n), 'utf8')) as RelayItem]
    } catch {
      return []
    }
  })
}

export function ackOut(dir: string, ids: string[]): void {
  for (const id of ids) if (/^[0-9a-z]+-[0-9a-f]{8}$/.test(id)) rmSync(join(outDir(dir), `${id}.json`), { force: true })
}

export function homeOf(dir: string, chat: string): string | undefined {
  return new ChatRegistry(dir).get(chat)?.home
}

export function shareable(c: ManagedChat): ManagedChat {
  const { host: _h, hostFallback: _f, taskHost: _t, home: _home, ...rest } = c
  return rest
}

export function upsertStubs(dir: string, entries: ManagedChat[], home: string): number {
  const registry = new ChatRegistry(dir)
  const next = (chats: ManagedChat[]) => {
    const byId = new Map(chats.map((c, i) => [c.id, i]))
    let n = 0
    for (const e of entries) {
      if (!/^[0-9a-f-]{36}$/.test(e?.id ?? '')) continue
      const i = byId.get(e.id)
      if (i === undefined) {
        chats.push({ ...shareable(e), home })
        n++
      } else if (chats[i].home === home) {
        const stub = { ...shareable(e), home, ...(chats[i].cwd ? { cwd: chats[i].cwd } : {}), ...(chats[i].host ? { host: chats[i].host } : {}) }
        if (JSON.stringify(stub) !== JSON.stringify(chats[i])) {
          chats[i] = stub
          n++
        }
      }
    }
    return n
  }
  return next(registry.read()) ? registry.change(next) : 0
}
