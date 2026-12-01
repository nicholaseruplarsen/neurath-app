import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { logEvent } from './events.mjs'

const RELEASE = /^\d+\.\d+$/
const STATE = join(homedir(), '.neurath', 'release-follow.json')
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const tryGit = (cwd, ...args) => {
  try {
    return git(cwd, ...args)
  } catch {
    return null
  }
}
const newer = (a, b) => {
  const [x, y] = [a.split('.').map(Number), b.split('.').map(Number)]
  return x[0] - y[0] || x[1] - y[1]
}

export function appCheckout(root) {
  const first = tryGit(root, 'worktree', 'list', '--porcelain')?.split('\n\n')[0]
  return first?.match(/^worktree (.+)$/m)?.[1] ?? null
}

function lockOf(cwd, ref) {
  try {
    const lock = JSON.parse(git(cwd, 'show', `${ref}:package-lock.json`))
    delete lock.version
    if (lock.packages?.['']) delete lock.packages[''].version
    return JSON.stringify(lock)
  } catch {
    return null
  }
}

function note(state) {
  try {
    mkdirSync(join(homedir(), '.neurath'), { recursive: true })
    writeFileSync(STATE, JSON.stringify({ ...state, at: new Date().toISOString() }, null, 2) + '\n')
  } catch {}
}

const failed = new Set()

export function followRelease(root, log = console.log) {
  const checkout = appCheckout(root)
  if (!checkout || checkout === root) return
  const current = tryGit(checkout, 'branch', '--show-current')
  if (!current || !RELEASE.test(current)) return
  tryGit(checkout, 'fetch', '-q', 'origin')
  const releases = (tryGit(checkout, 'for-each-ref', '--format=%(refname:lstrip=3)', 'refs/remotes/origin/') ?? '').split('\n').filter((b) => RELEASE.test(b))
  const target = releases.sort(newer).at(-1)
  if (!target || newer(target, current) < 0) return
  const want = tryGit(checkout, 'rev-parse', `origin/${target}`)
  const head = tryGit(checkout, 'rev-parse', 'HEAD')
  if (!want || want === head || failed.has(want)) return
  if (tryGit(checkout, 'merge-base', '--is-ancestor', head, want) === null) return
  const local = tryGit(checkout, 'rev-parse', '--verify', '-q', `refs/heads/${target}`)
  if (local && local !== head && tryGit(checkout, 'merge-base', '--is-ancestor', local, want) === null) return
  const dirty = tryGit(checkout, 'status', '--porcelain', '--untracked-files=no')
  if (dirty !== '') {
    const why = `the app checkout ${checkout} has uncommitted changes, so it stays on ${current}`
    log(`release follow: ${why}`)
    note({ from: current, to: target, error: why })
    failed.add(want)
    return
  }
  const t = Date.now()
  log(`release follow: moving the app checkout from ${current} to ${target} (${want.slice(0, 7)})`)
  try {
    if (lockOf(checkout, 'HEAD') !== lockOf(checkout, want)) {
      git(checkout, 'checkout', want, '--', 'package.json', 'package-lock.json')
      log('release follow: dependencies changed; npm install in the app checkout')
      execFileSync('npm', ['install', '--no-audit', '--no-fund'], { cwd: checkout, encoding: 'utf8', timeout: 15 * 60_000, stdio: ['ignore', 'pipe', 'pipe'] })
      git(checkout, 'checkout', want, '--', 'package.json', 'package-lock.json')
    }
    git(checkout, 'switch', '-q', '-C', target, '--track', `origin/${target}`)
  } catch (e) {
    tryGit(checkout, 'checkout', 'HEAD', '--', 'package.json', 'package-lock.json')
    const why = String(e.stderr || e.message).trim().split('\n').slice(-3).join(' ')
    log(`release follow: could not move to ${target}: ${why}`)
    note({ from: current, to: target, error: why })
    logEvent('release.follow', { from: current, to: target, error: why })
    failed.add(want)
    return
  }
  log(`release follow: the app checkout is on ${target}; the window keeps running dev`)
  note({ from: current, to: target, sha: want, error: null, ms: Date.now() - t })
  logEvent('release.follow', { from: current, to: target, sha: want, ms: Date.now() - t })
}
