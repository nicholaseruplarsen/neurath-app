import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Provider, SessionTranscript } from '../../shared/sessions'
import { present, type FullTranscript } from './present'

export const SNAPSHOT_ITEMS = 300
const WRITE_EVERY_MS = 15_000
const KEEP_MS = 30 * 24 * 3600_000

interface Snapshot {
  cut: string
  size: number
  transcript: SessionTranscript
}

export class Snapshots {
  private read = new Set<string>()
  private written = new Map<string, { at: number; size: number }>()

  constructor(private dir: string) {
    void this.prune()
  }

  has(provider: Provider, id: string): boolean {
    return existsSync(this.file(provider, id))
  }

  current(provider: Provider, id: string): boolean {
    return this.read.has(`${provider}:${id}`)
  }

  async get(provider: Provider, id: string, want: number, cut: string): Promise<SessionTranscript | null> {
    if (want > SNAPSHOT_ITEMS) return null
    try {
      const s = JSON.parse(await readFile(this.file(provider, id), 'utf8')) as Snapshot
      if (s.cut !== cut || !Array.isArray(s.transcript?.items)) return null
      const t = s.transcript
      const items = t.items.slice(-Math.max(1, want))
      return { ...t, items, omitted: t.omitted + t.items.length - items.length, snapshot: true }
    } catch {
      return null
    }
  }

  keep(provider: Provider, id: string, t: FullTranscript, cut: string): void {
    const key = `${provider}:${id}`
    this.read.add(key)
    const size = t.summary.sizeBytes
    const last = this.written.get(key)
    if (last && (last.size === size || Date.now() - last.at < WRITE_EVERY_MS)) return
    this.written.set(key, { at: Date.now(), size })
    const snap: Snapshot = { cut, size, transcript: present(t, SNAPSHOT_ITEMS) }
    const file = this.file(provider, id)
    const tmp = `${file}.${process.pid}.tmp`
    void mkdir(this.dir, { recursive: true })
      .then(() => writeFile(tmp, JSON.stringify(snap)))
      .then(() => rename(tmp, file))
      .catch(() => undefined)
  }

  private file(provider: Provider, id: string): string {
    return join(this.dir, `${provider}-${id.replace(/[^\w.-]/g, '_')}.json`)
  }

  private async prune(): Promise<void> {
    try {
      const cut = Date.now() - KEEP_MS
      for (const name of await readdir(this.dir)) {
        const f = join(this.dir, name)
        if ((await stat(f)).mtimeMs < cut) await unlink(f).catch(() => undefined)
      }
    } catch {
    }
  }
}
