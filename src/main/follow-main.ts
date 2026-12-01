import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { FollowState } from '../shared/follow'

const run = promisify(execFile)

async function git(root: string, ...args: string[]): Promise<string> {
  const native = process.platform === 'darwin' && process.arch === 'arm64'
  const { stdout } = await run(native ? '/usr/bin/arch' : 'git', [...(native ? ['-arm64', '-x86_64', 'git'] : []), '-C', root, ...args], { timeout: 60_000 })
  return stdout.trim()
}

export const isReleaseBranch = (b: string) => /^\d+\.\d+$/.test(b)

export async function followOnce(root: string, only?: string): Promise<FollowState> {
  const checkedAt = new Date().toISOString()
  let head: string | null = null
  try {
    head = await git(root, 'rev-parse', 'HEAD')
    const current = await git(root, 'rev-parse', '--abbrev-ref', 'HEAD')
    const branch = current
    if (only ? current !== only : !isReleaseBranch(current)) return { state: 'not-on-main', head, branch: current, checkedAt }
    if (await git(root, 'status', '--porcelain', '--untracked-files=no')) return { state: 'dirty', head, checkedAt }

    await git(root, 'fetch', '--quiet', 'origin', branch)
    const upstream = await git(root, 'rev-parse', `origin/${branch}`)
    if (upstream === head) return { state: 'up-to-date', head, checkedAt }
    const behind = Number(await git(root, 'rev-list', '--count', `HEAD..origin/${branch}`))
    const ahead = Number(await git(root, 'rev-list', '--count', `origin/${branch}..HEAD`))
    if (ahead > 0) return { state: 'diverged', head, ahead, behind, checkedAt }
    if (await needsInstall(root, branch)) return { state: 'needs-install', head, behind, checkedAt }
    await git(root, 'merge', '--ff-only', '--quiet', `origin/${branch}`)
    return { state: 'pulled', head: await git(root, 'rev-parse', 'HEAD'), pulled: behind, checkedAt }
  } catch (e) {
    return { state: 'error', head, error: (e as Error).message.split('\n')[0], checkedAt }
  }
}

async function needsInstall(root: string, branch: string): Promise<boolean> {
  const changed = (await git(root, 'diff', '--name-only', 'HEAD', `origin/${branch}`, '--', 'package.json', 'package-lock.json')).split('\n').filter(Boolean)
  if (!changed.length) return false
  const installs = async (rev: string) => {
    try {
      const { scripts: _scripts, version: _version, ...pkg } = JSON.parse(await git(root, 'show', `${rev}:package.json`))
      const lock = JSON.parse(await git(root, 'show', `${rev}:package-lock.json`))
      delete lock.version
      if (lock.packages?.['']) delete lock.packages[''].version
      return JSON.stringify([pkg, lock])
    } catch {
      return null
    }
  }
  const [now, next] = await Promise.all([installs('HEAD'), installs(`origin/${branch}`)])
  return now === null || now !== next
}

export function followMain(root: string, onState: (s: FollowState) => void, intervalMs = 60_000): { stop: () => void; check: () => void } {
  let busy = false
  const tick = async () => {
    if (busy) return
    busy = true
    try {
      onState(await followOnce(root))
    } finally {
      busy = false
    }
  }
  void tick()
  const timer = setInterval(tick, intervalMs)
  return { stop: () => clearInterval(timer), check: () => void tick() }
}
