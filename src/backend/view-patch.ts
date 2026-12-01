import { createHash } from 'node:crypto'
import { listPatch, type ListPatch } from '../shared/list-patch'

type WithItems = Record<string, unknown> & { items: unknown[] }
export type ViewPatch = Record<string, unknown> & { items: (number | unknown)[] }

const KEPT_KEYS = 24
const KEPT_PER_KEY = 3

const hasItems = (v: unknown): v is WithItems => !!v && typeof v === 'object' && Array.isArray((v as WithItems).items)

export const hashOf = (json: string): string => createHash('sha1').update(json).digest('base64')

const sent = new Map<string, { hash: string; value: WithItems }[]>()

export function keepSent(key: string, hash: string, value: unknown): void {
  if (!hasItems(value)) return
  const list = (sent.get(key) ?? []).filter((x) => x.hash !== hash)
  list.push({ hash, value })
  sent.delete(key)
  sent.set(key, list.slice(-KEPT_PER_KEY))
  while (sent.size > KEPT_KEYS) sent.delete(sent.keys().next().value!)
}

export function patchFrom(key: string, baseHash: string, value: unknown): ViewPatch | null {
  const base = sent.get(key)?.find((x) => x.hash === baseHash)?.value
  if (!base || !hasItems(value)) return null
  const at = new Map<string, number>()
  base.items.forEach((item, i) => at.set(JSON.stringify(item), i))
  return { ...value, items: value.items.map((item) => at.get(JSON.stringify(item)) ?? item) }
}

const LIST_VERSIONS_KEPT = 40
const LIST_VERSION_FOR_MS = 3 * 60_000
const sentLists = new Map<string, { hash: string; at: number; index: Map<string, number> }[]>()
const itemHash = (json: string) => createHash('sha1').update(json).digest('base64').slice(0, 16)

export function listAnswer(key: string, value: unknown[], since: string | undefined): { hash: string; bytes: number; full?: number; value?: unknown; patch?: ListPatch } {
  const jsons = value.map((x) => JSON.stringify(x) ?? 'null')
  const json = `[${jsons.join(',')}]`
  const hash = hashOf(json)
  if (hash === since) return { hash, bytes: 0 }
  const now = Date.now()
  const kept = (sentLists.get(key) ?? []).filter((x) => now - x.at < LIST_VERSION_FOR_MS)
  const base = since ? kept.find((x) => x.hash === since) : undefined
  const ids = jsons.map(itemHash)
  const mine = kept.find((x) => x.hash === hash)
  if (mine) mine.at = now
  else kept.push({ hash, at: now, index: new Map(ids.map((id, i) => [id, i])) })
  sentLists.delete(key)
  sentLists.set(key, kept.slice(-LIST_VERSIONS_KEPT))
  while (sentLists.size > KEPT_KEYS) sentLists.delete(sentLists.keys().next().value!)
  if (!base) return { hash, bytes: json.length, value }
  const patch = listPatch(base.index, ids, value)
  const bytes = JSON.stringify(patch).length
  return bytes < json.length / 2 ? { hash, bytes, full: json.length, patch } : { hash, bytes: json.length, value }
}

export function applyPatch(base: unknown, patch: ViewPatch, hash: string): unknown | null {
  if (!hasItems(base)) return null
  const items = patch.items.map((x) => (typeof x === 'number' ? base.items[x] : x))
  if (items.some((x) => x === undefined)) return null
  const value = { ...patch, items }
  return hashOf(JSON.stringify(value)) === hash ? value : null
}
