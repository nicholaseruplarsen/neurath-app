import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readFile, readdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export interface DesktopRecord {
  cliSessionId: string
  forkOf: string | null
  title: string | null
  archived: boolean
}

interface Raw {
  sessionId?: unknown
  cliSessionId?: unknown
  forkedFromSessionId?: unknown
  title?: unknown
  isArchived?: unknown
}

const FRESH_MS = 2000
const READS_AT_ONCE = 8
const KEPT_VERSION = 1

export class DesktopSessions {
  private cache = new Map<string, { key: string; raw: Raw | null }>()
  private loading: Promise<Map<string, DesktopRecord>> | null = null
  private loaded: { at: number; records: Map<string, DesktopRecord> } | null = null

  private changed = false

  constructor(
    readonly appDir: string | null,
    private keptFile: string | null = null
  ) {
    if (!keptFile) return
    try {
      const kept = JSON.parse(readFileSync(keptFile, 'utf8')) as { version?: number; entries?: Record<string, { key: string; raw: Raw | null }> }
      if (kept.version === KEPT_VERSION) for (const [file, entry] of Object.entries(kept.entries ?? {})) this.cache.set(file, entry)
    } catch {
    }
  }

  records(): Promise<Map<string, DesktopRecord>> {
    if (this.loaded && Date.now() - this.loaded.at < FRESH_MS) return Promise.resolve(this.loaded.records)
    this.loading ??= this.load()
      .then((records) => {
        this.loaded = { at: Date.now(), records }
        return records
      })
      .finally(() => (this.loading = null))
    return this.loading
  }

  private async load(): Promise<Map<string, DesktopRecord>> {
    const out = new Map<string, DesktopRecord>()
    if (!this.appDir) return out
    const files = await recordFiles(join(this.appDir, 'claude-code-sessions'))
    const raws: (Raw | null)[] = new Array(files.length).fill(null)
    let next = 0
    await Promise.all(
      Array.from({ length: Math.min(READS_AT_ONCE, files.length) }, async () => {
        while (next < files.length) {
          const i = next++
          raws[i] = await this.read(files[i])
        }
      })
    )
    const listed = new Set(files)
    for (const file of this.cache.keys())
      if (!listed.has(file)) {
        this.cache.delete(file)
        this.changed = true
      }
    this.keep()
    const cliOf = new Map<string, string>()
    for (const r of raws) if (r && typeof r.sessionId === 'string' && typeof r.cliSessionId === 'string') cliOf.set(r.sessionId, r.cliSessionId)
    for (const r of raws) {
      if (!r || typeof r.cliSessionId !== 'string') continue
      const parent = typeof r.forkedFromSessionId === 'string' ? cliOf.get(r.forkedFromSessionId) ?? null : null
      const title = typeof r.title === 'string' && r.title.trim() ? r.title.trim() : null
      out.set(r.cliSessionId, { cliSessionId: r.cliSessionId, forkOf: parent && parent !== r.cliSessionId ? parent : null, title, archived: r.isArchived === true })
    }
    return out
  }

  private async read(file: string): Promise<Raw | null> {
    try {
      const st = await stat(file)
      const key = `${st.size}:${st.mtimeMs}`
      const hit = this.cache.get(file)
      if (hit?.key === key) return hit.raw
      const all = JSON.parse(await readFile(file, { encoding: 'utf8', flag: 'r' })) as Raw
      const raw: Raw = { sessionId: all.sessionId, cliSessionId: all.cliSessionId, forkedFromSessionId: all.forkedFromSessionId, title: all.title, isArchived: all.isArchived }
      this.cache.set(file, { key, raw })
      this.changed = true
      return raw
    } catch {
      return null
    }
  }

  private keep(): void {
    if (!this.keptFile || !this.changed) return
    this.changed = false
    try {
      mkdirSync(dirname(this.keptFile), { recursive: true })
      writeFileSync(`${this.keptFile}.tmp`, JSON.stringify({ version: KEPT_VERSION, entries: Object.fromEntries(this.cache) }))
      renameSync(`${this.keptFile}.tmp`, this.keptFile)
    } catch {
    }
  }
}

async function recordFiles(root: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (dir: string, depth: number) => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      if (e.isDirectory() && depth < 2) await walk(join(dir, e.name), depth + 1)
      else if (e.isFile() && /^local_.*\.json$/.test(e.name)) out.push(join(dir, e.name))
    }
  }
  await walk(root, 0)
  return out
}
