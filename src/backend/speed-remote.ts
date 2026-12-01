import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { SessionSummary } from '../shared/sessions'
import { copyTail, onHost, projectDir, validHost } from './hosts'
import { summarizeClaude } from './sessions/claude'

const MAX_AGE_DAYS = 8
const ROUND_BYTES = 128 * 1024 * 1024
const LOG = /^[^/]+\/[0-9a-f-]+\.jsonl$/

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

export interface ShipRecord {
  pr: number
  title?: string
  url?: string
  state?: string
  endedAt?: string
  commit?: string
}

const shipOf = (text: string): ShipRecord | null => {
  try {
    const r = JSON.parse(text) as ShipRecord
    return Number.isInteger(r?.pr) ? r : null
  } catch {
    return null
  }
}

export function readShips(dir: string): ShipRecord[] {
  try {
    return readdirSync(dir)
      .filter((f) => /^\d+\.json$/.test(f))
      .flatMap((f) => {
        try {
          return [shipOf(readFileSync(join(dir, f), 'utf8'))].filter((r): r is ShipRecord => !!r)
        } catch {
          return []
        }
      })
  } catch {
    return []
  }
}

export class RemoteLogs {
  private summaries = new Map<string, { size: number; summary: SessionSummary }>()
  private hostShips: ShipRecord[] = []
  private last = 0
  private running: Promise<void> | null = null
  error: string | null = null

  constructor(
    private host: () => string | null,
    private folders: () => string[],
    private dir: string,
    private everyMs = 60_000
  ) {}

  private async refresh(): Promise<boolean> {
    const host = this.host()
    if (!host || !validHost(host)) return false
    if (Date.now() - this.last >= this.everyMs && !this.running) {
      const first = this.last === 0
      this.running = this.sync(host)
        .then(() => void (this.error = null))
        .catch((e: Error) => void (this.error = e.message))
        .finally(() => {
          this.last = Date.now()
          this.running = null
        })
      if (first) await this.running
    } else if (this.running && this.last === 0) await this.running
    return true
  }

  async ships(): Promise<ShipRecord[]> {
    return (await this.refresh()) ? this.hostShips : []
  }

  async sessions(): Promise<SessionSummary[]> {
    if (!(await this.refresh())) return []
    const out: SessionSummary[] = []
    for (const path of this.mirrored()) {
      let size: number
      try {
        size = statSync(path).size
      } catch {
        continue
      }
      let known = this.summaries.get(path)
      if (known?.size !== size) {
        const summary = await summarizeClaude(path).catch(() => null)
        if (!summary) continue
        known = { size, summary }
        this.summaries.set(path, known)
      }
      out.push(known.summary)
    }
    return out
  }

  private mirrored(): string[] {
    try {
      return readdirSync(this.dir).flatMap((d) => readdirSync(join(this.dir, d)).filter((f) => f.endsWith('.jsonl')).map((f) => join(this.dir, d, f)))
    } catch {
      return []
    }
  }

  private async sync(host: string): Promise<void> {
    const ships = String(
      await onHost(host, `cd ~/.neurath/ships 2>/dev/null || exit 0; find . -maxdepth 1 -name '[0-9]*.json' -mtime -${MAX_AGE_DAYS} -exec sh -c 'for f; do tr -d "\\n" < "$f"; echo; done' _ {} +`, { timeout: 30_000 })
    )
    this.hostShips = ships.split('\n').flatMap((l) => [shipOf(l)].filter((r): r is ShipRecord => !!r))
    const prefixes = [...new Set(this.folders().map(projectDir))]
    const list = String(
      await onHost(host, `cd ~/.claude/projects 2>/dev/null || exit 0; find . -mindepth 2 -maxdepth 2 -name '*.jsonl' -mtime -${MAX_AGE_DAYS} -printf '%P\\t%s\\n'`, { timeout: 30_000 })
    )
    let budget = ROUND_BYTES
    const listed = new Set<string>()
    for (const line of list.split('\n')) {
      const [rel, n] = line.split('\t')
      const size = Number(n)
      if (!rel || !LOG.test(rel) || !Number.isFinite(size) || !prefixes.some((p) => rel.split('/')[0].startsWith(p))) continue
      const path = join(this.dir, rel)
      listed.add(path)
      const have = existsSync(path) ? statSync(path).size : 0
      if (size === have || budget <= 0) continue
      const from = size < have ? 0 : have
      budget -= await copyTail(host, `~/.claude/projects/${quote(rel)}`, path, from, size)
    }
    for (const path of this.mirrored())
      if (!listed.has(path)) {
        rmSync(path, { force: true })
        this.summaries.delete(path)
      }
  }
}
