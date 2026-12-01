#!/usr/bin/env node

import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import postcss from 'postcss'
import { checkParity } from './parity.mjs'
import { lintPaths } from './lint.mjs'
import { checkWindowFix, isUiChange, proofFor, uploadShots } from './proof.mjs'
import { checkSkills } from './skills-check.mjs'
import { pendingDir, pendingFor, pushSnapshots } from './snapshot.mjs'
import { MAP, writeFeatureMap } from './feature-map.mjs'
import { INDEX, writeMethodIndex } from './method-index.mjs'
import { iterating } from './iteration.mjs'
import { handoffText } from './deliver-guard.mjs'

export function parseArgs(argv) {
  const opts = { title: null, body: '', merge: true, wait: false, status: false, now: false, quick: false, after: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--no-merge') opts.merge = false
    else if (a === '--wait') opts.wait = true
    else if (a === '--quick') opts.quick = true
    else if (a === '--he-said') opts.heSaid = true
    else if (a === '--status') opts.status = true
    else if (a === '--now') opts.now = true
    else if (a === '--after') opts.after = argv[++i]
    else if (a === '--body') opts.body = argv[++i] ?? ''
    else if (a === '--body-file') opts.body = readFileSync(argv[++i], 'utf8')
    else if (a.startsWith('--')) throw new Error(`Unknown option ${a}`)
    else if (opts.title === null) opts.title = a
    else throw new Error(`Only one title, in quotes: got "${opts.title}" and "${a}"`)
  }
  if (!opts.status && !opts.after && !opts.title?.trim()) throw new Error('usage: npm run ship -- "<PR title>" [--body <text> | --body-file <file>] [--no-merge | --quick] [--wait] | --status [--now]')
  return opts
}

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts })
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed`)
}
const out = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim()
const step = (s) => console.log(`\n▸ ${s}`)

let shipping = null
function finish(state, error = null) {
  const r = shipping !== null ? readRecord(record(shipping)) : null
  if (r && r.pid === process.pid) writeRecord({ ...r, state, error, endedAt: new Date().toISOString() })
}

const SHIPS = process.env.HARNESS_SHIPS_DIR || join(homedir(), '.neurath', 'ships')
const record = (n) => join(SHIPS, `${n}.json`)
const readRecord = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
const writeRecord = (r) => {
  mkdirSync(SHIPS, { recursive: true })
  writeFileSync(record(r.pr), JSON.stringify(r, null, 2))
}

const worktreeOwner = (root) => {
  try {
    const key = createHash('sha1').update(realpathSync(root)).digest('hex').slice(0, 16)
    const dir = process.env.WORKTREES_OWNERS || join(homedir(), '.neurath', 'worktree-owners')
    return JSON.parse(readFileSync(join(dir, `${key}.json`), 'utf8')).owner || null
  } catch {
    return null
  }
}

const openTask = (chat) => {
  try {
    const t = (JSON.parse(readFileSync(join(homedir(), '.neurath', 'agent', 'tasks.json'), 'utf8')).tasks || []).find((x) => x.id === chat)
    return !!t && t.state !== 'closed'
  } catch {
    return false
  }
}

const mergedBy = (chat, except) => {
  try {
    return readdirSync(SHIPS).filter((f) => /^\d+\.json$/.test(f)).map((f) => readRecord(join(SHIPS, f))).filter((r) => r && r.chat === chat && r.pr !== except && (r.state === 'merged' || r.github === 'merged')).length
  } catch {
    return 0
  }
}

function rolloverNotice(chat, pr) {
  if (!chat || !openTask(chat)) return ''
  const before = mergedBy(chat, pr)
  const how = 'end your turn now with a handoff: what merged, what is left, and the exact next steps, with the last line "Roll over: <the next step>". Neurath then starts a fresh chat for this task with your handoff and the whole goal, moves the ticket and closes this chat.'
  return before
    ? `\n\nRoll over now: this chat has merged ${before + 1} PRs. Don't start the next PR here; ${how}`
    : `\n\nIf this task needs another PR or a long watch after this one, don't go on in this chat: ${how} Only short follow-through on this PR (a deploy, a message, a check) stays here.`
}

const steps = {}
const timed = (name, fn) => {
  const t = Date.now()
  try {
    return fn()
  } finally {
    steps[name] = (steps[name] ?? 0) + Date.now() - t
  }
}

