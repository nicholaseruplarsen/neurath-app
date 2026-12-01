import { createHash } from 'node:crypto'
import { closeSync, openSync, readSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { deserialize, serialize } from 'node:v8'
import { claudeReader, claudeTool, isPlumbing, settleClaudeTool, type ClaudeReader, type ReaderState } from './claude'
import { startsLine } from './jsonl'

const VERSION = createHash('sha256').update(claudeReader.toString()).update(claudeTool.toString()).update(settleClaudeTool.toString()).update(isPlumbing.toString()).digest('hex').slice(0, 16)
const MIN_BYTES = 4 * 1024 * 1024
const WRITE_EVERY_MS = 60_000
const KEEP_FILES = 40
const HEAD_BYTES = 4096

interface Saved {
  version: string
  path: string
  offset: number
  head: string
  state: ReaderState
}

export class ParsedTranscripts {
  private written = new Map<string, { at: number; offset: number }>()
  private writing = new Set<string>()

  constructor(private dir: string) {}

  async load(path: string, size: number): Promise<{ state: ReaderState; offset: number } | null> {
    try {
      const s = deserialize(await readFile(this.file(path))) as Saved
      if (s.version !== VERSION || s.path !== path || s.offset > size || !Array.isArray(s.state?.items)) return null
      if (head(path, s.offset) !== s.head || !(await startsLine(path, s.offset))) return null
      this.written.set(path, { at: 0, offset: s.offset })
      return { state: s.state, offset: s.offset }
    } catch {
      return null
    }
  }

  save(path: string, reader: ClaudeReader, offset: number): void {
    if (offset < MIN_BYTES || this.writing.has(path)) return
    const last = this.written.get(path)
    if (last && (last.offset >= offset || Date.now() - last.at < WRITE_EVERY_MS)) return
    this.written.set(path, { at: Date.now(), offset })
    let body: Buffer
    try {
      body = serialize({ version: VERSION, path, offset, head: head(path, offset), state: reader.state() } satisfies Saved)
    } catch {
      return
    }
    const file = this.file(path)
    const tmp = `${file}.${process.pid}.tmp`
    this.writing.add(path)
    void mkdir(this.dir, { recursive: true })
      .then(() => writeFile(tmp, body))
      .then(() => rename(tmp, file))
      .then(() => this.prune())
      .catch(() => unlink(tmp).catch(() => undefined))
      .finally(() => this.writing.delete(path))
  }

  private file(path: string): string {
    return join(this.dir, `${createHash('sha256').update(path).digest('hex').slice(0, 24)}.v8`)
  }

  private async prune(): Promise<void> {
    const names = (await readdir(this.dir)).filter((n) => n.endsWith('.v8'))
    if (names.length <= KEEP_FILES) return
    const dated = await Promise.all(names.map(async (n) => ({ f: join(this.dir, n), at: (await stat(join(this.dir, n)).catch(() => null))?.mtimeMs ?? 0 })))
    dated.sort((a, b) => b.at - a.at)
    for (const d of dated.slice(KEEP_FILES)) await unlink(d.f).catch(() => undefined)
  }
}

function head(path: string, offset: number): string {
  const fd = openSync(path, 'r')
  try {
    const b = Buffer.alloc(Math.min(HEAD_BYTES, offset))
    return b.subarray(0, readSync(fd, b, 0, b.length, 0)).toString('base64')
  } finally {
    closeSync(fd)
  }
}
