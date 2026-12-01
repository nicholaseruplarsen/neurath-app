import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const REACTION_EMOJIS = ['👍', '❤️', '🎉', '👀', '🚀'] as const

interface Reaction {
  chat: string
  index: number
  emojis: string[]
  notify?: string
  at?: string
  excerpt?: string
  told?: string[]
}

export interface ReactRequest {
  chat: string
  index: number
  emoji: string
  notify?: string
  at?: string
  text?: string
}

const file = (dir: string) => join(dir, 'reactions.json')
const keyOf = (chat: string, index: number) => `${chat}#${index}`

function read(dir: string): Record<string, Reaction> {
  try {
    return existsSync(file(dir)) ? (JSON.parse(readFileSync(file(dir), 'utf8')) as Record<string, Reaction>) : {}
  } catch {
    return {}
  }
}

function write(dir: string, all: Record<string, Reaction>): void {
  const tmp = `${file(dir)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(all))
  renameSync(tmp, file(dir))
}

export function reactionsOf(dir: string, chat: string): Record<number, string[]> {
  const out: Record<number, string[]> = {}
  for (const r of Object.values(read(dir))) if (r.chat === chat && r.emojis.length) out[r.index] = r.emojis
  return out
}

export function toggleReaction(dir: string, r: ReactRequest): string[] {
  if (!r.chat || !Number.isInteger(r.index) || r.index < 0) throw new Error('That message has no place in a chat log to react to')
  if (!(REACTION_EMOJIS as readonly string[]).includes(r.emoji)) throw new Error(`Not a reaction: ${r.emoji}`)
  const all = read(dir)
  const key = keyOf(r.chat, r.index)
  const old = all[key]
  const had = old?.emojis.includes(r.emoji) ?? false
  const emojis = had ? old!.emojis.filter((e) => e !== r.emoji) : [...(old?.emojis ?? []), r.emoji]
  const excerpt = r.text ? r.text.replace(/\s+/g, ' ').trim().slice(0, 80) : old?.excerpt
  if (!emojis.length && !old?.told?.length) delete all[key]
  else all[key] = { chat: r.chat, index: r.index, emojis, notify: r.notify ?? old?.notify, at: r.at ?? old?.at, excerpt, told: old?.told ?? [] }
  write(dir, all)
  return emojis
}

function clock(at: string | undefined): string {
  if (!at) return ''
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return ''
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return new Date().toDateString() === d.toDateString() ? ` at ${time}` : ` from ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time}`
}

export function takeReactionNotes(dir: string, chat: string): string {
  let all: Record<string, Reaction>
  try {
    all = read(dir)
  } catch {
    return ''
  }
  const lines: string[] = []
  let changed = false
  for (const [key, r] of Object.entries(all)) {
    if (r.notify !== chat) continue
    const fresh = r.emojis.filter((e) => !r.told?.includes(e))
    if (!fresh.length) continue
    lines.push(`Owner reacted ${fresh.join(' ')} to your message${clock(r.at)}${r.excerpt ? ` ("${r.excerpt}${r.excerpt.length >= 80 ? '…' : ''}")` : ''}.`)
    all[key] = { ...r, told: [...new Set([...(r.told ?? []), ...fresh])] }
    changed = true
  }
  if (!lines.length) return ''
  if (changed) {
    try {
      write(dir, all)
    } catch {
    }
  }
  return `<system-reminder>\n${lines.join('\n')}\nA reaction is not a request; no reply is needed for it alone.\n</system-reminder>`
}

export function withReactionNotes(dir: string, chat: string, extra: string | undefined): string | undefined {
  const note = takeReactionNotes(dir, chat)
  return note ? (extra ? `${note}\n\n${extra}` : note) : extra
}
