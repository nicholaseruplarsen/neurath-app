import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { open, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { JOURNAL_DIR } from './journal'

const execFileP = promisify(execFile)
const DAY_FILE = /^\d{4}-\d{2}-\d{2}\.jsonl$/
const BEHIND_ENDS_AFTER_SILENT_MS = 10 * 60_000

interface Seen {
  t: number
  sha: string
  rs: string
}

export interface RendererBehind {
  ms: number
  from: number
  to: number
}

export class RendererLandings {
  private files = new Map<string, { offset: number; seen: Seen[] }>()
  private ranges = new Map<string, string[]>()

  constructor(private readonly dir = JOURNAL_DIR) {}

  private async readFile(name: string): Promise<Seen[]> {
    const path = join(this.dir, name)
    const size = (await stat(path)).size
    let had = this.files.get(name)
    if (!had || size < had.offset) had = { offset: 0, seen: [] }
    if (size > had.offset) {
      const fh = await open(path, 'r')
      try {
        const buf = Buffer.alloc(size - had.offset)
        await fh.read(buf, 0, buf.length, had.offset)
        const text = buf.toString('utf8')
        const end = text.lastIndexOf('\n')
        if (end >= 0) {
          for (const line of text.slice(0, end).split('\n')) {
            if (!line.includes('"k":"x"') || !line.includes('"rs":')) continue
            try {
              const e = JSON.parse(line) as { t?: number; sha?: string; rs?: string }
              if (typeof e.t === 'number' && e.rs) had.seen.push({ t: e.t, sha: String(e.sha ?? ''), rs: e.rs })
            } catch {}
          }
          had.offset += Buffer.byteLength(text.slice(0, end + 1))
        }
      }
      finally {
        await fh.close()
      }
    }
    this.files.set(name, had)
    return had.seen
  }

  private async between(git: string, from: string, to: string): Promise<string[]> {
    const key = `${from}..${to}`
    let shas = this.ranges.get(key)
    if (!shas) {
      try {
        shas = (await execFileP('git', ['-C', git, 'rev-list', key], { encoding: 'utf8', timeout: 10_000, maxBuffer: 32 * 1024 * 1024 })).stdout.trim().split('\n').filter(Boolean)
      } catch {
        shas = []
      }
      this.ranges.set(key, shas)
    }
    return shas
  }

  async read(git: string | null): Promise<{ map: Map<string, number>; behind: RendererBehind | null }> {
    const map = new Map<string, number>()
    let names: string[] = []
    try {
      names = (await readdir(this.dir)).filter((n) => DAY_FILE.test(n)).sort()
    } catch {
      return { map, behind: null }
    }
    for (const gone of [...this.files.keys()]) if (!names.includes(gone)) this.files.delete(gone)
    const seen: Seen[] = []
    for (const n of names) seen.push(...(await this.readFile(n).catch(() => [])))
    seen.sort((a, b) => a.t - b.t)
    let behind: RendererBehind | null = null
    let since: number | null = null
    let last = 0
    const close = (to: number) => {
      if (since !== null && (!behind || to - since > behind.ms)) behind = { ms: to - since, from: since, to }
      since = null
    }
    for (let i = 0; i < seen.length; i++) {
      const s = seen[i]
      if (since !== null && s.t - last > BEHIND_ENDS_AFTER_SILENT_MS) close(last)
      const lag = !!s.sha && !s.sha.startsWith(s.rs) && !s.rs.startsWith(s.sha)
      if (lag) since ??= s.t
      else close(s.t)
      last = s.t
      const prev = seen[i - 1]
      if (git && prev && prev.rs !== s.rs) for (const sha of await this.between(git, prev.rs, s.rs)) if (!map.has(sha)) map.set(sha, s.t)
    }
    close(last)
    return { map, behind }
  }
}
