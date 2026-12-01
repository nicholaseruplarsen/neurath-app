import { createHash } from 'node:crypto'

export type Versioned = { json: string; hash: string }

export function versionOf(value: unknown, seen: WeakMap<object, Versioned>): Versioned {
  const memo = value !== null && typeof value === 'object' ? seen.get(value) : undefined
  if (memo) return memo
  const json = JSON.stringify(value) ?? 'undefined'
  const v = { json, hash: createHash('sha1').update(json).digest('base64') }
  if (value !== null && typeof value === 'object') seen.set(value, v)
  return v
}

export function ifChangedReply<T>(v: Versioned, since: string | undefined, value: T): { hash: string } | { hash: string; bytes: number; value: T } {
  return v.hash === since ? { hash: v.hash } : { hash: v.hash, bytes: v.json.length, value }
}
