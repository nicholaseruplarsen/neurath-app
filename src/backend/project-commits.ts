import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ProjectCommits } from '../shared/project-commits'

const REPOS: Record<string, string[]> = {}

const gitLog = (dir: string, days: number) =>
  new Promise<string>((resolve) => execFile('git', ['-C', dir, 'log', '--all', `--since=${days}.days`, '--format=%H %at'], { maxBuffer: 16 << 20, timeout: 20_000 }, (err, out) => resolve(err ? '' : out)))

export async function projectCommits(daysArg: unknown = 35): Promise<ProjectCommits[]> {
  const days = Math.min(400, Math.max(1, Math.floor(Number(daysArg) || 35)))
  return Promise.all(
    Object.entries(REPOS).map(async ([project, rels]) => {
      const dirs = rels.map((r) => join(homedir(), r))
      const found = dirs.filter((d) => existsSync(join(d, '.git')))
      const seen = new Map<string, number>()
      for (const out of await Promise.all(found.map((d) => gitLog(d, days))))
        for (const line of out.split('\n')) {
          const [sha, at] = line.split(' ')
          if (sha && at) seen.set(sha, Number(at) * 1000)
        }
      return { project, repos: found.map((d) => d.replace(homedir(), '~')), missing: dirs.filter((d) => !found.includes(d)).map((d) => d.replace(homedir(), '~')), times: [...seen.values()].sort((a, b) => a - b) }
    })
  )
}
