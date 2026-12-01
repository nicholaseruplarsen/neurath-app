import { openSync, fstatSync, readSync, closeSync } from 'node:fs'
import { execFile } from 'node:child_process'
import type { SessionSummary } from '../shared/sessions'
import { chatUsage } from './usage'

export interface OverviewMeta { used: number | null; window: number | null; branch: string | null; prs: { number: number; url: string; state: string }[]; prError: string | null }
const pulls = new Map<string, { at: number; value: Promise<Pick<OverviewMeta, 'prs' | 'prError'>> }>()
let active = 0
const queue: (() => void)[] = []
function prFor(s: SessionSummary): Promise<Pick<OverviewMeta, 'prs' | 'prError'>> {
  if (!s.cwd || !s.branch) return Promise.resolve({ prs: [], prError: 'No recorded repository or branch' })
  const key = `${s.cwd}:${s.branch}`
  const cached = pulls.get(key)
  if (cached && Date.now() - cached.at < 60_000) return cached.value
  const value = new Promise<Pick<OverviewMeta, 'prs' | 'prError'>>(resolve => {
    const job = () => execFile('gh', ['pr', 'list', '--head', s.branch!, '--state', 'all', '--limit', '5', '--json', 'number,url,state'], { cwd: s.cwd!, timeout: 5000, maxBuffer: 128 * 1024 }, (error, stdout) => {
      active--
      const next = queue.shift()
      if (next) { active++; next() }
      if (error) return resolve({ prs: [], prError: 'PR lookup unavailable' })
      try { resolve({ prs: JSON.parse(stdout), prError: null }) } catch { resolve({ prs: [], prError: 'PR lookup unavailable' }) }
    })
    if (active < 4) { active++; job() } else queue.push(job)
  })
  if (pulls.size > 500) pulls.clear()
  pulls.set(key, { at: Date.now(), value })
  return value
}
function codexContext(path: string): { used: number | null; window: number | null } {
  let fd: number | undefined
  try {
    fd = openSync(path, 'r'); const size = fstatSync(fd).size
    const buffer = Buffer.alloc(Math.min(size, 256 * 1024)); readSync(fd, buffer, 0, buffer.length, size - buffer.length)
    for (const line of buffer.toString().split('\n').reverse()) {
      try {
        const o = JSON.parse(line)
        if (o.type !== 'event_msg' || o.payload?.type !== 'token_count') continue
        const info = o.payload.info
        const used = info?.last_token_usage?.total_tokens
        const window = info?.model_context_window
        if (typeof used === 'number') return { used, window: typeof window === 'number' ? window : null }
      } catch { }
    }
  } catch { } finally { if (fd !== undefined) closeSync(fd) }
  return { used: null, window: null }
}
export async function overviewMeta(s: SessionSummary, dir: string): Promise<OverviewMeta> {
  const ctx = s.provider === 'claude-code' ? chatUsage(dir, s.id).context : codexContext(s.path)
  return { used: ctx?.used ?? null, window: ctx?.window ?? null, branch: s.branch, ...await prFor(s) }
}
