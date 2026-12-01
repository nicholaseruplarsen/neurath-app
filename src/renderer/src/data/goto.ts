import { loadPersistent, updatePersistent } from './persist'
import type { FoundFile } from '../../../shared/files'
import type { SessionSummary } from '../../../shared/sessions'

const RECENT_KEY = 'files.recent'
const RECENT_MAX = 50
const PROJECT_DAYS = 30

interface RecentFile {
  path: string
  at: number
}

export function recentFiles(): RecentFile[] {
  return loadPersistent<RecentFile[]>(RECENT_KEY, [])
}

export function rememberOpened(path: string, now = Date.now()): void {
  updatePersistent<RecentFile[]>(RECENT_KEY, [], (prev) => {
    if (prev[0]?.path === path) return prev
    return [{ path, at: now }, ...prev.filter((r) => r.path !== path)].slice(0, RECENT_MAX)
  })
}

const tooBroad = (dir: string) => /^\/(Users|home)\/[^/]+\/?$/.test(dir) || /^\/+$/.test(dir) || dir === '/root'

export function projectFolders(sessions: SessionSummary[], extra: (string | null)[] = [], now = Date.now()): string[] {
  const since = now - PROJECT_DAYS * 86_400_000
  const dirs = [...sessions]
    .filter((s) => s.cwd && Date.parse(s.updatedAt) >= since)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .map((s) => s.cwd as string)
  const out: string[] = []
  for (const d of [...dirs, ...extra]) {
    if (!d) continue
    const dir = d.replace(/\/+$/, '') || '/'
    if (!tooBroad(dir) && !out.includes(dir)) out.push(dir)
  }
  return out
}

const inside = (path: string, dir: string) => path === dir || path.startsWith(`${dir}/`)

function fuzzyMatches(name: string, query: string): boolean {
  const q = query.toLowerCase().replace(/\s+/g, '')
  const n = name.toLowerCase()
  let i = 0
  for (const c of n) if (c === q[i]) i++
  return i >= q.length
}

const baseName = (path: string) => path.split('/').filter(Boolean).at(-1) ?? path

export function rankFiles(hits: FoundFile[], query: string, recent: RecentFile[], projects: string[], limit = 40): FoundFile[] {
  const q = query.trim()
  const byPath = new Map(hits.map((h) => [h.path, h]))
  const seen = new Set<string>()
  const first: FoundFile[] = []
  for (const r of recent) {
    if (seen.has(r.path) || !fuzzyMatches(baseName(r.path), q)) continue
    seen.add(r.path)
    first.push(byPath.get(r.path) ?? { path: r.path, dir: false, size: 0, mtime: Math.floor(r.at / 1000) })
  }
  const second: FoundFile[] = []
  const rest: FoundFile[] = []
  for (const h of hits) {
    if (seen.has(h.path)) continue
    seen.add(h.path)
    ;(projects.some((p) => inside(h.path, p)) ? second : rest).push(h)
  }
  return [...first, ...second, ...rest].slice(0, limit)
}

export function rankReason(path: string, recent: RecentFile[], projects: string[]): 'recent' | 'project' | null {
  if (recent.some((r) => r.path === path)) return 'recent'
  return projects.some((p) => inside(path, p)) ? 'project' : null
}