async function main() {
  process.env.GIT_SSH_COMMAND ??= `ssh -o ControlMaster=auto -o ControlPersist=1800 -o ServerAliveInterval=30 -o ControlPath=${join(homedir(), '.ssh', 'cm-ship-%C')}`
  const opts = parseArgs(process.argv.slice(2))
  if (opts.status) return status(opts.now)
  if (opts.after) return after(JSON.parse(opts.after))
  const root = out('git', ['rev-parse', '--show-toplevel'])
  const checkout = dirname(resolve(out('git', ['rev-parse', '--git-common-dir'])))
  const branch = out('git', ['rev-parse', '--abbrev-ref', 'HEAD'])
  if (branch === 'HEAD') throw new Error('Detached HEAD: check out your task branch first (git switch -c <branch>), then ship again')
  if (resolve(root) === resolve(checkout) || ['main', 'dev', 'preview'].includes(branch) || /^\d+\.\d+$/.test(branch) || branch.startsWith('release/')) throw new Error('Ship from a task worktree (npm run task -- <branch>), not the main checkout')
  const started = Date.now()
  const trailer = process.env.HARNESS_COMMIT_TRAILER
  const iterated = iterating()
  if (iterated && !opts.heSaid) throw new Error('Iteration mode is on for this chat: don’t ship until Owner says to. When he has, ship again with --he-said (lint, type-check and parity still run; the UI proof checks are skipped, since he looked himself).')

  if (out('git', ['status', '--porcelain'])) {
    step('Commit')
    timed('commit', () => {
      run('git', ['add', '-A'])
      run('git', ['commit', '-q', '-m', trailer ? `${opts.title}\n\n${trailer}` : opts.title])
    })
  }
  const mine = out('git', ['diff', '--name-only', out('git', ['merge-base', 'HEAD', 'origin/dev']), 'HEAD']).split('\n').filter(Boolean)
  if (iterated) opts.body = `${opts.body.trimEnd()}\n\nIteration mode: Owner checked this live himself; not checked: smoke, shot, before/after snapshot.\n`
  const fixShots = iterated ? [] : checkWindowFix(opts.title, opts.body, root)
  const shots = iterated ? [] : [...new Set([...proofFor(mine, opts.body, root), ...fixShots])]
  if (!iterated) checkSnapshot(mine, opts.body, branch)
  if (!iterated) checkSkills(mine, opts.body, root)
  opts.ui = isUiChange(mine)
  if (shots.length) timed('shots', () => (opts.body = uploadShots(root, branch, opts.body, shots)))
  const opening = openPr(branch, opts)
  opening.catch(() => {})

  for (let attempt = 1; ; attempt++) {
    step('Rebase on dev')
    let base
    timed('rebase', () => {
      run('git', ['fetch', '-q', 'origin', 'dev'])
      base = out('git', ['rev-parse', 'FETCH_HEAD'])
      const fork = out('git', ['merge-base', 'HEAD', base])
      const generated = [[MAP, writeFeatureMap, 'Feature map'], [INDEX, writeMethodIndex, 'Method index']]
      for (const [file, , what] of generated) {
        if (spawnSync('git', ['diff', '--quiet', fork, 'HEAD', '--', file]).status !== 1) continue
        if (spawnSync('git', ['cat-file', '-e', `${fork}:${file}`]).status === 0) run('git', ['checkout', fork, '--', file])
        else run('git', ['rm', '-q', '-f', file])
        run('git', ['commit', '-q', '-m', `${what}: written again on dev`])
      }
      if (spawnSync('git', ['rebase', '-q', base], { stdio: 'inherit' }).status !== 0) {
        spawnSync('git', ['rebase', '--abort'], { stdio: 'ignore' })
        throw new Error('This branch conflicts with dev. Rebase it (git rebase origin/dev), resolve the conflicts, and ship again.')
      }
      for (const [file, write, what] of generated) {
        if (!write(root)) continue
        run('git', ['add', file])
        run('git', ['commit', '-q', '-m', what])
      }
    })
    step('Typecheck')
    const changedFiles = out('git', ['diff', '--name-only', `${base}...HEAD`]).split('\n').filter(Boolean)
    typecheck(changedFiles, root)
    timed('checks', () => {
      checkCss(changedFiles, root)
      checkLint(changedFiles, root)
      if (!iterated) checkBaseline(changedFiles, opts.body)
      checkParity(root)
    })

    const t = Date.now()
    const pr = await opening
    steps.prWait = (steps.prWait ?? 0) + Date.now() - t
    if (shipping === null) {
      shipping = pr.number
      console.log(`PR #${pr.number} ${pr.url}`)
      const chat = worktreeOwner(root)
      writeRecord({ pr: pr.number, url: pr.url, branch, title: opts.title, ...(chat ? { chat } : {}), pid: process.pid, startedAt: new Date(started).toISOString(), state: 'running' })
      timed('snapshots', () => {
        try {
          const ref = pushSnapshots(root, branch, pr.number, opts.title)
          if (ref) console.log(`Before/after snapshots: ${ref} (Neurath › Releases › #${pr.number})`)
        } catch (e) {
          console.log(`(before/after snapshots not pushed: ${e.message}; they stay in ${pendingFor(branch)?.dir})`)
        }
      })
    }
    if (!opts.merge) {
      timed('push', () => run('git', ['push', '-q', '--force', 'origin', `HEAD:refs/heads/${branch}`]))
      finish('open')
      return console.log(`\nPR #${pr.number} is open; not merged (--no-merge).`)
    }

    step('Push to dev')
    const head = out('git', ['commit-tree', 'HEAD^{tree}', '-p', base, '-m', `${opts.title} (#${pr.number})`, ...(trailer ? ['-m', trailer] : [])])
    const touches = out('git', ['diff', '--name-only', base, head]).split('\n').filter(Boolean)
    const stray = touches.filter((f) => !changedFiles.includes(f))
    if (spawnSync('git', ['merge-base', '--is-ancestor', base, 'HEAD']).status !== 0 || stray.length)
      throw new Error(`Refusing to push: the commit for dev would change files this branch doesn't (${stray.slice(0, 5).join(', ') || 'not rebased on dev'}). Nothing was pushed; ship again.`)
    const push = timed('push', () => spawnSync('git', ['push', '-q', '--atomic', 'origin', `${head}:refs/heads/dev`, `+${head}:refs/heads/${branch}`], { encoding: 'utf8' }))
    if (push.status !== 0) {
      if (attempt < 5 && /non-fast-forward|fetch first|rejected/i.test(push.stderr)) {
        console.log('(dev moved while this shipped: rebasing on it and checking again)')
        continue
      }
      process.stderr.write(push.stderr)
      throw new Error('git push to dev failed')
    }
    if (spawnSync('git', ['merge-base', '--is-ancestor', 'refs/remotes/origin/dev', head], { cwd: checkout }).status === 0)
      spawnSync('git', ['update-ref', 'refs/remotes/origin/dev', head], { cwd: checkout })
    const follow = join(homedir(), '.neurath', 'follow-now')
    if (existsSync(dirname(follow))) writeFileSync(follow, iterated ? handoffText(head, pr.number, `Iterate ship #${pr.number}`) : '')
    const ms = Date.now() - started
    const log = record(pr.number).replace(/\.json$/, '.log')
    writeRecord({ ...readRecord(record(pr.number)), state: 'merged', commit: head, attempts: attempt, ms, steps, log, endedAt: new Date().toISOString() })
    const fd = openSync(log, 'w')
    spawn(process.execPath, [import.meta.filename, '--after', JSON.stringify({ pr: pr.number, head, root, checkout, branch })], { cwd: checkout, detached: true, stdio: ['ignore', fd, fd] }).unref()
    closeSync(fd)
    return console.log(`\nShipped PR #${pr.number} (${pr.url}) in ${(ms / 1000).toFixed(1)} s: dev is at ${head.slice(0, 7)}. GitHub's record and removing the worktree finish in the background (ship --status).${rolloverNotice(worktreeOwner(root), pr.number)}`)
  }
}

