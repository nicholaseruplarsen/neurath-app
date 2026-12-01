import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync, readFileSync, openSync, closeSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { logEvent } from './events'
const exec = promisify(execFile)
const git = async (cwd: string, ...args: string[]) => (await exec('git', ['-C', cwd, ...args], { timeout: 30000 })).stdout.trim()

function electronIn(text: string): string | null {
  try {
    return (JSON.parse(text).packages?.['node_modules/electron']?.version as string | undefined) ?? null
  } catch {
    return null
  }
}

async function prepareDev(root: string): Promise<string> {
  const common = await git(root, 'rev-parse', '--git-common-dir')
  const checkout = dirname(resolve(root, common))
  const trees = await git(root, 'worktree', 'list', '--porcelain')
  const block = trees.split('\n\n').find(b => b.includes('\nbranch refs/heads/dev\n') || b.endsWith('\nbranch refs/heads/dev'))
  const dev = block?.match(/^worktree (.+)$/m)?.[1]
  if (!dev) throw new Error('The dev checkout is missing. Check it out in a worktree: git worktree add <folder> dev.')
  const gitDir = await git(dev, 'rev-parse', '--absolute-git-dir')
  let mirrored = new Set<string>()
  try {
    mirrored = new Set(Object.keys(JSON.parse(readFileSync(join(gitDir, 'neurath-live.json'), 'utf8')).files ?? {}))
  } catch {}
  const own = (await git(dev, 'diff', '--name-only', 'HEAD', '--')).split('\n').filter(f => f && !mirrored.has(f))
  if (own.length) throw new Error('Dev has local edits. Commit or move them before switching.')
  await git(dev, 'fetch', '--quiet', 'origin', 'dev').catch(() => {})
  if (Number(await git(dev, 'rev-list', '--count', 'origin/dev..HEAD')) > 0) throw new Error('Dev has unpublished commits. Switching will not overwrite them.')
  const lock = join(checkout, 'package-lock.json')
  const wanted = electronIn(await git(dev, 'show', 'origin/dev:package-lock.json'))
  const installed = existsSync(lock) ? electronIn(readFileSync(lock, 'utf8')) : null
  if (!wanted || !installed || wanted !== installed) throw new Error(`Dev needs Electron ${wanted ?? '?'} and the app runs ${installed ?? '?'}. Release dev (or install its Electron in the app checkout) to run it.`)
  if (!mirrored.size) await git(dev, 'merge', '--ff-only', '--quiet', 'origin/dev')
  return dev
}

const previewFile = () => process.env.HARNESS_PREVIEW_FILE || join(homedir(), '.neurath/preview.json')
const beside = (name: string) => join(dirname(previewFile()), name)
const readJson = <T,>(f: string): T | null => {
  try { return JSON.parse(readFileSync(f, 'utf8')) as T } catch { return null }
}
async function isPreview(pid: unknown): Promise<boolean> {
  if (typeof pid !== 'number' || pid <= 0) return false
  try { process.kill(pid, 0) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EPERM') return false }
  try { return (await exec('ps', ['-p', String(pid), '-o', 'command='], { timeout: 5000 })).stdout.includes('preview.mjs') } catch { return false }
}
export type PreviewOwner = { pid: number; branch: string; root: string | null }
export async function previewOwner(): Promise<PreviewOwner | null> {
  const lock = readJson<{ pid: number; branch: string }>(beside('preview.lock'))
  const state = readJson<{ root?: string; pid?: number }>(beside('window-state.json'))
  const p = readJson<{ pid: number; branch: string; root: string }>(previewFile())
  if (lock && await isPreview(lock.pid)) return { pid: lock.pid, branch: lock.branch, root: p?.pid === lock.pid ? p.root : state?.pid === lock.pid ? state.root ?? null : null }
  if (p && await isPreview(p.pid)) return { pid: p.pid, branch: p.branch, root: p.root }
  return null
}

function noteStart(error: string | null): void {
  try { writeFileSync(beside('preview-start.json'), JSON.stringify({ error, at: new Date().toISOString() }) + '\n') } catch {}
  if (error) logEvent('window.start-failed', { reason: error })
}

export type WindowBackend = {
  backend: 'preview' | 'own'
  window: { state: string; reason: string; since: string | null } | null
  problem: string | null
}
let fellBack = ''
export async function windowBackend(here: string): Promise<WindowBackend> {
  const held = await previewOwner()
  const backend = held?.root && resolve(here).startsWith(resolve(held.root) + '/') ? 'preview' : 'own'
  const s = readJson<{ state: string; reason: string; since: string | null; pid?: number }>(beside('window-state.json'))
  const window = s ? { state: held ? s.state : 'stopped', reason: s.reason, since: s.since } : null
  const start = readJson<{ error: string | null; at: string }>(beside('preview-start.json'))
  let problem: string | null = null
  if (!held) {
    const why = start?.error && (!s?.since || start.at > s.since) ? start.error : s ? (s.state === 'stopped' ? `It stopped: ${s.reason}` : `Its owner ${s.pid} ended while ${s.state}`) : null
    problem = `The dev preview isn’t running (it restarts by itself within a minute)${why ? `. ${why}` : ''}`
  } else if (held.branch === 'dev' && backend === 'own') {
    problem = 'The window runs the release’s backend, not dev’s: the dev preview’s backend didn’t build or the switch is under way (see the main process log)'
  }
  const key = problem && (!held || backend === 'own') ? problem : ''
  if (key !== fellBack) {
    if (key) logEvent('window.fallback', { reason: key, backend })
    fellBack = key
  }
  return { backend, window, problem }
}

const logs = () => {
  const dir = process.platform === 'darwin' ? join(homedir(), 'Library/Logs/Neurath') : join(homedir(), '.neurath')
  mkdirSync(dir, { recursive: true })
  return join(dir, 'branch-preview.log')
}
function spawnPreview(dev: string, env: Record<string, string>) {
  const fd = openSync(logs(), 'a')
  const child = spawn(process.execPath, [join(dev, 'scripts/preview.mjs')], {
    cwd: dev, detached: true, stdio: ['ignore', fd, fd],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ...env }
  })
  closeSync(fd)
  return child
}

