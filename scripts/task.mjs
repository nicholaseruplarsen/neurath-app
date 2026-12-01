#!/usr/bin/env node

import { cleanup } from './cleanup-branches.mjs'
import { linkDeps, pruneDeps } from './deps.mjs'
import { markLive } from './live.mjs'
import { recordOwner } from './worktrees.mjs'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

const git = (...args) => {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  } catch (e) {
    console.error(e.stderr?.trim() || e.message)
    process.exit(1)
  }
}

const main = dirname(resolve(git('rev-parse', '--git-common-dir')))
const tasks = process.env.HARNESS_TASKS_DIR ?? join(homedir(), '.neurath', 'tasks.noindex')
const older = process.env.HARNESS_TASKS_DIR ? [] : [`${basename(main)}-tasks.noindex`, `${basename(main)}-tasks`].map((d) => join(dirname(main), d))
const dropEmptyOlder = () => {
  for (const d of older) {
    try {
      if (!lstatSync(d).isDirectory()) continue
      const left = readdirSync(d).filter((f) => f !== '.DS_Store')
      if (left.length) continue
      rmSync(d, { recursive: true })
    } catch {}
  }
}

const devTree = git('worktree', 'list', '--porcelain').split('\n\n').find((b) => /^branch refs\/heads\/dev$/m.test(b))?.match(/^worktree (.+)$/m)?.[1]
const devTask = devTree ? join(devTree, 'scripts', 'task.mjs') : ''
if (!process.env.HARNESS_TASKS_DIR && resolve(import.meta.dirname, '..') === main && existsSync(devTask)) {
  const r = spawnSync(process.execPath, [devTask, ...process.argv.slice(2)], { cwd: dirname(dirname(devTask)), stdio: 'inherit' })
  process.exit(r.status ?? 1)
}

const [first, second] = process.argv.slice(2)

if (!first || first === '--help') {
  console.log('usage: npm run task -- <name> | --list | --remove <name>')
  process.exit(first ? 0 : 1)
}

if (first === '--list') {
  const out = git('worktree', 'list', '--porcelain')
  for (const block of out.split('\n\n')) {
    const path = block.match(/^worktree (.+)$/m)?.[1]
    const branch = block.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? '(detached)'
    if ([tasks, ...older].some((t) => path?.startsWith(`${t}/`))) console.log(`${basename(path)}\t${branch}\t${path}`)
  }
  process.exit(0)
}

if (first === '--remove') {
  if (!second) throw new Error('usage: npm run task -- --remove <name>')
  const dir = [tasks, ...older].map((t) => join(t, second)).find((d) => existsSync(d)) ?? join(tasks, second)
  const modules = join(dir, 'node_modules')
  if (existsSync(modules) && lstatSync(modules).isSymbolicLink()) unlinkSync(modules)
  git('worktree', 'remove', dir)
  dropEmptyOlder()
  console.log(`Removed ${dir}`)
  process.exit(0)
}

const name = first
if (!/^[\w./-]+$/.test(name)) throw new Error(`Not a valid branch name: ${name}`)
const dir = join(tasks, name.replace(/\//g, '-'))
if (existsSync(dir)) throw new Error(`${dir} already exists`)

const common = resolve(git('rev-parse', '--git-common-dir'))
const fetchedDev = (f) => {
  try {
    return Date.now() - statSync(f).mtimeMs < 90_000 && /\tbranch 'dev' of /.test(readFileSync(f, 'utf8'))
  } catch {
    return false
  }
}
let heads = [join(common, 'FETCH_HEAD')]
try {
  heads = heads.concat(readdirSync(join(common, 'worktrees')).map((w) => join(common, 'worktrees', w, 'FETCH_HEAD')))
} catch {}
if (!heads.some(fetchedDev)) git('fetch', '--quiet', 'origin', 'dev')
if (git('branch', '--list', name)) {
  try { cleanup(true) } catch (e) { console.warn(`Branch cleanup skipped: ${e.message}`) }
}
if (git('branch', '--list', name)) git('worktree', 'add', dir, name)
else git('worktree', 'add', '--quiet', '-b', name, dir, 'origin/dev')
dropEmptyOlder()
try { recordOwner(dir) } catch {}

markLive(dir)

spawn(process.execPath, [join(import.meta.dirname, 'cleanup-branches.mjs'), '--apply'], { cwd: main, detached: true, stdio: 'ignore' }).unref()

const deps = linkDeps(dir)
console.log(`node_modules: shared install ${deps.key}${deps.installed ? ' (installed now; later tasks reuse it)' : ''}`)
try {
  pruneDeps(main)
} catch (e) {
  console.warn(`Shared install cleanup skipped: ${e.message}`)
}

try {
  const ships = process.env.HARNESS_SHIPS_DIR || join(homedir(), '.neurath', 'ships')
  const day = Date.now() - 24 * 3600_000
  for (const f of readdirSync(ships).filter((f) => f.endsWith('.json'))) {
    const r = JSON.parse(readFileSync(join(ships, f), 'utf8'))
    if (r.state === 'failed' && Date.parse(r.startedAt) > day) console.log(`Ship of PR #${r.pr} failed: ${r.error} (log: ${r.log})`)
  }
} catch {
}

console.log(`\nTask ${name} is ready in:\n  ${dir}\n\nWork there. Never run npm run dev from it.\nWhat you save under src/ shows in the dev window at once; it reaches dev itself when you ship.\nIf a save doesn't show there, run \`npm run live -- status\` in the worktree: it says what the mirror holds back and why.`)
