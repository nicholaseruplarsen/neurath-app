import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { heldPreamble } from '../shared/envelope'

export type HoldKind = 'digest' | 'debounce'

export const DEBOUNCE_MS = Number(process.env.HARNESS_WAKE_DEBOUNCE_MS) || 10 * 60_000
export const DIGEST_MS = Number(process.env.HARNESS_WAKE_DIGEST_MS) || 30 * 60_000
export const holdingOn = (): boolean => process.env.HARNESS_WAKE_HOLD !== '0'

export interface HeldItem {
  at: string
  due: string
  kind: HoldKind
  text: string
  from?: string
  origin?: string
}

export interface HeldChat {
  chat: string
  count: number
  due: string
  items: { at: string; due: string; kind: HoldKind; from: string | null; preview: string }[]
}

const root = (dir: string) => join(dir, 'wake-hold')
const chatDir = (dir: string, chat: string) => join(root(dir), chat.replace(/[^\w-]/g, ''))

let last = 0

export function holdItem(dir: string, chat: string, item: { kind: HoldKind; text: string; from?: string; origin?: string }, now = Date.now()): HeldItem {
  const d = chatDir(dir, chat)
  mkdirSync(d, { recursive: true })
  last = Math.max(now, last + 1)
  const name = `${last.toString().padStart(15, '0')}-${randomUUID().slice(0, 8)}.json`
  const held: HeldItem = { at: new Date(now).toISOString(), due: new Date(now + (item.kind === 'digest' ? DIGEST_MS : DEBOUNCE_MS)).toISOString(), ...item }
  const tmp = join(d, `${name}.tmp`)
  writeFileSync(tmp, JSON.stringify(held))
  renameSync(tmp, join(d, name))
  return held
}

function names(d: string): string[] {
  try {
    return readdirSync(d).filter((f) => f.endsWith('.json')).sort()
  } catch {
    return []
  }
}

function read(file: string): HeldItem | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as HeldItem
  } catch {
    return null
  }
}

export function heldChatIds(dir: string): string[] {
  if (!existsSync(root(dir))) return []
  try {
    return readdirSync(root(dir)).filter((c) => names(join(root(dir), c)).length > 0)
  } catch {
    return []
  }
}

export function heldItems(dir: string, chat: string): HeldItem[] {
  const d = chatDir(dir, chat)
  return names(d).flatMap((f) => read(join(d, f)) ?? [])
}

export function dueAt(dir: string, chat: string): number | null {
  const due = heldItems(dir, chat).map((i) => Date.parse(i.due)).filter(Number.isFinite)
  return due.length ? Math.min(...due) : null
}

export function takeHeld(dir: string, chat: string): HeldItem[] {
  const d = chatDir(dir, chat)
  const out: HeldItem[] = []
  for (const f of names(d)) {
    const taken = join(d, `${f}.taken-${process.pid}`)
    try {
      renameSync(join(d, f), taken)
    } catch {
      continue
    }
    const item = read(taken)
    try {
      unlinkSync(taken)
    } catch {
    }
    if (item?.text) out.push(item)
  }
  try {
    rmdirSync(d)
  } catch {
  }
  return out
}

export function heldView(dir: string): HeldChat[] {
  return heldChatIds(dir).map((chat) => {
    const items = heldItems(dir, chat)
    return {
      chat,
      count: items.length,
      due: new Date(Math.min(...items.map((i) => Date.parse(i.due)))).toISOString(),
      items: items.map((i) => ({ at: i.at, due: i.due, kind: i.kind, from: i.from ?? null, preview: i.text.replace(/\s+/g, ' ').slice(0, 160) }))
    }
  })
}

export function digestEntry(items: { text: string; from?: string; origin?: string }[]): { text: string; batch?: { text: string; from?: string; origin?: string }[]; from?: string; origin?: string } {
  if (items.length === 1) return { text: items[0].text, ...(items[0].from ? { from: items[0].from } : {}), ...(items[0].origin ? { origin: items[0].origin } : {}) }
  const head = heldPreamble(items.length)
  return { text: [head, ...items.map((i) => i.text.trim())].join('\n\n'), batch: items.map((i) => ({ text: i.text, ...(i.from ? { from: i.from } : {}), ...(i.origin ? { origin: i.origin } : {}) })) }
}
