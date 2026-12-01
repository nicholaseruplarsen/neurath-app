import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import type { CallCost } from '../../shared/call-cost'
import type { Provider } from '../../shared/sessions'
import { countTokens } from '../code-graph'
import type { FullTranscript } from './present'

const kept = new Map<string, CallCost>()

export async function callCost(provider: Provider, t: FullTranscript | null, indices: number[]): Promise<CallCost | null> {
  if (!t) return null
  const tools = indices.map((i) => t.items[i]).filter((it) => it?.kind === 'tool')
  if (!tools.length) return null
  const key = `${provider}:${t.summary.id}:${indices.join(',')}:${tools.map((x) => x.output.length).join(',')}`
  const old = kept.get(key)
  if (old) return old
  let results: number | null = 0
  for (const x of tools) {
    const n = x.output ? countTokens(x.output) : 0
    results = n === null || results === null ? null : results + n
  }
  const stats: CallCost = { calls: tools.length, results }
  const ids = new Set(tools.map((x) => x.id).filter((id): id is string => !!id))
  if (provider === 'claude-code' && ids.size) Object.assign(stats, await claudeUsage(t.summary.path, ids).catch(() => ({})))
  if (tools.some((x) => x.status === 'pending')) return stats
  if (kept.size > 2000) kept.delete(kept.keys().next().value as string)
  kept.set(key, stats)
  return stats
}

interface Turn {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  ours: number
  others: boolean
}

async function claudeUsage(path: string, ids: Set<string>): Promise<Partial<CallCost>> {
  const turns = new Map<string, Turn>()
  const lines = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity })
  try {
    for await (const line of lines) {
      if (!line.includes('"type":"assistant"')) continue
      const o = parse(line)
      const m = o?.message
      if (o?.type !== 'assistant' || typeof m?.id !== 'string') continue
      const content: any[] = Array.isArray(m.content) ? m.content : []
      const mine = content.filter((c) => c?.type === 'tool_use' && ids.has(c.id)).length
      const turn = turns.get(m.id)
      const u = m.usage ?? {}
      const t: Turn = turn ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ours: 0, others: false }
      t.input = Math.max(t.input, u.input_tokens ?? 0)
      t.output = Math.max(t.output, u.output_tokens ?? 0)
      t.cacheRead = Math.max(t.cacheRead, u.cache_read_input_tokens ?? 0)
      t.cacheWrite = Math.max(t.cacheWrite, u.cache_creation_input_tokens ?? 0)
      t.ours += mine
      if (content.some((c) => (c?.type === 'tool_use' && !ids.has(c.id)) || (c?.type === 'text' && c.text?.trim()))) t.others = true
      turns.set(m.id, t)
    }
  } finally {
    lines.close()
  }
  const all = [...turns.values()].filter((t) => t.ours > 0)
  if (!all.length) return {}
  const sum = (f: (t: Turn) => number) => all.reduce((n, t) => n + f(t), 0)
  return { turns: all.length, input: sum((t) => t.input), output: sum((t) => t.output), cacheRead: sum((t) => t.cacheRead), cacheWrite: sum((t) => t.cacheWrite), shared: all.some((t) => t.others) }
}

function parse(line: string): any {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}