async function openPr(branch, opts) {
  const t = Date.now()
  await outAsync('git', ['push', '-q', '--force', 'origin', `HEAD:refs/heads/${branch}`])
  let pr
  try {
    const made = await outAsync('gh', ['api', 'repos/{owner}/{repo}/pulls', '-f', 'base=dev', '-f', `head=${branch}`, '-f', `title=${opts.title}`, '-f', `body=${opts.body || opts.title}`, '--jq', '[.number, .html_url] | @tsv'])
    const [number, url] = made.split('\t')
    pr = { number: Number(number), url }
  } catch (e) {
    pr = prFor(branch)
    if (!pr) throw new Error(`Could not open the PR: ${e.stderr || e.message}`)
    spawnSync('gh', ['pr', 'edit', String(pr.number), '--title', opts.title, ...(opts.body ? ['--body', opts.body] : [])], { stdio: 'ignore' })
  }
  if (opts.ui) await outAsync('gh', ['api', `repos/{owner}/{repo}/issues/${pr.number}/labels`, '-f', 'labels[]=UI']).catch((e) => console.log(`(the UI label wasn't added: ${String(e.stderr || e.message).trim()})`))
  steps.pr = Date.now() - t
  return pr
}
const outAsync = (cmd, args) =>
  new Promise((ok, fail) => execFile(cmd, args, { encoding: 'utf8' }, (e, stdout, stderr) => (e ? fail(Object.assign(e, { stderr })) : ok(stdout.trim()))))

