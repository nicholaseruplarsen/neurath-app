import { nameHue, type AgentName } from './inbox'

export interface Envelope {
  tag: string
  from: string | null
  chat: string | null
  about: string | null
  body: string
  model?: string | null
}

const attrs = (s: string): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const m of s.matchAll(/([\w-]+)="([^"]*)"/g)) out[m[1]] = m[2].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  return out
}

const MEMO_MAX = 4000
function memoByText<R>(f: (text: string) => R): (text: string) => R {
  const seen = new Map<string, R>()
  return (text) => {
    if (seen.has(text)) return seen.get(text) as R
    const r = f(text)
    if (seen.size >= MEMO_MAX) seen.delete(seen.keys().next().value as string)
    seen.set(text, r)
    return r
  }
}

export const envelope = memoByText(parseEnvelope)

export function envelopeSender(e: Envelope, names: Record<string, AgentName>): { id: string | null; agent: AgentName } {
  const byChat = e.chat ? Object.keys(names).find((k) => k.startsWith(e.chat!)) : undefined
  const byName = !byChat && e.from ? Object.keys(names).filter((k) => names[k].name === e.from) : []
  const id = byChat ?? byName[0] ?? null
  const name = e.from ?? 'Neurath'
  const agent = (id && names[id]) || { name, hue: nameHue(name), model: null }
  const senderCertain = !!byChat || byName.length === 1
  return { id, agent: { ...agent, model: e.model ?? (senderCertain ? agent.model : null) } }
}

function parseEnvelope(text: string): Envelope | null {
  const m =/^\s*<([a-z][\w-]*)\b([^>]*)>\n?([\s\S]*?)\n?<\/\1>\s*$/.exec(text)
  if (!m) return null
  const [, tag, rawAttrs, inner] = m
  const a = attrs(rawAttrs)
  let body = inner.trim()
  body = body.replace(/^From [^\n]*?, not from Owner\.[^\n]*\n+/, '')
  if (tag === 'from-jarvis') body = body.replace(/^Jarvis, Owner’s chief of staff, writes to you\.[^\n]*\n+/, '')
  if (tag === 'from-orchestrator') body = body.replace(/^Routed to you by [^\n]*\n+/, '')
  if (tag === 'venture-alert') body = body.replace(/^This is an automatic alert from [^\n]*\n+/, '')
  switch (tag) {
    case 'agent-message':
      return { tag, from: a.from ?? null, chat: a.chat ?? null, about: a.doing ?? null, body, ...(a.model ? { model: a.model } : {}) }
    case 'from-jarvis':
      return { tag, from: 'Jarvis', chat: a.chat ?? null, about: a.relayed ? 'passing on your request' : null, body }
    case 'from-coordinator':
      return { tag, from: a.name ?? 'The coordinator', chat: a.chat ?? null, about: null, body }
    case 'forwarded':
      return { tag, from: a.from ?? null, chat: a.chat ?? null, about: a.by ? `forwarded by ${a.by}` : 'forwarded', body: body.replace(/^[^\n]* forwarded you this message from [^\n]*\n?/, '') }
    case 'from-judge':
      return { tag, from: a.name ?? 'A judge', chat: null, about: a.role ?? null, body }
    case 'venture-alert':
      return { tag, from: 'Venture watchdog', chat: null, about: 'automatic alert', body }
    case 'task-update':
      return { tag, from: a.agent ?? a.title ?? 'A task', chat: a.task ?? null, about: [a.agent ? a.title : null, a.outcome === 'completed' ? null : a.outcome, a.state === 'needs_you' ? 'needs you' : null].filter(Boolean).join(' · ') || null, body }
    case 'chat-update':
      return { tag, from: a.chat ?? 'A chat', chat: a.id ?? null, about: a.cause ? `${a.outcome ?? 'ended'}, from ${a.cause}` : (a.outcome ?? null), body }
    case 'from-orchestrator':
      return { tag, from: a.name ?? 'The orchestrator', chat: a.chat ?? null, about: 'routed to you', body }
    case 'inbox-item':
      return { tag, from: a.from ?? null, chat: a.chat ?? null, about: [a.doing, a.kind === 'question' ? 'asks Owner' : a.kind === 'failed' ? 'failed' : null].filter(Boolean).join(' · ') || null, body }
    default:
      return { tag, from: a.from ?? a.name ?? a.agent ?? null, chat: a.chat ?? null, about: a.doing ?? null, body }
  }
}

