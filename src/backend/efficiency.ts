import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Ticket } from '../shared/tickets'

export interface EffCall {
  kind: string
  what: string
  start: number
  end: number | null
}

const messageLogFile = (agentDir: string) => join(agentDir, 'history', 'messages.jsonl')

const fmt = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${(ms / 60_000).toFixed(1)}m`)

export function toolOf(what: string): string {
  const words = what
    .replace(/^(?:cd \S+ (?:&&|;) )+/, '')
    .replace(/^(?:[A-Z_][A-Z0-9_]*=\S* )+/, '')
    .replace(/^(?:timeout (?:-\S+ )*\S+ |time |nice (?:-n \S+ )?)+/, '')
    .trim()
    .split(/\s+/)
  const lead = words[0] ?? ''
  if (/^(npm|pnpm|yarn)$/.test(lead) && words[1] === 'run') return words.slice(0, 3).join(' ')
  if (/^(npm|npx|node|git|gh|ssh|claude|python3?|cargo|docker)$/.test(lead)) return words.slice(0, 2).join(' ')
  return lead
}

const SLOW_STEPS = ['ship', 'smoke', 'shot', 'trajectory', 'replay']

export function stepsOf(what: string): string[] {
  return what
    .replace(/'[^']*'|"[^"]*"/g, (q) => q.replace(/[;&|]/g, ' '))
    .split(/\s*(?:;|&&|\|\||\|)\s*/)
    .map((s) => s.trim())
    .filter((s) => s && !/^cd\s/.test(s) && !OUTPUT_FILTER.test(s))
}

const OUTPUT_FILTER = /^(tail|head|grep|rg|jq|sort|uniq|wc|cut|awk|tee|cat|less|true|echo|sleep)\b/

export function billedTool(what: string): string | null {
  const steps = stepsOf(what)
  if (steps.length <= 1) return toolOf(steps[0] ?? what) || null
  const tools = steps.map(toolOf)
  for (const slow of SLOW_STEPS) {
    const hit = tools.find((t) => new RegExp(`\\b${slow}\\b`).test(t))
    if (hit) return hit
  }
  return null
}

export const chained = (what: string) => stepsOf(what).length > 1

export function unchainedMedians(calls: Iterable<EffCall[]>, since = 0): Map<string, { ms: number; n: number }> {
  const by = new Map<string, number[]>()
  for (const list of calls)
    for (const c of list) {
      if (c.start < since || c.end === null || c.kind === 'model' || c.kind === 'edit' || /^[A-Z][A-Za-z_]+(?: |$)/.test(c.what) || chained(c.what)) continue
      const name = toolOf(c.what)
      if (name) by.set(name, [...(by.get(name) ?? []), c.end - c.start])
    }
  return new Map([...by].map(([k, v]) => [k, { ms: [...v].sort((a, b) => a - b)[v.length >> 1], n: v.length }]))
}

export function fileOf(path: string): string {
  return path.replace(/^.*?[/-]tasks\.noindex\/[^/]+\//, '<repo>/').replace(/^\/(?:Users|home)\/[^/]+\/Desktop\/neurath\//, '<repo>/')
}

const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 3))

function similar(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0
  let both = 0
  for (const w of a) if (b.has(w)) both++
  return both / (a.size + b.size - both)
}

function clusters<T>(items: T[], text: (t: T) => string, min: number): T[][] {
  const sets = items.map((t) => words(text(t)))
  const used = new Set<number>()
  const out: T[][] = []
  for (let i = 0; i < items.length; i++) {
    if (used.has(i) || sets[i].size < 3) continue
    const group = [i]
    for (let j = i + 1; j < items.length; j++) if (!used.has(j) && similar(sets[i], sets[j]) >= min) group.push(j)
    if (group.length < 2) continue
    group.forEach((g) => used.add(g))
    out.push(group.map((g) => items[g]))
  }
  return out.sort((a, b) => b.length - a.length)
}

function readJsonl(file: string, since: number): { at: string; from: string; fromName?: string | null; to: string; kind: string; text: string }[] {
  try {
    return readFileSync(file, 'utf8')
      .split('\n')
      .flatMap((l) => {
        try {
          const m = JSON.parse(l)
          return m && typeof m.text === 'string' && Date.parse(m.at) >= since ? [m] : []
        } catch {
          return []
        }
      })
  } catch {
    return []
  }
}

function openTickets(agentDir: string): Ticket[] {
  try {
    return ((JSON.parse(readFileSync(join(agentDir, 'tickets.json'), 'utf8')) as { tickets: Ticket[] }).tickets ?? []).filter((t) => t.column !== 'done')
  } catch {
    return []
  }
}

const clip = (s: string, n = 140) => {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > n ? `${one.slice(0, n)}…` : one
}

export function efficiencyText(calls: Map<string, EffCall[]>, agentDir: string, since: number, names: (id: string) => string = (id) => id.slice(0, 8)): string {
  const tools = new Map<string, { ms: number[]; sessions: Set<string> }>()
  const files = new Map<string, { reads: number; sessions: Set<string> }>()
  for (const [key, list] of calls) {
    const session = key.split(':')[0]
    for (const c of list) {
      if (c.start < since) continue
      if (c.kind === 'read' && c.what.startsWith('Read ')) {
        const f = files.get(fileOf(c.what.slice(5))) ?? { reads: 0, sessions: new Set() }
        f.reads++
        f.sessions.add(session)
        files.set(fileOf(c.what.slice(5)), f)
      }
      if (c.kind === 'model' || c.kind === 'edit' || c.end === null) continue
      const name = /^[A-Z][A-Za-z_]+(?: |$)/.test(c.what) && !c.what.includes('=') ? c.what.split(' ')[0] : billedTool(c.what)
      if (!name) continue
      const t = tools.get(name) ?? { ms: [], sessions: new Set() }
      t.ms.push(c.end - c.start)
      t.sessions.add(session)
      tools.set(name, t)
    }
  }
  const slow = [...tools.entries()]
    .map(([name, t]) => ({ name, total: t.ms.reduce((a, b) => a + b, 0), median: [...t.ms].sort((a, b) => a - b)[t.ms.length >> 1], count: t.ms.length, sessions: t.sessions.size }))
    .filter((t) => t.count >= 5 && t.median >= 5_000)
    .sort((a, b) => b.total - a.total)
    .slice(0, 15)
  const reread = [...files.entries()].filter(([, f]) => f.sessions.size >= 3).sort((a, b) => b[1].sessions.size - a[1].sessions.size || b[1].reads - a[1].reads).slice(0, 20)

  const log = readJsonl(messageLogFile(agentDir), since)
  const who = (m: (typeof log)[number]) => m.fromName || names(m.from)
  const messages = log.filter((m) => /^(message_agent|message_jarvis|inbox_question|message)$/.test(m.kind) && m.text.includes('?')).slice(-600)
  const apart = (g: typeof log) => g.filter((m, i) => !g.slice(0, i).some((o) => Math.abs(Date.parse(o.at) - Date.parse(m.at)) < 10 * 60_000))
  const asked = clusters(messages, (m) => m.text.split('\n')[0], 0.5)
    .map(apart)
    .filter((g) => new Set(g.map(who)).size >= 2)
    .slice(0, 10)
  const requests = log.filter((m) => m.kind === 'start_task' || m.kind === 'send_to_orchestrator').slice(-400)
  const twice = clusters(requests, (m) => m.text.split('\n')[0].slice(0, 300), 0.6)
    .map(apart)
    .filter((g) => g.length >= 2)
    .slice(0, 10)
  const tickets = openTickets(agentDir)
  const dupes = clusters(tickets, (t) => t.title, 0.6).slice(0, 10)

  return [
    `# Agent efficiency, since ${new Date(since).toISOString().slice(0, 16)} UTC (written ${new Date().toISOString().slice(0, 16)} UTC)`,
    '',
    '## Tools slow in aggregate (median at least 5 s, run at least 5 times): total, runs, median, sessions',
    ...(slow.length ? slow.map((t) => `- ${t.name}: ${fmt(t.total)} total, ${t.count} runs, median ${fmt(t.median)}, ${t.sessions} sessions`) : ['- none']),
    '',
    '## Files read in 3 or more sessions: sessions, reads',
    ...(reread.length ? reread.map(([f, r]) => `- ${f}: ${r.sessions.size} sessions, ${r.reads} reads`) : ['- none']),
    '',
    '## Questions asked again by different agents (messages with a question whose first lines share most words)',
    ...(asked.length ? asked.map((g) => `- ${g.length}x by ${[...new Set(g.map(who))].join(', ')}: "${clip(g[0].text)}" (first ${g[0].at.slice(0, 16)}, last ${g.at(-1)!.at.slice(0, 16)})`) : ['- none']),
    '',
    '## Work requested more than once (start_task and requests to orchestrators whose opening lines share most words)',
    ...(twice.length ? twice.map((g) => `- ${g.length}x by ${[...new Set(g.map(who))].join(', ')}: "${clip(g[0].text)}" (${g.map((m) => m.at.slice(5, 16)).join(', ')})`) : ['- none']),
    '',
    '## Open tickets that look like duplicates (titles share most words)',
    ...(dupes.length ? dupes.map((g) => `- ${g.map((t) => `${t.id} "${clip(t.title, 80)}" (${t.column})`).join(' / ')}`) : ['- none'])
  ].join('\n')
}
