import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { shared } from './gate'
import { eachLine } from './sessions/jsonl'
import type { Provider, SessionSummary } from '../shared/sessions'

export interface WorktreeChat {
  provider: Provider
  id: string
  title: string
  lastAt: string
  updatedAt: string
  worked: boolean
  viaSubagent: boolean
  archived: boolean
}

interface Scan {
  size: number
  strong: string | null
  weak: string | null
}

const TIMESTAMP = /"timestamp":"([^"]+)"/
const KEEP = 6
const scans = new Map<string, Map<string, Scan>>()

async function scan(file: string, path: string, branch: string | null, kept: Map<string, Scan>, fallback: string): Promise<Scan | null> {
  const st = await stat(file).catch(() => null)
  if (!st) return null
  const prev = kept.get(file)
  if (prev && prev.size === st.size) return prev
  const from = prev && prev.size < st.size ? prev.size : 0
  const next: Scan = from ? { ...prev!, size: st.size } : { size: st.size, strong: null, weak: null }
  const inside = [`${path}/`, `${path}"`, `${path} `, `${path}'`, `${path}\\`]
  const task = branch ? [`npm run task -- ${branch}`] : []
  await eachLine(
    file,
    (line) => {
      const made = task.some((t) => line.includes(t))
      if (!made && !line.includes(path)) return
      const claudeCall = line.includes('"type":"tool_use"') && line.includes('"type":"assistant"')
      const codexCall = line.includes('"function_call"') || line.includes('"custom_tool_call"') || line.includes('"local_shell_call"')
      if (!claudeCall && !codexCall) return
      if (!made && !inside.some((s) => line.includes(s))) return
      const at = line.match(TIMESTAMP)?.[1] ?? fallback
      const edits = /"name":"(Edit|Write|MultiEdit|NotebookEdit)"/.test(line) || line.includes('apply_patch') || line.includes(`"cwd":"${path}"`)
      if (made || edits) next.strong = at
      else next.weak = at
    },
    { start: from }
  )
  kept.set(file, next)
  return next
}

async function subagentFiles(s: SessionSummary): Promise<string[]> {
  if (s.provider !== 'claude-code' || !s.path.endsWith('.jsonl')) return []
  const dir = join(s.path.slice(0, -'.jsonl'.length), 'subagents')
  const names = await readdir(dir).catch(() => [] as string[])
  return names.filter((n) => n.endsWith('.jsonl')).map((n) => join(dir, n))
}

export function worktreeChats(all: SessionSummary[], path: string, branch: string | null): Promise<WorktreeChat[]> {
  return shared(`worktree-chats:${path}`, () => find(all, path, branch))
}

async function find(all: SessionSummary[], path: string, branch: string | null): Promise<WorktreeChat[]> {
  const st = await stat(path).catch(() => null)
  if (!st) return []
  const born = (st.birthtimeMs || st.ctimeMs) - 60_000
  const kept = scans.get(path) ?? new Map<string, Scan>()
  scans.delete(path)
  scans.set(path, kept)
  while (scans.size > KEEP) scans.delete(scans.keys().next().value!)
  const found: WorktreeChat[] = []
  const candidates = all.filter((s) => s.cwd === path || Date.parse(s.updatedAt) >= born)
  for (let i = 0; i < candidates.length; i += 4) {
    await Promise.all(
      candidates.slice(i, i + 4).map(async (s) => {
        const own = await scan(s.path, path, branch, kept, s.updatedAt)
        let strong = own?.strong ?? (s.cwd === path ? s.updatedAt : null)
        let weak = own?.weak ?? null
        let viaSubagent = false
        for (const f of await subagentFiles(s)) {
          const sub = await scan(f, path, branch, kept, s.updatedAt)
          if (sub?.strong && (!strong || sub.strong > strong)) [strong, viaSubagent] = [sub.strong, true]
          if (sub?.weak && (!weak || sub.weak > weak)) weak = sub.weak
        }
        const lastAt = strong ?? weak
        if (!lastAt) return
        found.push({ provider: s.provider, id: s.id, title: s.title, lastAt, updatedAt: s.updatedAt, worked: Boolean(strong), viaSubagent, archived: Boolean(s.archived) })
      })
    )
  }
  return found.sort((a, b) => Number(b.worked) - Number(a.worked) || b.lastAt.localeCompare(a.lastAt))
}