async function after({ pr, head, root, checkout, branch }) {
  const file = record(pr)
  const save = (fields) => writeRecord({ ...readRecord(file), ...fields })
  const t = Date.now()
  let state = ''
  for (let i = 0; i < 20 && state !== 'MERGED'; i++) {
    if (i) await sleep(2000)
    state = spawnSync('gh', ['pr', 'view', String(pr), '--json', 'state', '-q', '.state'], { cwd: checkout, encoding: 'utf8' }).stdout?.trim()
  }
  if (state !== 'MERGED') spawnSync('gh', ['pr', 'close', String(pr), '--comment', `Pushed to dev as ${head} by ship; GitHub didn't mark it merged.`], { cwd: checkout, stdio: 'inherit' })
  const github = state === 'MERGED' ? 'merged' : 'closed'
  const merge = Date.now() - t
  try {
    const c = Date.now()
    cleanUp(root, checkout, branch)
    rmSync(pendingDir(branch), { recursive: true, force: true })
    save({ github, after: 'done', steps: { ...readRecord(file)?.steps, merge, cleanup: Date.now() - c } })
  } catch (e) {
    save({ github, after: `failed: ${e.message}` })
    throw e
  }
}

function checkBaseline(files, body) {
  if (!files.some((f) => f.startsWith('src/renderer/') && f.endsWith('.tsx'))) return
  if (/^\s*UI baseline:/im.test(body)) return
  throw new Error('This changes the UI: walk docs/ui-baseline.md, then add a line to the PR body (--body-file) like "UI baseline: met" or "UI baseline: met except 7, the sort is not remembered yet" (or "UI baseline: n/a, <why>"), and ship again.')
}

function checkSnapshot(files, body, branch) {
  if (!isUiChange(files) || pendingFor(branch)) return
  if (/^\s*snapshot:\s*n\/a\b|not checked:[^\n]*(snapshot|before\/after)/im.test(body)) return
  throw new Error(
    'This changes the UI: capture a live before/after of the changed element with `npm run shot -- /tmp/<name>.png \'#/route\' --snapshot \'<css selector>\'` (one load gives the picture and the element’s HTML before, from dev, and after, from this worktree, in ~15 s; `npm run snapshot -- \'<selector>\' \'#/route\'` adds another element), and ship again; ship pushes it with the PR and the Releases screen shows it. If it can’t be captured, write "not checked: before/after snapshot (<why>)" in the PR body, or "Snapshot: n/a, <why>" when nothing visible changed.'
  )
}

function checkLint(files, root) {
  const problems = lintPaths(root, files)
  if (problems.length) throw new Error(`Lint (npm run lint):\n${problems.join('\n')}\nFix them and ship again.`)
}

function checkCss(files, root) {
  const bad = []
  for (const f of files.filter((f) => f.endsWith('.css') && existsSync(join(root, f)))) {
    const text = readFileSync(join(root, f), 'utf8')
    if (/^(<{7}|>{7}) |^={7}$/m.test(text)) bad.push(`${f}: merge conflict markers`)
    else
      try {
        postcss.parse(text, { from: f })
      } catch (e) {
        bad.push(`${f}:${e.line}:${e.column}: ${e.reason}`)
      }
  }
  if (bad.length) throw new Error(`Stylesheets that don't parse:\n${bad.join('\n')}\nFix them and ship again.`)
}

