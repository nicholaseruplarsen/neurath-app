import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { agentStores, descend, FETCHABLE_TOOLS, isChat, summarize, tilde, toolsToInstallOnStart, toolState, type AgentStore, type DiscoverView, type StoreScan, type ToolState } from '../shared/discover'

const run = promisify(execFile)
const FRESH_MS = 5_000

async function countFiles(store: AgentStore & { layout: { kind: 'files' } }): Promise<{ count: number; newest: number | null }> {
  const { layout } = store
  let count = 0
  let newest: number | null = null
  const walk = async (dir: string, depth: number, parentName: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    await Promise.all(
      entries.map(async (e) => {
        const path = join(dir, e.name)
        const isDir = e.isDirectory()
        if (isChat(layout, e.name, isDir, depth, parentName)) {
          count++
          const m = (await stat(path).catch(() => null))?.mtimeMs ?? null
          if (m != null && (newest == null || m > newest)) newest = m
        } else if (isDir && descend(layout, e.name, depth)) await walk(path, depth + 1, e.name)
      })
    )
  }
  await walk(store.root, 0, '')
  return { count, newest }
}

async function countSqlite(root: string, query: string): Promise<number> {
  const { stdout } = await run('sqlite3', [`file:${root}?immutable=1`, query], { timeout: 5_000 })
  return Number(stdout.trim())
}

async function scanStore(store: AgentStore, home: string): Promise<StoreScan> {
  const base = { agent: store.agent, label: store.label, root: tilde(store.root, home) }
  const s = await stat(store.root).catch(() => null)
  if (!s) return { ...base, exists: false, count: null, newest: null }
  try {
    if (store.layout.kind === 'sqlite') return { ...base, exists: true, count: await countSqlite(store.root, store.layout.query), newest: s.mtimeMs }
    return { ...base, exists: true, ...(await countFiles(store as AgentStore & { layout: { kind: 'files' } })) }
  } catch (e) {
    return { ...base, exists: true, count: null, newest: s.mtimeMs, error: (e as Error).message.split('\n')[0] }
  }
}

export class Discover {
  private last: DiscoverView | null = null
  private running: Promise<DiscoverView> | null = null

  constructor(private readonly home = homedir(), private readonly env: NodeJS.ProcessEnv = process.env) {}

  scan(fresh = false): Promise<DiscoverView> {
    if (!fresh && this.last && Date.now() - this.last.at < FRESH_MS) return Promise.resolve(this.last)
    this.running ??= (async () => {
      const t0 = Date.now()
      const scans = await Promise.all(agentStores(this.env, this.home, process.platform).map((s) => scanStore(s, this.home)))
      this.last = summarize(scans, Date.now(), Date.now() - t0)
      return this.last
    })().finally(() => (this.running = null))
    return this.running
  }

  private where(name: string): string | null {
    const dirs = [...(this.env.PATH ?? '').split(delimiter), join(this.home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']
    for (const d of dirs) {
      if (!d) continue
      const p = join(d, name)
      try {
        if (statSync(p).isFile()) return tilde(p, this.home)
      } catch {}
    }
    return null
  }

  tools(): ToolState[] {
    return FETCHABLE_TOOLS.map((t) => toolState(t, this.where(t.name), `${process.platform}-${process.arch}`))
  }

  async installOnStart(): Promise<string[]> {
    const record = join(this.home, '.neurath', 'tools-installed.json')
    let once: string[] = []
    try {
      once = JSON.parse(readFileSync(record, 'utf8'))
    } catch {}
    const installed: string[] = []
    for (const name of toolsToInstallOnStart(FETCHABLE_TOOLS, once, `${process.platform}-${process.arch}`, (n) => !!this.where(n))) {
      try {
        await this.install(name)
        installed.push(name)
      } catch (e) {
        console.error(`search tools: ${name} not installed: ${(e as Error).message}`)
      }
    }
    if (installed.length) {
      mkdirSync(dirname(record), { recursive: true })
      writeFileSync(record, JSON.stringify([...once, ...installed]))
    }
    return installed
  }

  async install(name: unknown): Promise<ToolState> {
    const tool = FETCHABLE_TOOLS.find((t) => t.name === name)
    if (!tool) throw new Error(`No fetchable tool ${String(name)}; they are ${FETCHABLE_TOOLS.map((t) => t.name).join(', ')}`)
    const build = tool.builds[`${process.platform}-${process.arch}`]
    if (!build) throw new Error(`No ${tool.name} build for ${process.platform}-${process.arch}; see ${tool.home}`)
    const res = await fetch(build.url, { redirect: 'follow', signal: AbortSignal.timeout(120_000) })
    if (!res.ok) throw new Error(`Download of ${tool.name} failed: HTTP ${res.status}`)
    const bytes = Buffer.from(await res.arrayBuffer())
    const sha = createHash('sha256').update(bytes).digest('hex')
    if (sha !== build.sha256) throw new Error(`${tool.name}'s download doesn't match its published checksum (got ${sha.slice(0, 12)}…); nothing was installed`)
    const work = mkdtempSync(join(tmpdir(), `neurath-${tool.name}-`))
    try {
      const archive = join(work, 'release.tar.gz')
      writeFileSync(archive, bytes)
      await run('tar', ['-xzf', archive, '-C', work, tool.name], { timeout: 60_000 })
      const bin = join(this.home, '.local', 'bin')
      mkdirSync(bin, { recursive: true })
      const to = join(bin, tool.name)
      if (existsSync(to)) throw new Error(`${tilde(to, this.home)} already exists; left it as it is`)
      copyFileSync(join(work, tool.name), to)
      chmodSync(to, 0o755)
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
    return this.tools().find((t) => t.name === tool.name)!
  }
}