let switching: Promise<void> | null = null
export function startDevPreview(root: string): Promise<void> {
  if (switching) return switching
  switching = (async () => {
    const held = await previewOwner()
    if (held?.branch === 'dev') return
    let dev: string
    try {
      dev = await prepareDev(root)
    } catch (e) {
      noteStart((e as Error).message)
      throw e
    }
    const spawnedAt = new Date().toISOString()
    const child = spawnPreview(dev, { HARNESS_PREVIEW_FOLLOW_BRANCH: 'dev' })
    await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject) })
    child.unref()
    for (let i = 0; i < 100; i++) {
      if (readJson<{ pid: number }>(previewFile())?.pid === child.pid) return noteStart(null)
      if (child.exitCode !== null) {
        if (child.exitCode === 0 && (await previewOwner())) return noteStart(null)
        const own = readJson<{ error: string | null; at: string }>(beside('preview-start.json'))
        const why = own?.error && own.at >= spawnedAt ? own.error : `Dev preview failed to start. See ${logs()}.`
        noteStart(why)
        throw new Error(why)
      }
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    child.kill('SIGTERM')
    noteStart(`Dev preview did not start within 10 seconds. See ${logs()}.`)
    throw new Error(`Dev preview did not start within 10 seconds. See ${logs()}.`)
  })().finally(() => { switching = null })
  return switching
}

export async function startRollbackPreview(dir: string): Promise<number> {
  const spawnedAt = new Date().toISOString()
  const child = spawnPreview(dir, { HARNESS_PREVIEW_REPLACE_DEV: '1' })
  await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject) })
  child.unref()
  logEvent('window.rollback', { dir, pid: child.pid ?? null })
  for (let i = 0; i < 600; i++) {
    if (readJson<{ pid: number }>(previewFile())?.pid === child.pid) return child.pid ?? 0
    if (child.exitCode !== null) {
      const own = readJson<{ error: string | null; at: string }>(beside('preview-start.json'))
      throw new Error(own?.error && own.at >= spawnedAt ? own.error : `The last good build’s preview exited (${child.exitCode}) before taking the window. See ${logs()}.`)
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  child.kill('SIGTERM')
  throw new Error(`The last good build’s preview did not start within 60 seconds. See ${logs()}.`)
}

export async function restartPreview(root: string, reason: string): Promise<{ from: number | null; to: number | null; branch: string }> {
  const held = await previewOwner()
  logEvent('window.restart', { reason, pid: held?.pid ?? null, branch: held?.branch ?? 'dev' })
  if (!held) {
    await startDevPreview(root)
    return { from: null, to: (await previewOwner())?.pid ?? null, branch: 'dev' }
  }
  const dir = held.root
  if (!dir || !existsSync(join(dir, 'scripts/window-state.mjs'))) {
    throw new Error(`The running ${held.branch} preview's checkout (${dir ?? 'unknown'}) has no restart handover yet; it gets one with its next fast-forward of dev.`)
  }
  const child = spawnPreview(dir, { HARNESS_PREVIEW_SUCCEEDS: String(held.pid), ...(held.branch === 'dev' ? { HARNESS_PREVIEW_FOLLOW_BRANCH: 'dev' } : {}) })
  await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject) })
  child.unref()
  for (let i = 0; i < 1200; i++) {
    if (readJson<{ pid: number }>(beside('preview.next'))?.pid === child.pid || readJson<{ pid: number }>(previewFile())?.pid === child.pid) return { from: held.pid, to: child.pid ?? null, branch: held.branch }
    if (child.exitCode !== null) throw new Error(`The successor preview exited (${child.exitCode}) before taking over. See ${logs()}.`)
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error(`The successor preview was not ready within 120 seconds. See ${logs()}.`)
}
