import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { STALE_MS } from '../shared/dev-follow'
import { parsePreview } from './preview'

const read = (file: string) => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

function followedAt(file: string): number | null {
  if (!existsSync(file)) return 0
  try {
    return Date.parse(JSON.parse(read(file)).at) || null
  } catch {
    return null
  }
}

function isPreview(pid: number): boolean {
  try {
    return execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8', timeout: 5000 }).includes('preview.mjs')
  } catch {
    return false
  }
}

export function keepDevPreview(
  file: string,
  start: () => Promise<void>,
  {
    followFile = join(homedir(), '.neurath', 'dev-follow.json'),
    everyMs = 30_000,
    log = console.log,
    restart = undefined as ((reason: string) => Promise<unknown>) | undefined
  } = {}
): () => void {
  let tick = Date.now()
  let watched = { pid: 0, since: 0 }
  let retryAt = 0
  let starting = false
  const check = async () => {
    const now = Date.now()
    const woke = now - tick > everyMs * 2
    tick = now
    if (starting || now < retryAt) return
    let p = parsePreview(read(file))
    if (p && !isPreview(p.pid)) p = null
    if (p && p.branch !== 'dev') return
    if (p) {
      if (woke || watched.pid !== p.pid) watched = { pid: p.pid, since: now }
      const at = followedAt(followFile)
      if (at === null || now - watched.since < STALE_MS || now - at < STALE_MS) return
      log(`[neurath] dev preview ${p.pid} last followed origin/dev ${Math.round((now - at) / 60_000)} minutes ago; restarting it`)
      if (!restart) {
        try {
          process.kill(p.pid, 'SIGKILL')
        } catch {}
      }
    } else log('[neurath] no dev preview is running; starting it')
    starting = true
    try {
      await (p && restart ? restart(`dev-keeper: it last followed origin/dev ${Math.round((now - (followedAt(followFile) ?? now)) / 60_000)} minutes ago`) : start())
      retryAt = 0
    } catch (e) {
      log(`[neurath] could not start the dev preview: ${(e as Error).message}`)
      retryAt = Date.now() + 2 * 60_000
    } finally {
      starting = false
    }
  }
  void check()
  const timer = setInterval(check, everyMs)
  timer.unref()
  return () => clearInterval(timer)
}
