import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import type { MessageStats } from '../../shared/message-stats'
import type { Provider, SessionItem } from '../../shared/sessions'
import { countTokens } from '../code-graph'
import { readHistory } from '../history'
import type { FullTranscript } from './present'

const kept = new Map<string, MessageStats>()

const ms = (t: string | null | undefined): number => (t ? Date.parse(t) : NaN)
const secs = (from: number, to: number): number | undefined => (Number.isFinite(from) && Number.isFinite(to) && to >= from ? (to - from) / 1000 : undefined)

export async function messageStats(provider: Provider, t: FullTranscript | null, index: number): Promise<MessageStats | null> {
  const item = t?.items[index]
  if (!t || !item || item.kind !== 'message') return null
  const key = `${provider}:${t.summary.id}:${index}:${item.time}:${item.text.length}`
  const old = kept.get(key)
  if (old) return old
  const text = item.text
  const stats: MessageStats = {
    tokens: countTokens(text),
    words: text.trim() ? text.trim().split(/\s+/).length : 0,
    chars: [...text].length
  }
  if (item.role === 'assistant') {
    const api = provider === 'claude-code' && item.time ? await claudeResponse(t.summary.path, item.time, text).catch(() => null) : null
    if (api?.outputTokens !== undefined) stats.outputTokens = api.outputTokens
    const generated = api ? secs(api.start, api.end) : undefined
    const since = generated === undefined ? secs(inputArrived(t.items, index), ms(item.time)) : undefined
    if (generated !== undefined) Object.assign(stats, { seconds: generated, secondsOf: 'generated' })
    else if (since !== undefined) Object.assign(stats, { seconds: since, secondsOf: 'since-input' })
  } else {
    const delivered = deliveredIn(t.summary.id, item.time, text)
    if (delivered !== undefined) Object.assign(stats, { seconds: delivered, secondsOf: 'delivered' })
  }
  if (kept.size > 2000) kept.delete(kept.keys().next().value as string)
  kept.set(key, stats)
  return stats
}

function inputArrived(items: SessionItem[], index: number): number {
  const prev = items[index - 1]
  if (!prev) return NaN
  return ms(prev.kind === 'tool' ? (prev.ended ?? prev.time) : prev.time)
}

async function claudeResponse(path: string, time: string, text: string): Promise<{ start: number; end: number; outputTokens?: number } | null> {
  const needle = JSON.stringify(text.split('\n')[0].slice(0, 40)).slice(1, -1)
  const stamp = `"timestamp":"${time}"`
  let lastRequest = NaN
  let lastUser = NaN
  let id: string | null = null
  let start = NaN
  let end = NaN
  let out: number | undefined
  const lines = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity })
  try {
    for await (const line of lines) {
      if (id === null) {
        if (line.includes('"type":"api-request"') && !line.includes('"api-request-')) lastRequest = ms(/"timestamp":"([^"]+)"/.exec(line)?.[1])
        else if (line.includes('"type":"user"') && !line.includes('"isSidechain":true')) lastUser = ms(/"timestamp":"([^"]+)"/.exec(line)?.[1])
        if (!line.includes(stamp) || !line.includes(needle) || !line.includes('"type":"assistant"')) continue
        const o = parse(line)
        if (o?.type !== 'assistant' || typeof o.message?.id !== 'string') continue
        id = o.message.id
        start = Number.isFinite(lastRequest) && (!Number.isFinite(lastUser) || lastRequest >= lastUser) ? lastRequest : lastUser
      }
      if (!line.includes(`"id":"${id}"`)) {
        if (line.includes('"type":"user"') || line.includes('"type":"api-request"')) break
        continue
      }
      const o = parse(line)
      if (o?.type !== 'assistant' || o.message?.id !== id) continue
      end = ms(o.timestamp)
      const n = o.message?.usage?.output_tokens
      if (typeof n === 'number') out = Math.max(out ?? 0, n)
    }
  } finally {
    lines.close()
  }
  return id === null ? null : { start, end, outputTokens: out }
}

function parse(line: string): any {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

const squash = (s: string) => s.replace(/[\s….]+/g, ' ').replace(/[‘’]/g, "'").trim().toLowerCase()

function deliveredIn(chat: string, time: string | null, text: string): number | undefined {
  const at = ms(time)
  if (!Number.isFinite(at)) return undefined
  const page = readHistory({ who: 'user', kind: 'send', before: new Date(at + 60_000).toISOString(), limit: 40 })
  const start = squash(text).slice(0, 40)
  const send = page.entries.find((e) => e.whereChat === chat && e.method.startsWith('agent.send') && ms(e.at) <= at + 2000 && at - ms(e.at) < 10 * 60_000 && (!e.preview || start.startsWith(squash(e.preview).slice(0, 40)) || squash(e.preview).startsWith(start)))
  if (!send) return undefined
  return Math.max(0, (at - ms(send.at)) / 1000)
}
