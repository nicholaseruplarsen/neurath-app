import { parseAsk } from './default-ask'

const AUTO_TAIL = /\s*_\(asked (\d{4}-\d{2}-\d{2}T[\d:.]+Z)\)_\s*$/
const DROP_LINE = /^[\s>*_`-]*(?:default|waits?)\b[^:：]{0,40}[:：]/i

export const AUTO_TITLE = 'Asked'

export function autoAt(line: string): string | null {
  return AUTO_TAIL.exec(line)?.[1] ?? null
}

export const withoutAutoTail = (s: string): string => s.replace(AUTO_TAIL, '')

const plain = (s: string): string =>
  s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`_]+/g, '').replace(/^#+\s*/, '').replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/\s+/g, ' ').trim()

export function endingQuestion(reply: string): string | null {
  if (!parseAsk(reply).asks) return null
  const lines = reply.trim().split('\n').map((l) => l.trim()).filter(Boolean)
  while (lines.length && DROP_LINE.test(lines[lines.length - 1])) lines.pop()
  const last = plain(lines[lines.length - 1] ?? '').replace(/\s*[(—–-]?\s*default\s*[:：].*$/i, '')
  if (!last.endsWith('?')) return null
  const parts = last.split(/(?<=[.!?:])\s+(?=[A-Z0-9"“(])/)
  let q = parts.pop() ?? last
  while (parts.length && q.length < 40 && parts[parts.length - 1].endsWith('?')) q = `${parts.pop()} ${q}`
  if (q.length < 25 && parts.length) q = `${parts.pop()} ${q}`
  return q.length > 280 ? `…${q.slice(-279).trimStart()}` : q
}

export function asksOwner(reply: string, opts: { task: boolean; answeredAgents: boolean }): string | null {
  const q = endingQuestion(reply)
  if (!q) return null
  if (opts.task || !opts.answeredAgents) return q
  return /\bOwner\b/.test(reply.slice(-600)) ? q : null
}

const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9#-]+/g, ' ').split(' ').filter((w) => w.length > 2 && !STOP.has(w)))
const STOP = new Set(['the', 'and', 'for', 'should', 'shall', 'can', 'you', 'your', 'this', 'that', 'with', 'want', 'now', 'then', 'not', 'are', 'any', 'will', 'from', 'into', 'okay', 'yes'])
const REF = /\b(?:T-\d+|PR\s*#?\d+|#\d{2,5})\b/gi

export function sameAsk(item: string, q: string): boolean {
  const refs = (s: string) => new Set((s.match(REF) ?? []).map((r) => r.toUpperCase().replace(/\s+/g, '').replace(/^PR#?/, '#')))
  const qr = refs(q)
  const ir = refs(item)
  if (qr.size && [...qr].some((r) => ir.has(r))) return true
  const qw = words(q)
  if (!qw.size) return false
  const iw = words(item)
  let hit = 0
  for (const w of qw) if (iw.has(w)) hit++
  return hit / qw.size >= 0.7
}

const bullets = (md: string) => md.split('\n').filter((l) => l.trim())

export const AUTO_MAX = 6

export function addAsk(md: string, q: string, at: string): string | null {
  const lines = bullets(md)
  if (lines.some((l) => sameAsk(withoutAutoTail(l), q))) return null
  const autos = lines.filter((l) => autoAt(l))
  const drop = new Set(autos.slice(0, Math.max(0, autos.length - (AUTO_MAX - 1))))
  return [...lines.filter((l) => !drop.has(l)), `- **${AUTO_TITLE}:** ${q} _(asked ${at})_`].join('\n')
}

export function dropAsks(md: string, before: string): string | null {
  const lines = bullets(md)
  const kept = lines.filter((l) => {
    const at = autoAt(l)
    return !at || at >= before
  })
  return kept.length === lines.length ? null : kept.join('\n')
}

export const SHORT_REPLY = 300
export const SAME_TURN_MS = 120_000

export function answeredAsks(md: string, typed: string, latestReplyAt: number): string | null {
  const quoted = (l: string) => /^\s*>/.test(l)
  const quote = typed.split('\n').filter(quoted).join(' ')
  const body = typed.split('\n').filter((l) => !quoted(l)).join('\n').trim()
  const short = body.length <= SHORT_REPLY
  const lines = bullets(md)
  const kept = lines.filter((l) => {
    const at = autoAt(l)
    if (!at) return true
    const q = withoutAutoTail(l).replace(/^-\s*\*\*[^*]+\*\*\s*/, '')
    const latest = Math.abs(Date.parse(at) - latestReplyAt) <= SAME_TURN_MS
    return !(sameAsk(body, q) || (short && (latest || (!!quote && sameAsk(quote, q)))))
  })
  return kept.length === lines.length ? null : kept.join('\n')
}
