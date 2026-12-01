import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import { join } from 'path'

export interface StateItem {
  id: string
  text: string
  extra?: string
}

export interface StatePart {
  key: string
  title: string
  text?: string
  items?: StateItem[]
  empty?: string
}

export const STATE_PROMPT = `Live state (your open tasks and the like) comes on a message in a <system-reminder> block headed "Neurath state", not from the user: in full at first and after a compaction, then only when something changed, as changes (+ new, ~ changed, - gone; the rest stands as last sent). Text after "·" on a line is as of when that line was sent. The list tools give it fresh any time.`

type SentPart = { title: string; text?: string; items?: Record<string, string> }
type Sent = Record<string, SentPart>

const sentFile = (dir: string, chat: string) => join(dir, 'state-sent', `${chat}.json`)

function readSent(dir: string, chat: string): Sent {
  try {
    const o = JSON.parse(readFileSync(sentFile(dir, chat), 'utf8')) as Record<string, unknown>
    return Object.fromEntries(Object.entries(o).filter(([, v]) => v && typeof v === 'object')) as Sent
  } catch {
    return {}
  }
}

const line = (i: StateItem) => `${i.text}${i.extra ? ` · ${i.extra}` : ''}`
const record = (p: StatePart): SentPart => (p.items ? { title: p.title, items: Object.fromEntries(p.items.map((i) => [i.id, i.text])) } : { title: p.title, text: p.text ?? '' })
const whole = (p: StatePart) => (p.items ? (p.items.length ? p.items.map((i) => `- ${line(i)}`).join('\n') : (p.empty ?? '(none)')) : (p.text ?? ''))

function diff(p: StatePart, was: SentPart | undefined): string | null {
  if (!was) return `${p.title} (new):\n${whole(p)}`
  if (!p.items || !was.items) return (p.text ?? '') === was.text && !p.items && !was.items ? null : `${p.title}:\n${whole(p)}`
  const before = was.items
  const now = new Set(p.items.map((i) => i.id))
  const lines = [
    ...p.items.flatMap((i) => (!(i.id in before) ? [`+ ${line(i)}`] : before[i.id] !== i.text ? [`~ ${line(i)}`] : [])),
    ...Object.entries(before).flatMap(([id, text]) => (now.has(id) ? [] : [`- ${text}`]))
  ]
  if (!lines.length) return null
  return `${p.title}:\n${lines.join('\n')}${p.items.length ? '' : `\n${p.empty ?? '(none)'}`}`
}

export function stateBlock(dir: string, chat: string, parts: StatePart[], now = new Date()): { text: string; commit: () => void } | null {
  const sent = readSent(dir, chat)
  const at = now.toLocaleString('sv-SE').slice(0, 16)
  const full = !Object.keys(sent).length
  const keys = new Set(parts.map((p) => p.key))
  const changes = full
    ? parts.map((p) => `${p.title}:\n${whole(p)}`)
    : [...parts.flatMap((p) => diff(p, sent[p.key]) ?? []), ...Object.entries(sent).flatMap(([k, s]) => (keys.has(k) ? [] : [`- ${s.title}: no longer there`]))]
  if (!changes.length) return null
  const head = full ? `Neurath state as of ${at}, the current state:` : `Neurath state as of ${at}, what changed since your last one (+ new, ~ changed, - gone; the rest stands as last sent):`
  const text = `<system-reminder>\n${head}\n\n${changes.join('\n\n')}\n</system-reminder>`
  const commit = () => {
    try {
      const f = sentFile(dir, chat)
      mkdirSync(join(dir, 'state-sent'), { recursive: true })
      writeFileSync(`${f}.tmp`, JSON.stringify(Object.fromEntries(parts.map((p) => [p.key, record(p)]))))
      renameSync(`${f}.tmp`, f)
    } catch {
    }
  }
  return { text, commit }
}

export function forgetSentState(dir: string, chat: string): void {
  try {
    unlinkSync(sentFile(dir, chat))
  } catch {
  }
}

const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

export function withStateReset(settings: string, dir: string, chat: string): string {
  const s = JSON.parse(settings) as { hooks?: Record<string, { matcher?: string; hooks: { type: string; command: string }[] }[]> }
  const hooks = (s.hooks ??= {})
  const note = sq('Your last Neurath state block may have been in what was compacted: the next message brings the whole state again, and the list tools give it now.')
  ;(hooks.SessionStart ??= []).push({ matcher: 'compact', hooks: [{ type: 'command', command: `rm -f ${sq(sentFile(dir, chat))}; printf '%s\\n' ${note}; true` }] })
  return JSON.stringify(s)
}
