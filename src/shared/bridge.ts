import type { Preview } from './preview'

export interface BridgeInfo {
  port: number
  token: string
  pid: number
  url: string
}

export type BridgeEvent = { type: 'preview'; value: Preview | null } | { type: 'beat' }

const BYTES = '__neurathBytes'

function toBase64(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}

export function encodeBridge(value: unknown): string {
  return JSON.stringify(value, function (key, v) {
    const raw = (this as Record<string, unknown>)[key]
    return raw instanceof Uint8Array ? { [BYTES]: toBase64(raw) } : v
  })
}

export function decodeBridge(text: string): unknown {
  return JSON.parse(text, (_key, v) => (v && typeof v === 'object' && typeof v[BYTES] === 'string' && Object.keys(v).length === 1 ? Uint8Array.from(atob(v[BYTES]), (c) => c.charCodeAt(0)) : v))
}
