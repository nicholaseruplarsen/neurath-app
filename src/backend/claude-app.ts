import { link, readdir, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DesktopSessions } from './sessions/desktop'

export interface MirroredChat {
  id: string
  title: string
  cwd: string
  createdAt: string
  updatedAt: string
  archived: boolean
}

export class ClaudeAppMirror {
  private records: DesktopSessions
  private done = new Set<string>()
  private running: Promise<void> | null = null

  constructor(
    readonly appDir: string | null,
    private permissionMode: string
  ) {
    this.records = new DesktopSessions(appDir)
  }

  sync(chats: MirroredChat[]): Promise<void> {
    if (!this.appDir) return Promise.resolve()
    const todo = chats.filter((c) => !this.done.has(c.id))
    if (!todo.length || this.running) return this.running ?? Promise.resolve()
    this.running = this.pass(todo)
      .catch((e: Error) => console.warn(`Could not mirror chats into the Claude app: ${e.message}`))
      .finally(() => (this.running = null))
    return this.running
  }

  private async pass(chats: MirroredChat[]): Promise<void> {
    const known = await this.records.records()
    const folder = await liveFolder(join(this.appDir!, 'claude-code-sessions'))
    for (const c of chats) {
      if (known.has(c.id)) {
        this.done.add(c.id)
        continue
      }
      if (!folder) return
      if (await writeOnce(join(folder, `local_${c.id}.json`), JSON.stringify(record(c, this.permissionMode)))) this.done.add(c.id)
    }
  }
}

function record(c: MirroredChat, permissionMode: string) {
  const now = Date.now()
  const created = Date.parse(c.createdAt) || now
  return {
    sessionId: `local_${c.id}`,
    cliSessionId: c.id,
    cwd: c.cwd,
    originCwd: c.cwd,
    createdAt: created,
    lastActivityAt: Math.max(created, Date.parse(c.updatedAt) || created),
    indexedAt: now,
    isArchived: c.archived,
    title: c.title,
    permissionMode,
    sessionPermissionUpdates: [],
    alwaysAllowedReasons: [],
    adoptedFromOtherSurface: true
  }
}

async function liveFolder(root: string): Promise<string | null> {
  let best: { dir: string; at: number } | null = null
  for (const account of await names(root))
    for (const org of await names(join(root, account))) {
      const dir = join(root, account, org)
      for (const f of await names(dir)) {
        if (!f.startsWith('local_') || !f.endsWith('.json')) continue
        const at = await stat(join(dir, f)).then((s) => s.mtimeMs, () => 0)
        if (!best || at > best.at) best = { dir, at }
      }
    }
  return best?.dir ?? null
}

const names = (dir: string) => readdir(dir).catch(() => [] as string[])

async function writeOnce(path: string, content: string): Promise<boolean> {
  const tmp = `${path}.${process.pid}.neurath-tmp`
  await writeFile(tmp, content, { flag: 'wx' })
  try {
    await link(tmp, path)
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return true
    throw e
  } finally {
    await unlink(tmp).catch(() => undefined)
  }
}
