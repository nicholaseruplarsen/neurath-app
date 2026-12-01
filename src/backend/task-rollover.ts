import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { repositoryFromRemote } from './github'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Task } from '../shared/coordinator'
import { ticketsOf } from './tickets'

const shipsDir = () => process.env.HARNESS_SHIPS_DIR || join(homedir(), '.neurath', 'ships')

export interface MergedPr {
  number: number
  url: string | null
  title: string | null
  at: string
}

interface ShipRecord {
  pr: number
  url?: string
  title?: string
  chat?: string
  state?: string
  github?: string
  startedAt?: string
  endedAt?: string
}

const readShip = (file: string): ShipRecord | null => {
  try {
    return JSON.parse(readFileSync(join(shipsDir(), file), 'utf8')) as ShipRecord
  } catch {
    return null
  }
}

export function shipChatOf(pr: number): string | null {
  const r = readShip(`${pr}.json`)
  return r && typeof r.chat === 'string' ? r.chat : null
}

const merged = (r: ShipRecord | null): r is ShipRecord => !!r && typeof r.pr === 'number' && (r.state === 'merged' || r.github === 'merged')

const repos = new Map<string, string | null>()

function sameRepo(cwd: string, ticketUrl: string | null, shipUrl: string | undefined): boolean {
  if (!shipUrl) return false
  if (ticketUrl) return ticketUrl === shipUrl
  if (!repos.has(cwd)) repos.set(cwd, existsSync(cwd) ? repositoryFromRemote(cwd) : null)
  const repo = repos.get(cwd)
  return !!repo && shipUrl.toLowerCase().includes(`github.com/${repo.toLowerCase()}/pull/`)
}

const asMerged =(r: ShipRecord): MergedPr => ({ number: r.pr, url: r.url ?? null, title: r.title ?? null, at: r.endedAt ?? r.startedAt ?? '' })

export const mergedPrOf = (dir: string, task: Task): MergedPr | null => mergedPrsOf(dir, task)[0] ?? null

export function mergedPrsOf(dir: string, task: Task): MergedPr[] {
  const found: MergedPr[] = []
  let files: string[] = []
  try {
    files = readdirSync(shipsDir()).filter((f) => /^\d+\.json$/.test(f))
  } catch {
  }
  for (const f of files) {
    const r = readShip(f)
    if (merged(r) && r.chat === task.id) found.push(asMerged(r))
  }
  if (!found.length)
    for (const t of ticketsOf(dir, (x) => x.chat === task.id && !!x.pr)) {
      const r = readShip(`${t.pr!.number}.json`)
      if (merged(r) && !r.chat && (r.startedAt ?? '') >= task.createdAt && sameRepo(task.cwd, t.pr!.url, r.url)) found.push(asMerged(r))
    }
  return found.sort((a, b) => b.at.localeCompare(a.at))
}

export function rollOverAsked(reply: string): boolean {
  return reply.trim().split('\n').map((l) => l.trim()).filter(Boolean).slice(-3).some((l) => /^[*_]*roll over[*_]*:[*_]*\s*\S/i.test(l))
}

const prLine = (pr: MergedPr) => `#${pr.number}${pr.title ? ` “${pr.title}”` : ''}${pr.url ? ` (${pr.url})` : ''}`

const GOAL_HEAD = 'The task’s goal, word for word (its brief, then every later message from its coordinator). Every ask in it stands unless a later message or the handoff says it is done:'

export function continueBrief(old: Task, prs: MergedPr[], handoff: string): string {
  const day = (s: string) => s.slice(0, 16).replace('T', ' ')
  const carried = old.brief.indexOf(`\n${GOAL_HEAD}\n`)
  const goal = carried >= 0 ? [old.brief.slice(carried + GOAL_HEAD.length + 2)] : [`## Brief (${day(old.createdAt)})`, old.brief]
  const earlier = carried >= 0 ? (old.brief.match(/\n## Message \d+ from the coordinator/g) ?? []).length : 0
  return [
    `This continues the task “${old.title}” (${old.id.slice(0, 8)}). That chat merged ${prs.map(prLine).join(', ')} into dev, then rolled over to this fresh chat so its context stays small. The merged work is in dev: read it there instead of redoing it.`,
    '',
    'Its handoff, word for word:',
    handoff.trim(),
    '',
    GOAL_HEAD,
    ...goal,
    ...(old.steers ?? []).flatMap((s, i) => ['', `## Message ${earlier + i + 1} from the coordinator (${day(s.at)})`, s.text])
  ].join('\n')
}

const cut = (s: string, n: number) => {
  const t = s.trim()
  return t.length > n ? `${t.slice(0, n)}…` : t
}

export function handoffBrief(old: Task, pr: MergedPr, ask: string): string {
  const what = `#${pr.number}${pr.title ? ` “${pr.title}”` : ''}${pr.url ? ` (${pr.url})` : ''}`
  return [
    `This is a follow-up to an earlier task, “${old.title}” (${old.id.slice(0, 8)}). Its PR ${what} merged into dev, so Neurath started this fresh task instead of waking that chat with its long context. That work is done and in dev: read the merged code there instead of redoing it.`,
    '',
    'The new ask:',
    ask.trim(),
    '',
    'For reference only, the earlier task’s brief (shortened):',
    cut(old.brief, 900),
    ...(old.last ? ['', 'Its last report (shortened):', cut(old.last, 600)] : [])
  ].join('\n')
}