const LABEL: Record<string, string> = {
  'agent-message': 'Message from',
  'from-jarvis': 'From',
  'task-update': 'Update from',
  'chat-update': 'Update from',
  'from-orchestrator': 'From',
  'from-coordinator': 'From',
  'venture-alert': 'From',
  'from-judge': 'From',
  'inbox-item': 'In the inbox, from'
}

export const envelopeVerb = (e: Envelope): string => LABEL[e.tag] ?? e.tag.replace(/-/g, ' ')

const INJECTED = /(?:^|\n)<(past-sessions|system-reminder|terminal-context)\b[^>\n]*>\n[\s\S]*?\n<\/\1>(?=\n|$)/g

export const withoutInjected = memoByText((text: string): string => text.replace(INJECTED, '').trim())

const NOT_ENVELOPES = new Set(['past-sessions', 'system-reminder', 'terminal-context'])
const BLOCK = /(?:^|\n)[ \t]*<([a-z][\w-]*)\b[^>\n]*>[\s\S]*?\n?<\/\1>[ \t]*(?=\n|$)/g

export const heldPreamble = (n: number): string => `<from-neurath>\n${n} messages came in while you were idle; Neurath held them so one turn handles them all. Oldest first, each with its own sender and signature.\n</from-neurath>`

export const HELD_PREAMBLE = /^<from-neurath>\n?\d+ messages came in while you were idle; Neurath held them/

export const fromAgentsOnly = (text: string): boolean => (bundleParts(text) ?? [text]).every((p) => !!envelope(p.trim()))

function splitBundle(text: string): string[] | null {
  const parts: string[] = []
  let at = 0
  const between = (s: string) => {
    if (withoutInjected(s)) parts.push(s.trim())
  }
  for (const m of text.matchAll(BLOCK)) {
    const block = m[0].trim()
    if (NOT_ENVELOPES.has(m[1]) || !envelope(block)) continue
    const start = m.index ?? 0
    between(text.slice(at, start))
    if (!HELD_PREAMBLE.test(block)) parts.push(block)
    at = start + m[0].length
  }
  if (!parts.length) return null
  between(text.slice(at))
  return parts.length > 1 || HELD_PREAMBLE.test(text.trimStart()) ? parts : null
}

export function closeClipped(text: string): string {
  const opens = [...text.matchAll(/(?:^|\n)[ \t]*<([a-z][\w-]*)\b[^>\n]*>/g)]
  const last = opens[opens.length - 1]
  if (!last || NOT_ENVELOPES.has(last[1])) return text
  if (text.indexOf(`</${last[1]}>`, (last.index ?? 0) + last[0].length) >= 0) return text
  const closed = `${text.trimEnd()}…\n</${last[1]}>`
  return envelope(closed.slice((last.index ?? 0)).trim()) ? closed : text
}

export function matchingPart(full: string, shown: string): string {
  const parts = bundleParts(full)
  if (!parts) return full
  const head = shown.trim().slice(0, 200)
  return parts.find((p) => p.startsWith(head)) ?? full
}

export const bundleParts = memoByText(splitBundle)

const byId = new Map<string, { len: number; clipped: boolean; parts: string[] | null }>()
export function messageParts(id: string | undefined, text: string, clipped: boolean): string[] | null {
  const kept = id ? byId.get(id) : undefined
  if (kept && kept.len === text.length && kept.clipped === clipped) return kept.parts
  const parts = splitBundle(clipped ? closeClipped(text) : text)
  if (id) {
    if (byId.size >= MEMO_MAX) byId.delete(byId.keys().next().value as string)
    byId.set(id, { len: text.length, clipped, parts })
  }
  return parts
}

export function readableRequest(text: string): { from: string | null; verb: string | null; text: string } {
  const plain = withoutInjected(text)
  const e = envelope(plain)
  if (!e) return { from: null, verb: null, text: plain }
  const title = e.tag === 'task-update' ? /\btitle="([^"]*)"/.exec(plain)?.[1]?.replace(/&quot;/g, '"').replace(/&amp;/g, '&') : null
  return { from: e.from, verb: envelopeVerb(e), text: (title ? `${title}: ${e.body}` : e.body).trim() }
}