function typecheck(files, root) {
  if (!files.some((f) => /\.(tsx?|mts)$/.test(f))) return
  const t = Date.now()
  const waited = steps.lockWait ?? 0
  try {
    checkTypes(files, root)
  } finally {
    steps.typecheck = (steps.typecheck ?? 0) + Date.now() - t - ((steps.lockWait ?? 0) - waited)
  }
}
function checkTypes(files, root) {
  const mine = new Set(files)
  const errors = withLock('typecheck', () => tscErrors(root))
  if (!errors.length) return
  const elsewhere = errors.filter((e) => !mine.has(e.file))
  const devHas = elsewhere.length ? withLock('typecheck', () => devErrors(root)) : new Set()
  const caused = errors.filter((e) => mine.has(e.file) || !devHas.has(e.key))
  if (caused.length) throw new Error(`Type errors this branch causes:\n${caused.map((e) => e.line).join('\n')}\nFix them and ship again.`)
  console.log(`(${errors.length} type error(s) dev already has; not this branch's)`)
}

const TSC_CACHE = join(homedir(), '.neurath', 'cache', 'ship.tsbuildinfo')

const errorsIn = (r) =>
  (r.stdout + r.stderr)
    .split('\n')
    .filter((l) => / error TS\d+/.test(l))
    .map((line) => ({ line, file: line.split('(')[0], key: line.replace(/\(\d+,\d+\)/, '') }))

function tscErrors(cwd) {
  const native = join(cwd, 'node_modules/tsgo/bin/tsc')
  if (existsSync(native)) {
    try {
      const config = JSON.parse(readFileSync(join(cwd, 'tsconfig.json'), 'utf8'))
      delete config.compilerOptions.baseUrl
      const paths = config.compilerOptions.paths ?? {}
      config.compilerOptions.paths = Object.fromEntries(Object.entries(paths).map(([k, v]) => [k, v.map((p) => (p.startsWith('.') ? p : `./${p}`))]))
      writeFileSync(join(cwd, '.ship.tsconfig.json'), JSON.stringify(config))
      const r = spawnSync(process.execPath, [native, '--noEmit', '-p', '.ship.tsconfig.json'], { cwd, encoding: 'utf8' })
      const errors = errorsIn(r)
      if ((r.status === 0 || (r.status === 1 && errors.length)) && !errors.some((e) => e.file.endsWith('tsconfig.json'))) return errors
      console.log(`(TypeScript 7 didn't run cleanly, exit ${r.status}; checking with tsc 5)`)
    } catch (e) {
      console.log(`(TypeScript 7 skipped: ${e.message}; checking with tsc 5)`)
    }
  }
  const info = join(cwd, '.ship.tsbuildinfo')
  try {
    copyFileSync(TSC_CACHE, info)
  } catch {
  }
  const r = spawnSync(process.execPath, [join(cwd, 'node_modules/typescript/bin/tsc'), '--noEmit', '-p', 'tsconfig.json', '--incremental', '--tsBuildInfoFile', info], { cwd, encoding: 'utf8' })
  try {
    mkdirSync(dirname(TSC_CACHE), { recursive: true })
    copyFileSync(info, `${TSC_CACHE}.${process.pid}`)
    renameSync(`${TSC_CACHE}.${process.pid}`, TSC_CACHE)
  } catch {
  }
  return errorsIn(r)
}

function devErrors(root) {
  const tmp = join(homedir(), '.neurath', 'cache', `typecheck-dev-${process.pid}`)
  run('git', ['worktree', 'add', '-q', '--detach', tmp, 'origin/dev'], { cwd: root })
  try {
    spawnSync('ln', ['-s', join(root, 'node_modules'), join(tmp, 'node_modules')])
    return new Set(tscErrors(tmp).map((e) => e.key))
  } finally {
    spawnSync('git', ['worktree', 'remove', '--force', tmp], { cwd: root, stdio: 'ignore' })
  }
}

function withLock(name, fn) {
  const dir = join(SHIPS, `${name}.lock`)
  mkdirSync(SHIPS, { recursive: true })
  const t = Date.now()
  for (let said = false; ; ) {
    try {
      mkdirSync(dir)
      writeFileSync(join(dir, 'pid'), String(process.pid))
      break
    } catch {
      const pid = Number(readRecordText(join(dir, 'pid')))
      if (pid && !alive(pid)) {
        rmSync(dir, { recursive: true, force: true })
        continue
      }
      if (!said) console.log(`(waiting for another ship's ${name})`)
      said = true
      spawnSync('sleep', ['1'])
    }
  }
  steps.lockWait = (steps.lockWait ?? 0) + Date.now() - t
  try {
    return fn()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
const readRecordText = (f) => {
  try {
    return readFileSync(f, 'utf8')
  } catch {
    return ''
  }
}
function cleanUp(root, checkout, branch) {
  step('Remove the worktree and the branch')
  run('node', [join(root, 'scripts/task.mjs'), '--remove', basename(root)], { cwd: checkout })
  spawnSync('git', ['branch', '-D', branch], { cwd: checkout, stdio: 'ignore' })
  const del = spawnSync('git', ['push', '-q', 'origin', '--delete', branch], { cwd: checkout, encoding: 'utf8' })
  if (del.status !== 0 && !/remote ref does not exist/.test(del.stderr)) console.warn(`Could not delete origin/${branch}: ${del.stderr.trim()}`)
}

async function status(now = false) {
  const day = Date.now() - 24 * 3600_000
  const all = () =>
    (existsSync(SHIPS) ? readdirSync(SHIPS) : [])
      .filter((f) => f.endsWith('.json'))
      .map((f) => readRecord(join(SHIPS, f)))
      .filter((r) => r && Date.parse(r.startedAt) > day)
  const going = (r) => r.state === 'running' && alive(r.pid)
  let shown = false
  while (!now && all().some(going)) {
    if (!shown) console.log(`Waiting for ${all().filter(going).map((r) => `#${r.pr}`).join(', ')}…`)
    shown = true
    await sleep(5000)
  }
  const ships = all().sort((a, b) => a.pr - b.pr)
  if (!ships.length) return console.log('No ships in the last day.')
  let failed = false
  for (const r of ships) {
    const state = r.state === 'running' ? (going(r) ? 'running' : 'stopped') : r.state
    const bad = state === 'failed' || state === 'stopped'
    failed ||= bad
    const afterBad = typeof r.after === 'string' && r.after.startsWith('failed')
    const took = r.ms ? ` in ${(r.ms / 1000).toFixed(1)} s (${Object.entries(r.steps ?? {}).filter(([k]) => k !== 'merge' && k !== 'cleanup').map(([k, v]) => `${k} ${(v / 1000).toFixed(1)}`).join(', ')})` : ''
    console.log(`#${r.pr} ${state}${took}${r.error ? `: ${r.error}` : state === 'stopped' ? ': its process ended without saying how' : ''}${afterBad ? `; cleanup ${r.after}` : ''} · ${r.title}${bad || afterBad ? ` (log: ${r.log})` : ''}`)
  }
  if (failed) process.exit(1)
}

function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}

function prFor(branch) {
  const list = JSON.parse(out('gh', ['pr', 'list', '--head', branch, '--state', 'open', '--base', 'dev', '--json', 'number,url']))
  return list[0] ?? null
}

async function checksState(n) {
  for (let i = 0; i < 5; i++) {
    const r = spawnSync('gh', ['pr', 'checks', String(n), '--json', 'bucket', '-q', '.[].bucket'], { encoding: 'utf8' })
    const buckets = r.stdout.trim().split('\n').filter(Boolean)
    if (buckets.length) {
      const passed = buckets.filter((b) => b === 'pass' || b === 'skipping').length
      const summary = `${passed} of ${buckets.length} checks passed`
      if (buckets.some((b) => b === 'fail' || b === 'cancel')) return { state: 'fail', summary }
      return { state: passed === buckets.length ? 'pass' : 'pending', summary }
    }
    await sleep(3000)
  }
  return { state: 'pending', summary: 'checks not reported yet' }
}

function conflicted(n) {
  const r = spawnSync('gh', ['api', `repos/{owner}/{repo}/pulls/${n}`, '--jq', '.mergeable_state'], { encoding: 'utf8' })
  return r.stdout.trim() === 'dirty'
}

export function outOfMinutes(link, annotations = jobAnnotations) {
  const job = link?.match(/\/job\/(\d+)/)?.[1]
  return Boolean(job) && /spending limit|payments have failed/i.test(annotations(job))
}
const jobAnnotations = (job) => spawnSync('gh', ['api', `repos/{owner}/{repo}/check-runs/${job}/annotations`, '--jq', '.[].message'], { encoding: 'utf8' }).stdout ?? ''

function hasChecks(n) {
  return spawnSync('gh', ['pr', 'checks', String(n)], { encoding: 'utf8' }).stdout.trim().length > 0
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

if (import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((e) => {
    console.error(`\nship: ${e.message}`)
    finish('failed', e.message)
    process.exit(1)
  })
