#!/usr/bin/env node

import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { buildSync } from 'esbuild'
import postcss from 'postcss'
import { closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, unwatchFile, watch, watchFile, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { depsAt, installAtInBackground, linkDeps, linkedKey, swapModules } from './deps.mjs'
import { logEvent } from './events.mjs'
import { planMerge } from './merge-plan.mjs'
import { restartDue } from './backend-gate.mjs'
import { allowance, lintBatch, linted } from './lint.mjs'
import { deliverNow, parseHandoff, touchesWindow } from './deliver-guard.mjs'
import { guardHere, presence } from './window-presence.mjs'
import { worktreeChat, worktreeIterating } from './iteration.mjs'

const MIRRORED = 'src'

let guardWas = ''
const guardHeld = new Set()
const iterOpen = new Set()
export function windowGuard(rels, what, worktree = null) {
  const shows = rels.filter(touchesWindow)
  if (!shows.length || !guardHere()) return null
  if (worktree && worktreeIterating(worktree)) {
    if (!iterOpen.has(worktree)) logEvent('window.deliver-open', { guard: 'iterating', why: 'its chat is in iteration mode: Owner watches these saves live', what, chat: worktreeChat(worktree), files: shows.slice(0, 8) })
    iterOpen.add(worktree)
    return null
  }
  iterOpen.delete(worktree)
  const p = presence()
  const d = deliverNow(p, Date.now())
  const key = `${d.ok}:${d.kind}`
  if (key !== guardWas) {
    guardWas = key
    logEvent(d.ok ? 'window.deliver-open' : 'window.deliver-held', { guard: d.kind, why: d.why, what, screen: p.screen, notesFloat: p.notesFloat, idleS: p.idleMs === null ? null : Math.round(p.idleMs / 1000), locked: p.locked, screenError: p.error, files: shows.slice(0, 8) })
  }
  return d.ok ? null : d.why
}
export const MARKER = 'neurath-live'

export const cleanGitEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith('GIT_') || k === 'GIT_TERMINAL_PROMPT' || k === 'GIT_SSH_COMMAND'))
export function explicitGitDir(cwd) {
  try {
    const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(join(cwd, '.git'), 'utf8'))
    return m ? realpathSync(m[1].trim().startsWith('/') ? m[1].trim() : join(cwd, m[1].trim())) : null
  } catch {
    return null
  }
}
const git = (cwd, ...args) => {
  const opts = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, timeout: 60000, env: cleanGitEnv() }
  try {
    return execFileSync('git', ['-C', cwd, ...args], opts).trim()
  } catch (e) {
    const dir = /not a git repository/.test(String(e.stderr ?? e.message)) && explicitGitDir(cwd)
    if (!dir) throw e
    logEvent('window.git-retry', { cwd, gitDir: dir, args: args.slice(0, 3) })
    return execFileSync('git', ['-C', cwd, `--git-dir=${dir}`, `--work-tree=${realpathSync(cwd)}`, ...args], opts).trim()
  }
}
const tryGit = (cwd, ...args) => {
  try {
    return git(cwd, ...args)
  } catch {
    return null
  }
}
const blobs = new Map()
const hasCommit = (cwd, rev) => spawnSync('git', ['-C', cwd, 'cat-file', '-e', `${rev}^{commit}`]).status === 0
function blob(cwd, rev, rel) {
  const key = `${rev}:${rel}`
  if (!blobs.has(key)) {
    const r = spawnSync('git', ['-C', cwd, 'show', key], { maxBuffer: 64 * 1024 * 1024 })
    if (r.status !== 0 && !hasCommit(cwd, rev)) return null
    if (blobs.size > 2000) blobs.clear()
    blobs.set(key, r.status === 0 ? r.stdout : null)
  }
  return blobs.get(key)
}
const read = (path) => {
  try {
    return readFileSync(path)
  } catch {
    return null
  }
}

const gitDir = (cwd) => git(cwd, 'rev-parse', '--absolute-git-dir')
const manifestPath = (dev) => join(gitDir(dev), 'neurath-live.json')
const remotes = new Map()
const heard = new Set()
export const isRemote = (worktree) => /^[\w.-]+:\//.test(worktree)
const hostOf = (worktree) => worktree.slice(0, worktree.indexOf(':'))
export function remoteReport(host, msg) {
  if (msg.type === 'worktrees') {
    heard.add(host)
    const keys = new Set(msg.list.map((w) => `${host}:${w.path}`))
    for (const key of remotes.keys()) if (hostOf(key) === host && !keys.has(key)) remotes.delete(key)
    for (const w of msg.list) {
      const key = `${host}:${w.path}`
      if (!remotes.has(key)) remotes.set(key, { branch: w.branch, base: null, files: new Map() })
      else remotes.get(key).branch = w.branch
    }
    return [...keys]
  }
  if (msg.type === 'snap') {
    const key = `${host}:${msg.worktree}`
    const r = remotes.get(key) ?? { branch: msg.branch, files: new Map() }
    const files = new Map()
    const times = new Map()
    for (const f of msg.files) {
      files.set(f.rel, f.gone ? null : f.data !== undefined ? Buffer.from(f.data, 'base64') : (r.files.get(f.rel) ?? null))
      times.set(f.rel, f.data !== undefined ? Date.now() : (r.times?.get(f.rel) ?? Date.now()))
    }
    remotes.set(key, { branch: msg.branch ?? r.branch, base: msg.base, files, times })
    return [key]
  }
  return []
}
const remoteSources = () => [...remotes.keys()]

export function readManifest(dev) {
  try {
    return JSON.parse(readFileSync(manifestPath(dev), 'utf8')).files ?? {}
  } catch {
    return {}
  }
}
function writeManifest(dev, files) {
  const path = manifestPath(dev)
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ files }, null, 2) + '\n')
  renameSync(tmp, path)
}

export function markLive(worktree) {
  writeFileSync(join(gitDir(worktree), MARKER), '')
}

export function sources(dev) {
  const here = realpathSync(dev)
  const out = []
  const blocks = git(dev, 'worktree', 'list', '--porcelain').split('\n\n')
  blocks.forEach((block, i) => {
    const path = block.match(/^worktree (.+)$/m)?.[1]
    const branch = block.match(/^branch refs\/heads\/(.+)$/m)?.[1]
    if (i === 0 || !path || !branch || !existsSync(path) || realpathSync(path) === here) return
    if (['main', 'dev', 'preview'].includes(branch) || /^\d+\.\d+$/.test(branch) || branch.startsWith('release/')) return
    try {
      if (existsSync(join(gitDir(path), MARKER))) out.push(path)
    } catch {
    }
  })
  return out
}

function shown(dev, worktree, base, rel) {
  const remote = remotes.get(worktree)
  const theirs = remote ? remote.files.get(rel) : read(join(worktree, rel))
  if (!theirs) return null
  const was = blob(remote ? dev : worktree, base, rel)
  const ours = blob(dev, git(dev, 'rev-parse', 'HEAD'), rel)
  if (!was || !ours || was.equals(ours)) return theirs
  const tmp = mkdtempSync(join(tmpdir(), 'neurath-live-'))
  try {
    writeFileSync(join(tmp, 'ours'), ours)
    writeFileSync(join(tmp, 'base'), was)
    writeFileSync(join(tmp, 'theirs'), theirs)
    const r = spawnSync('git', ['merge-file', '-p', join(tmp, 'ours'), join(tmp, 'base'), join(tmp, 'theirs')], { maxBuffer: 64 * 1024 * 1024 })
    return r.status === 0 ? r.stdout : null
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

function putAs(dev, rev, rel) {
  const text = blob(dev, rev, rel)
  const path = join(dev, rel)
  if (text === null) {
    const absent = hasCommit(dev, rev) && spawnSync('git', ['-C', dev, 'cat-file', '-e', `${rev}:${rel}`]).status !== 0
    if (absent) rmSync(path, { force: true })
    else logEvent('live.kept-file', { file: rel, rev: String(rev).slice(0, 12), why: 'its text at that commit could not be read, so it was not deleted' })
    return
  }
  const now = read(path)
  if (now && now.equals(text)) return
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

function restore(dev, rel) {
  putAs(dev, git(dev, 'rev-parse', 'HEAD'), rel)
}

function goingLast(dev, rels) {
  const head = git(dev, 'rev-parse', 'HEAD')
  const going = (rel) => blob(dev, head, rel) === null
  return [...rels.filter((r) => !going(r)), ...rels.filter(going)]
}

export function changed(worktree) {
  const base = tryGit(worktree, 'merge-base', 'HEAD', 'origin/dev')
  if (!base) return null
  const list = (out) => out.split('\0').filter(Boolean)
  return {
    base,
    files: [...new Set([...list(git(worktree, 'diff', '--name-only', '-z', base, '--', MIRRORED)), ...list(git(worktree, 'ls-files', '--others', '--exclude-standard', '-z', '--', MIRRORED))])]
  }
}

const JS = /\.(tsx?|jsx?|mjs|mts)$/
const EXTS = ['.ts', '.tsx', '.mts', '.mjs', '.js', '.jsx', '.json']

const modules = new Map()
function moduleOf(rel, text) {
  const key = `${rel}\0${text}`
  if (modules.has(key)) return modules.get(key)
  const ext = JS.exec(rel)[1]
  let info = null
  try {
    const r = buildSync({
      stdin: { contents: text.toString(), loader: { mts: 'ts', mjs: 'js' }[ext] ?? ext, sourcefile: rel },
      bundle: false,
      write: false,
      metafile: true,
      format: 'esm',
      jsx: 'automatic',
      logLevel: 'silent',
      outfile: 'out.js'
    })
    const code = r.outputFiles[0].text
    const imports = []
    for (const m of code.matchAll(/^import\s+(?:([\s\S]*?)\s+from\s+)?(["'])(.+?)\2/gm)) imports.push({ spec: m[3], names: clauseNames(m[1]) })
    for (const m of code.matchAll(/^export\s+(?:\*(?:\s+as\s+[\w$]+)?|\{([^}]*)\})\s+from\s+(["'])(.+?)\2/gm)) imports.push({ spec: m[3], names: m[1] ? listNames(m[1]) : [] })
    for (const m of code.matchAll(/\bimport\((["'])(.+?)\1\)/g)) imports.push({ spec: m[2], names: [] })
    const stars = [...code.matchAll(/^export\s+\*\s+from\s+(["'])(.+?)\1/gm)].map((m) => m[2])
    info = { imports, exports: new Set(Object.values(r.metafile.outputs)[0].exports), stars }
  } catch {}
  if (modules.size > 2000) modules.clear()
  modules.set(key, info)
  return info
}
const listNames = (list) => list.split(',').map((n) => n.trim().split(/\s+as\s+/)[0].replace(/^["']|["']$/g, '')).filter(Boolean)
function clauseNames(clause) {
  if (!clause || /^\*/.test(clause)) return []
  const names = []
  const braces = /\{([^}]*)\}/.exec(clause)
  if (braces) names.push(...listNames(braces[1]))
  if (/^[\w$]+/.test(clause) && !clause.startsWith('{')) names.push('default')
  return names
}

function view(dev, next) {
  const text = (rel) => (next.has(rel) ? next.get(rel) : read(join(dev, rel)))
  const isFile = (rel) => (next.has(rel) ? next.get(rel) !== null : existsSync(join(dev, rel)) && statSync(join(dev, rel)).isFile())
  const candidates = (from, spec) => {
    const clean = spec.replace(/[?#].*$/, '')
    let base
    if (clean.startsWith('.')) base = join(dirname(from), clean)
    else if (clean.startsWith('@/') && from.startsWith('src/renderer/')) base = join('src/renderer/src', clean.slice(2))
    else return undefined
    const tries = [base, ...EXTS.map((e) => base + e), ...EXTS.map((e) => join(base, 'index' + e))]
    if (/\.[mc]?js$/.test(base)) tries.push(...['.ts', '.tsx', '.mts'].map((e) => base.replace(/\.[mc]?js$/, e)))
    return tries
  }
  const resolveIn = (from, spec) => {
    const tries = candidates(from, spec)
    return tries && (tries.find(isFile) ?? null)
  }
  return { text, isFile, candidates, resolveIn }
}

const CONFLICT = /^(<{7}|>{7}) |^={7}$/m
function cssParses(text) {
  try {
    postcss.parse(text.toString())
    return true
  } catch {
    return false
  }
}

export function checkBatch(dev, next) {
  const { text, candidates, resolveIn } = view(dev, next)
  const exportsName = (rel, name, depth = 0) => {
    if (!JS.test(rel) || depth > 5) return true
    const m = moduleOf(rel, text(rel))
    if (!m) return true
    if (m.exports.has(name)) return true
    return m.stars.some((spec) => {
      const to = resolveIn(rel, spec)
      return to === undefined || (to !== null && name !== 'default' && exportsName(to, name, depth + 1))
    })
  }
  const problems = []
  const checkImports = (rel, only) => {
    const m = moduleOf(rel, text(rel))
    if (!m) return only ? undefined : problems.push(`${rel} doesn’t parse`)
    for (const { spec, names } of m.imports) {
      const to = resolveIn(rel, spec)
      if (to === undefined || (only && !(to === null ? candidates(rel, spec).some((f) => only.has(f)) : only.has(to)))) continue
      if (to === null) {
        problems.push(`${rel} imports ${spec}, which isn’t there`)
        continue
      }
      for (const name of names) if (!exportsName(to, name)) problems.push(`${rel} imports ${name === 'default' ? 'the default export' : name} from ${spec}, which doesn’t export it`)
    }
  }
  for (const [rel, t] of next) {
    if (t === null) continue
    if (CONFLICT.test(t.toString())) problems.push(`${rel} has merge conflict markers`)
    else if (JS.test(rel)) checkImports(rel)
    else if (rel.endsWith('.css') && !cssParses(t)) problems.push(`${rel} doesn’t parse`)
  }
  try {
    problems.push(...lintBatch(new Map([...next].filter(([rel, t]) => t !== null && linted(rel) && !CONFLICT.test(t.toString()))), allowance(dev)))
  } catch (e) {
    logEvent('live.lint-failed', { error: String(e?.message ?? e) })
  }
  const losing = [...next].filter(([rel, t]) => {
    if (!JS.test(rel)) return t === null
    const before = read(join(dev, rel))
    if (!before) return false
    if (t === null) return true
    const was = moduleOf(rel, before)
    const now = moduleOf(rel, t)
    return was && now && [...was.exports].some((n) => !now.exports.has(n))
  })
  if (losing.length) {
    const stems = [...new Set(losing.map(([rel]) => rel.split('/').pop().replace(/\.\w+$/, '')))]
    const hits = tryGit(dev, 'grep', '--untracked', '-l', '-F', ...stems.flatMap((s) => ['-e', s]), '--', MIRRORED)
    const touched = new Set(losing.map(([rel]) => rel))
    for (const rel of (hits ?? '').split('\n').filter(Boolean)) if (!next.has(rel) && JS.test(rel)) checkImports(rel, touched)
  }
  return [...new Set(problems)]
}

export function writeOrder(dev, next) {
  const now = view(dev, next)
  const was = view(dev, new Map())
  const rels = [...next.keys()]
  const after = new Map(rels.map((r) => [r, new Set()]))
  const loses = (rel) => {
    const t = next.get(rel)
    if (t === null) return true
    const before = was.text(rel)
    if (!before || !JS.test(rel)) return false
    const a = moduleOf(rel, before)
    const b = moduleOf(rel, t)
    return !!(a && b && [...a.exports].some((n) => !b.exports.has(n)))
  }
  const edges = (v, rel, add) => {
    const t = v.text(rel)
    const m = t && JS.test(rel) ? moduleOf(rel, t) : null
    for (const { spec } of m?.imports ?? []) {
      const to = v.resolveIn(rel, spec)
      if (to && to !== rel && next.has(to)) add(to)
    }
  }
  for (const rel of rels) {
    edges(now, rel, (to) => after.get(rel).add(to))
    edges(was, rel, (to) => loses(to) && after.get(to).add(rel))
  }
  const groups = []
  const left = new Set(rels)
  while (left.size) {
    const ready = [...left].filter((r) => ![...after.get(r)].some((d) => left.has(d)))
    const group = ready.length ? ready : [...left]
    groups.push(group)
    for (const r of group) left.delete(r)
  }
  return groups
}

export function syncWorktree(dev, worktree, manifest = readManifest(dev)) {
  const r = syncBatch(dev, worktree, manifest)
  found.set(worktree, { batch: r.held, files: r.files })
  publish(dev, manifest)
  return r
}

const found = new Map()
const wanted = new Map()
export const othersWanting = (rel, worktree) => [...(wanted.get(rel) ?? [])].filter((w) => w !== worktree)
const task = (worktree) => worktree.split('/').pop()

const holds = new Map()
const holdListeners = new Set()
export const heldBack = () => [...holds.values()]
export function onHeldBack(fn) {
  holdListeners.add(fn)
  return () => holdListeners.delete(fn)
}
export const STATUS = 'neurath-live-status.json'
const statusPath = (worktree) => join(gitDir(worktree), STATUS)

function publish(dev, manifest = readManifest(dev)) {
  const next = new Map()
  const entry = (w) => next.get(w) ?? next.set(w, { reasons: [], clashes: [], waits: [] }).get(w)
  for (const [w, f] of found) if (f.batch.length || f.files.length) entry(w).reasons.push(...f.batch, ...f.files)
  if (gate.waiting.size) {
    const at = new Date(dueAt(dev))
    const clock = at.toTimeString().slice(0, 8)
    for (const [w, files] of gate.waiting)
      entry(w).waits.push(`${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''} (and the rest of this batch) wait for the next backend restart, at ${clock}: ${BATCH_RULE(dev)}`)
  }
  for (const [rel, ws] of wanted) {
    const owner = manifest[rel]
    if (!owner || owner === MERGED) continue
    for (const w of ws) {
      if (owner !== w) entry(w).reasons.push(`${rel} clashes with ${task(owner)}, which saved it later: the window shows theirs until you save it again`)
      else if (ws.size > 1) entry(w).clashes.push(`${rel} clashes with ${othersWanting(rel, w).map(task).join(', ')}: the window shows yours, the newest save`)
    }
  }
  let moved = false
  for (const w of new Set([...holds.keys(), ...found.keys(), ...gate.waiting.keys()])) {
    const was = holds.get(w)
    const now = next.get(w)
    if (!now) {
      if (was) {
        holds.delete(w)
        moved = true
        logEvent('live.released', { task: task(w) })
      }
      try {
        if (!isRemote(w)) rmSync(statusPath(w), { force: true })
      } catch {}
      continue
    }
    if (was && was.reasons.join('\n') === now.reasons.join('\n') && was.clashes.join('\n') === now.clashes.join('\n') && was.waits.join('\n') === now.waits.join('\n')) continue
    const branch = remotes.get(w)?.branch ?? (isRemote(w) ? null : tryGit(w, 'rev-parse', '--abbrev-ref', 'HEAD'))
    const e = { worktree: w, branch: branch ?? task(w), ...now, since: was?.since ?? new Date().toISOString() }
    holds.set(w, e)
    moved = true
    logEvent('live.held', { task: task(w), branch: e.branch, reasons: e.reasons, clashes: e.clashes, waits: e.waits })
    try {
      if (!isRemote(w)) writeFileSync(statusPath(w), JSON.stringify(e, null, 2) + '\n')
    } catch {}
  }
  if (moved) for (const fn of holdListeners) fn(heldBack())
}

function saved(worktree, rel) {
  const remote = remotes.get(worktree)
  return remote ? !!remote.files.get(rel) : existsSync(join(worktree, rel))
}

function newer(worktree, other, rel) {
  const when = (w) => {
    if (isRemote(w)) return remotes.get(w)?.times?.get(rel) ?? 0
    try {
      return statSync(join(w, rel)).mtimeMs
    } catch {
      return 0
    }
  }
  return when(worktree) > when(other)
}

function syncBatch(dev, worktree, manifest) {
  const did = []
  const remote = remotes.get(worktree)
  const c = remote ? (remote.base ? { base: remote.base, files: [...remote.files.keys()] } : null) : existsSync(worktree) ? changed(worktree) : null
  if (remote && !c) return { did, held: [], files: [], later: [] }
  if (!remote && existsSync(worktree) && !c) return { did, held: [], files: ['every save is held: the worktree has no merge-base with origin/dev (git fetch origin dev)'], later: [] }
  const want = new Set(c?.files ?? [])
  for (const [rel, ws] of wanted) if (!want.has(rel) && ws.delete(worktree) && !ws.size) wanted.delete(rel)
  for (const rel of want) wanted.set(rel, (wanted.get(rel) ?? new Set()).add(worktree))
  const trip = tripped.get(worktree)
  if (trip) {
    if (trip.sig === signature(worktree, want)) return { did, held: [trip.reason], files: [], later: [] }
    tripped.delete(worktree)
  }
  const files = []
  const plan = new Map()
  for (const [rel, from] of Object.entries(manifest)) if (from === worktree && !want.has(rel)) plan.set(rel, null)
  for (const rel of want) {
    const owner = manifest[rel]
    const has = saved(worktree, rel)
    if (owner === MERGED) {
      if (has) files.push(`${rel} is held for up to a minute: a task that changed it just merged, and yours shows once dev takes that in`)
      continue
    }
    if (owner && owner !== worktree && !(has && newer(worktree, owner, rel))) continue
    if (!owner && tryGit(dev, 'status', '--porcelain', '--', rel) && !strayCopy(dev, rel)) {
      files.push(`${rel} is held: it is changed by hand in the dev checkout`)
      continue
    }
    const text = shown(dev, worktree, c.base, rel)
    if (text === null) {
      if (has) files.push(`${rel} is held: your change conflicts with dev’s newer version of it (a 3-way merge failed); rebase onto origin/dev`)
      if (owner === worktree) plan.set(rel, null)
      continue
    }
    const now = read(join(dev, rel))
    if (!now || !now.equals(text)) plan.set(rel, text)
    else manifest[rel] = worktree
  }
  if (!plan.size) {
    writeManifest(dev, manifest)
    return { did, held: [], files, later: [] }
  }
  const waitFor = windowGuard([...plan.keys()], `save from ${task(worktree)}`, worktree)
  if (waitFor) {
    if (!guardHeld.has(worktree)) logEvent('window.save-held', { task: task(worktree), files: [...plan.keys()].slice(0, 8), why: waitFor })
    guardHeld.add(worktree)
    writeManifest(dev, manifest)
    return { did, held: [], files: [...files, `these saves wait for the window: ${waitFor}`], later: [] }
  }
  if (guardHeld.delete(worktree)) logEvent('window.deliver', { what: 'save', task: task(worktree), files: [...plan.keys()].slice(0, 8) })
  const head = git(dev, 'rev-parse', 'HEAD')
  const next = new Map([...plan].map(([rel, t]) => [rel, t ?? blob(dev, head, rel)]))
  const held = checkBatch(dev, next)
  if (held.length) {
    writeManifest(dev, manifest)
    return { did, held, files, later: [] }
  }
  const restarting = restartFiles(dev, [...plan.keys()])
  if (restarting.length && !gate.opening) notePending(worktree, restarting.map((rel) => `${rel}:${createHash('sha1').update(plan.get(rel) ?? '').digest('hex')}`).join('\n'))
  if (!restarting.length) gate.waiting.delete(worktree)
  else if (!gateOpen(dev)) {
    if (!gate.waiting.has(worktree)) gate.log(`live: ${task(worktree)}'s backend change waits ${gateIn(dev)} s for the next restart: ${restarting.slice(0, 4).join(', ')}`)
    gate.waiting.set(worktree, restarting)
    holdAtGate(dev)
    writeManifest(dev, manifest)
    return { did, held: [], files, later: [] }
  } else {
    gate.waiting.delete(worktree)
    for (const group of writeOrder(dev, next)) did.push(...writeBatch(dev, worktree, manifest, group.map((rel) => [rel, plan.get(rel)])))
    if (gate.opening) gate.along.push([task(worktree), restarting])
    else passed('live', [task(worktree)], restarting)
    return { did, held: [], files, later: [] }
  }
  const [first, ...later] = writeOrder(dev, next).map((group) => group.map((rel) => [rel, plan.get(rel)]))
  did.push(...writeBatch(dev, worktree, manifest, first))
  return { did, held: [], files, later }
}

function writeBatch(dev, worktree, manifest, writes) {
  const did = []
  const order = goingLast(dev, writes.filter(([, t]) => t === null).map(([rel]) => rel))
  const sorted = [...writes.filter(([, t]) => t !== null), ...order.map((rel) => [rel, null])]
  for (const [rel, text] of sorted) if (text !== null) manifest[rel] = worktree
  writeManifest(dev, manifest)
  for (const [rel, text] of sorted) {
    if (text === null) {
      restore(dev, rel)
      delete manifest[rel]
      did.push(`- ${rel}`)
    } else {
      mkdirSync(dirname(join(dev, rel)), { recursive: true })
      writeFileSync(join(dev, rel), text)
      manifest[rel] = worktree
      did.push(`+ ${rel}`)
    }
  }
  writeManifest(dev, manifest)
  if (did.length) lastWrite.set(worktree, Date.now())
  return did
}

export function writeLater(dev, worktree, later, done, step = STEP_MS) {
  const did = []
  const next = () => {
    const group = later.shift()
    if (!group) return done(did)
    try {
      did.push(...writeBatch(dev, worktree, readManifest(dev), group))
    } catch (e) {
      did.push(`! ${e.message}`)
    }
    setTimeout(next, step)
  }
  setTimeout(next, step)
}

export function syncAll(dev) {
  const manifest = readManifest(dev)
  const live = [...sources(dev), ...remoteSources()]
  const did = []
  for (const from of new Set(Object.values(manifest))) if (from !== MERGED && !live.includes(from) && (!isRemote(from) || heard.has(hostOf(from)))) did.push(...syncGone(dev, from, manifest))
  const again = new Set()
  const one = (worktree) => {
    const r = syncWorktree(dev, worktree, manifest)
    for (const group of r.later) r.did.push(...writeBatch(dev, worktree, manifest, group))
    for (const w of takersOf(worktree, r.did)) if (live.includes(w)) again.add(w)
    return r.did
  }
  for (const worktree of live) did.push(...one(worktree))
  for (const worktree of again) did.push(...one(worktree))
  for (const h of heldBack()) did.push(...[...h.reasons, ...h.clashes].map((r) => `! ${task(h.worktree)}: ${r}`))
  return did
}

export const MERGED = 'origin/dev'

function asOrigin(dev, rel) {
  const origin = tryGit(dev, 'rev-parse', '--verify', '--quiet', 'origin/dev')
  if (!origin) return false
  const want = blob(dev, origin, rel)
  const now = read(join(dev, rel))
  return want === null ? now === null : now !== null && now.equals(want)
}

function asHead(dev, rel) {
  const want = blob(dev, git(dev, 'rev-parse', 'HEAD'), rel)
  const now = read(join(dev, rel))
  return want === null ? now === null : now !== null && now.equals(want)
}

export function sweepMerged(dev, manifest = readManifest(dev)) {
  const done = []
  for (const [rel, from] of Object.entries(manifest)) {
    if (from !== MERGED) continue
    if (asHead(dev, rel)) {
      delete manifest[rel]
      done.push(`~ ${rel}`)
    } else if (!asOrigin(dev, rel)) {
      restore(dev, rel)
      delete manifest[rel]
      done.push(`- ${rel}`)
    }
  }
  if (done.length) writeManifest(dev, manifest)
  return done
}

function syncGone(dev, worktree, manifest, keep = true) {
  found.delete(worktree)
  for (const [rel, ws] of wanted) if (ws.delete(worktree) && !ws.size) wanted.delete(rel)
  const did = []
  const mine = Object.keys(manifest).filter((rel) => manifest[rel] === worktree)
  const shippedBeforeFetch = keep && mine.some((rel) => !asHead(dev, rel) && !asOrigin(dev, rel))
  if (shippedBeforeFetch) tryGit(dev, 'fetch', '--quiet', 'origin', 'dev')
  for (const rel of goingLast(dev, mine)) {
    if (keep && asHead(dev, rel)) {
      delete manifest[rel]
      did.push(`~ ${rel}`)
      continue
    }
    if (keep && asOrigin(dev, rel)) {
      manifest[rel] = MERGED
      continue
    }
    restore(dev, rel)
    delete manifest[rel]
    did.push(`- ${rel}`)
  }
  writeManifest(dev, manifest)
  publish(dev, manifest)
  return did
}

const tripped = new Map()
const lastWrite = new Map()
const BLAME_MS = 60_000
let lastPull = 0
const PULL_QUIET_MS = 8_000

function signature(worktree, rels) {
  const remote = remotes.get(worktree)
  return [...rels]
    .sort()
    .map((rel) => {
      const t = remote ? remote.files.get(rel) : read(join(worktree, rel))
      return `${rel}\0${t ? t.toString('base64') : '-'}`
    })
    .join('\n')
}

function strayCopy(dev, rel) {
  if (!rel.startsWith(`${MIRRORED}/`)) return false
  const ws = [...(existsSync(dev) ? sources(dev) : []), ...remoteSources()]
  const who = ws.find((w) => (remotes.has(w) ? remotes.get(w).files.has(rel) : changed(w)?.files.includes(rel)))
  if (!who) return false
  restore(dev, rel)
  logEvent('live.reclaimed', { task: task(who), file: rel })
  return true
}

export function leftover(dev, rel) {
  const now = read(join(dev, rel))
  if (!now) return false
  const sha = tryGit(dev, 'hash-object', '--', rel)
  if (!sha) return false
  let as = null
  const raw = tryGit(dev, 'log', '-n', '500', '--format=%h', '--raw', '--no-abbrev', '--no-renames', 'origin/dev', 'HEAD', '--', rel) ?? ''
  let commit = ''
  for (const line of raw.split('\n')) {
    if (/^[0-9a-f]{4,}$/.test(line)) commit = line
    else if (line.startsWith(':') && line.split('\t')[0].split(' ').slice(2, 4).includes(sha)) {
      as = `${commit}:${rel}`
      break
    }
  }
  if (!as) {
    const ws = [...(existsSync(dev) ? sources(dev) : []), ...remoteSources()]
    const w = ws.find((w) => {
      const t = remotes.has(w) ? remotes.get(w).files.get(rel) : read(join(w, rel))
      return t && t.equals(now)
    })
    if (w) as = `${task(w)}'s copy`
  }
  if (!as) return false
  restore(dev, rel)
  logEvent('live.leftover', { file: rel, as })
  console.log(`live: ${rel} was a leftover copy (${as}) nobody recorded; put back as dev has it`)
  return true
}

function missingTracked(dev, rel) {
  if (!rel.startsWith(`${MIRRORED}/`) || existsSync(join(dev, rel))) return false
  if (spawnSync('git', ['-C', dev, 'cat-file', '-e', `HEAD:${rel}`]).status !== 0) return false
  const branch = saveHandEdits(dev, [rel])
  restore(dev, rel)
  if (!existsSync(join(dev, rel))) return false
  logEvent('live.leftover', { file: rel, as: 'deleted', saved: branch })
  console.log(`live: ${rel} was missing from the dev checkout though dev has it; put back as dev has it${branch ? ` (the state before is saved as ${branch})` : ''}`)
  return true
}

function saveHandEdits(dev, own) {
  const key = own.map((rel) => `${rel}\0${tryGit(dev, 'hash-object', '--', rel) ?? '-'}`).join('\n')
  const file = join(gitDir(dev), 'neurath-hand-edits.json')
  let last = { key: '', branch: '' }
  try {
    last = JSON.parse(readFileSync(file, 'utf8'))
  } catch {}
  if (key === last.key && tryGit(dev, 'rev-parse', '--verify', '--quiet', `refs/neurath/${last.branch}`)) return last.branch
  const sha = tryGit(dev, 'stash', 'create')
  if (!sha) return null
  const branch = `saved/dev-checkout-${new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')}`
  if (tryGit(dev, 'update-ref', `refs/neurath/${branch}`, sha) === null) return null
  writeFileSync(file, JSON.stringify({ key, branch }) + '\n')
  logEvent('live.hand-edit-saved', { branch })
  return branch
}

const inStack = (dev, rel, stack) => {
  const r = rel.startsWith('src/renderer/') ? rel.slice('src/renderer'.length) : null
  return (r !== null && stack.includes(r)) || stack.includes(join(dev, rel))
}

export function renderError(dev, { message = '', stack = '', componentStack = '' } = {}, now = Date.now()) {
  if (now - lastPull < PULL_QUIET_MS) return []
  const manifest = readManifest(dev)
  const owners = new Set()
  const named = (text) => {
    for (const [rel, from] of Object.entries(manifest)) if (from !== MERGED && inStack(dev, rel, text)) owners.add(from)
  }
  named(stack)
  if (!owners.size) named(componentStack.trim().split('\n').slice(0, 2).join('\n'))
  if (!owners.size) {
    const mirrored = new Set(Object.values(manifest))
    const recent = [...lastWrite].filter(([w]) => mirrored.has(w)).sort((a, b) => b[1] - a[1])[0]
    if (recent && now - recent[1] < BLAME_MS) owners.add(recent[0])
  }
  const did = []
  const short = String(message).split('\n')[0].slice(0, 200)
  for (const worktree of owners) {
    const remote = remotes.get(worktree)
    const rels = remote ? [...remote.files.keys()] : (existsSync(worktree) && changed(worktree)?.files) || []
    const reason = `your last batch threw in the window (${short}), so it is off; it shows again when you save one of its files`
    tripped.set(worktree, { reason, sig: signature(worktree, rels) })
    logEvent('live.threw', { task: task(worktree), error: short })
    did.push(`! ${task(worktree)}: threw in the window: ${short}`, ...syncGone(dev, worktree, manifest, false))
    found.set(worktree, { batch: [reason], files: [] })
  }
  if (owners.size) {
    lastPull = now
    publish(dev, manifest)
  }
  return did
}

export const takersOf = (worktree, did) => [...new Set(did.filter((d) => d.startsWith('- ') || d.startsWith('~ ')).flatMap((d) => othersWanting(d.slice(2), worktree)))]

export function clearAll(dev) {
  const manifest = readManifest(dev)
  return [...new Set(Object.values(manifest))].flatMap((from) => syncGone(dev, from, manifest, false))
}

export function fetchDev(dev, timeout = 30000) {
  return new Promise((done) =>
    execFile('git', ['-C', dev, 'fetch', '--quiet', 'origin', 'dev'], { timeout, killSignal: 'SIGKILL', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (e) => done(!e))
  )
}

function dependenciesChanged(dev) {
  const lock = (ref) => {
    const l = JSON.parse(git(dev, 'show', `${ref}:package-lock.json`))
    delete l.version
    if (l.packages?.['']) delete l.packages[''].version
    return JSON.stringify(l)
  }
  return lock('HEAD') !== lock('origin/dev')
}

let depsChild = { key: '', pid: 0 }
let serving = null
export const servingDeps = (key, restart) => {
  serving = key && restart ? { key, restart } : null
}
function depsWait(dev) {
  const modules = join(dev, 'node_modules')
  const own = existsSync(modules) && !lstatSync(modules).isSymbolicLink()
  const d = depsAt(dev, 'origin/dev')
  if (d.ready && own) {
    try {
      const r = swapModules(dev, join(d.dir, 'node_modules'))
      logEvent('window.deps-adopted', { key: d.key, movedTo: r.movedTo })
      console.log(`live: dev's own node_modules moved to ${r.movedTo}; it now links the shared install ${d.key}`)
    } catch (e) {
      return `paused: dependencies changed, and ${modules} is a folder of its own that could not be swapped for the shared install (${e.message}); run \`npm run deps -- --replace\` in the dev checkout`
    }
  }
  if (d.ready) return null
  const spawned = depsChild.key === d.key && depsChild.pid > 0 && pidAlive(depsChild.pid)
  if (d.installing || spawned) return `waiting: installing origin/dev's dependencies (${d.key}) into the shared store; see ${d.log}`
  if (d.failed) return `paused: installing origin/dev's dependencies (${d.key}) failed; see ${d.log}, then delete ${d.failed} to retry`
  depsChild = { key: d.key, pid: installAtInBackground(dev, 'origin/dev') ?? 0 }
  logEvent('window.deps-install', { key: d.key })
  return `waiting: installing origin/dev's dependencies (${d.key}) into the shared store; see ${d.log}`
}
const pidAlive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}
function relinkDeps(dev) {
  const want = depsAt(dev, 'HEAD')
  if (!want.ready || linkedKey(dev) === want.key) return
  const r = linkDeps(dev)
  logEvent('window.deps-linked', { key: want.key, linked: r.linked })
  console.log(r.linked ? `live: node_modules now links the shared install ${want.key}` : `live: node_modules not relinked: ${r.reason}`)
}

export function followDev(dev, { fetch = true } = {}) {
  if (git(dev, 'rev-parse', '--abbrev-ref', 'HEAD') !== 'dev') return 'not on dev'
  const manifest = readManifest(dev)
  const dirty = git(dev, 'diff', '--name-only', 'HEAD', '--').split('\n').filter(Boolean)
  const own = dirty.filter((f) => !manifest[f] && !strayCopy(dev, f) && !leftover(dev, f) && !missingTracked(dev, f))
  if (own.length) {
    const branch = saveHandEdits(dev, own)
    return `paused: ${own.join(', ')} ${own.length > 1 ? 'are' : 'is'} changed in the dev checkout itself${branch ? ` (saved as ${branch})` : ''}`
  }
  if (fetch) tryGit(dev, 'fetch', '--quiet', 'origin', 'dev')
  if (Number(git(dev, 'rev-list', '--count', 'origin/dev..HEAD')) > 0) return 'paused: dev has commits origin/dev lacks'
  const incoming = git(dev, 'diff', '--name-only', '--no-renames', 'HEAD', 'origin/dev').split('\n').filter(Boolean)
  if (!incoming.length) {
    if (sweepMerged(dev, manifest).length) syncAll(dev)
    return 'up to date'
  }
  if (incoming.includes('package-lock.json') && dependenciesChanged(dev)) {
    const waiting = depsWait(dev)
    if (waiting) return waiting
    const key = depsAt(dev, 'origin/dev').key
    if (serving && serving.key !== key) {
      const why = serving.restart(key)
      logEvent('window.deps-restart', { from: serving.key, to: key, why })
      return `waiting: the window's dev server runs on dependencies ${serving.key}; it restarts onto origin/dev's ${key} before the merge reaches the window${why ? ` (${why})` : ''}`
    }
  }
  const head = git(dev, 'rev-parse', 'HEAD')
  const origin = git(dev, 'rev-parse', 'origin/dev')
  const rewritten = incoming.filter((rel) => !asOrigin(dev, rel))
  const restarting = restartFiles(dev, rewritten)
  if (!restarting.length || gate.opening) {
    const r = fastForward(dev, manifest, incoming, head, origin)
    noteFollow(dev, head, origin, { ...(restarting.length ? { restartedAt: Date.now() } : { mode: 'all-now', waitedOn: 'nothing' }), updatedAt: Date.now() })
    return r
  }
  if (gate.follow?.sha !== origin) {
    const subjects = tryGit(dev, 'log', '--format=%s', `${head}..${origin}`)?.split('\n').filter(Boolean).slice(0, 10) ?? []
    const adds = mergeAddsMethods(dev, head, origin)
    notePending('merge', origin)
    const plan = planMerge({
      incoming,
      restarting,
      adds,
      open: gateOpen(dev),
      textAt: (rel) => blob(dev, origin, rel)?.toString('utf8') ?? null,
      headAt: (rel) => blob(dev, head, rel)?.toString('utf8') ?? null,
      exists: (rel) => spawnSync('git', ['-C', dev, 'cat-file', '-e', `${origin}:${rel}`]).status === 0,
      blocked: (rel) => !!manifest[rel] && manifest[rel] !== MERGED
    })
    if (plan.deliver.length) {
      for (const rel of plan.deliver) {
        putAs(dev, origin, rel)
        manifest[rel] = MERGED
      }
      writeManifest(dev, manifest)
      gate.log(`live: merge ${origin.slice(0, 7)}: ${plan.deliver.length} window file(s) shown now; the backend restart waits ${gateIn(dev)} s for the gate`)
    }
    noteFollow(dev, head, origin, { mode: plan.mode, waitedOn: plan.wait.join('; ') || 'nothing', ...(plan.deliver.length ? { windowAt: Date.now(), delivered: plan.deliver.length } : {}) })
    if (adds.length) gate.log(`live: merge ${origin.slice(0, 7)} adds backend methods (${adds.slice(0, 4).join(', ')}), which only a restart brings: restarting the backend now, not after the gap`)
    if (adds.length) deployAwayAt(dev, origin)
    else if (!gateOpen(dev)) gate.log(`live: merge ${origin.slice(0, 7)}'s backend change waits ${gateIn(dev)} s for the next restart: ${restarting.slice(0, 4).join(', ')}`)
    gate.follow = { sha: origin, subjects, files: restarting, since: gate.follow?.since ?? Date.now(), adds: adds.length > 0 || !!gate.follow?.adds }
  }
  const state = releaseGate(dev)
  if (state) return state
  if (!gate.follow) return 'up to date'
  const n = gate.follow.subjects.length
  return `waiting: ${n > 1 ? `${n} merges` : 'a merge'} up to ${origin.slice(0, 7)} ${n > 1 ? 'change' : 'changes'} the backend and ${n > 1 ? 'wait' : 'waits'} ${gateIn(dev)} s for the next backend restart (${BATCH_RULE(dev)})`
}

export const followNowFile = () => join(homedir(), '.neurath', 'follow-now')
export function handoffFor(dev) {
  let text = ''
  try {
    text = readFileSync(followNowFile(), 'utf8')
  } catch {}
  const h = parseHandoff(text, Date.now())
  if (!h) return null
  const on = (ref) => spawnSync('git', ['-C', dev, 'merge-base', '--is-ancestor', h.sha, ref], { stdio: 'ignore', env: cleanGitEnv() }).status === 0
  return on('origin/dev') && !on('HEAD') ? h : null
}
function handOffFirst(dev) {
  try {
    if (!parseHandoff(readFileSync(followNowFile(), 'utf8'), Date.now())) return
    tryGit(dev, 'fetch', '--quiet', 'origin', 'dev')
    if (!handoffFor(dev)) return
    const state = followDev(dev, { fetch: false })
    logEvent('window.handoff', { state })
  } catch (e) {
    logEvent('window.handoff', { error: e.message })
  }
}

const followFile = () => join(homedir(), '.neurath', 'dev-follow.json')
function noteFollow(dev, head, origin, fields) {
  try {
    let doc = { merges: [] }
    try {
      doc = JSON.parse(readFileSync(followFile(), 'utf8'))
    } catch {}
    const merges = Array.isArray(doc.merges) ? doc.merges : []
    let e = merges.find((m) => m.sha === origin)
    if (!e) {
      const committedAt = Number(tryGit(dev, 'log', '-1', '--format=%ct', origin)) * 1000 || null
      const subjects = tryGit(dev, 'log', '--format=%s', `${head}..${origin}`)?.split('\n').filter(Boolean).slice(0, 10) ?? []
      e = { sha: origin, subjects, committedAt, seenAt: Date.now() }
      merges.push(e)
    }
    Object.assign(e, fields)
    if (fields.updatedAt && !e.windowAt) e.windowAt = fields.updatedAt
    if (e.committedAt && e.windowAt) e.mergeToWindowMs = e.windowAt - e.committedAt
    writeFileSync(followFile(), JSON.stringify({ merges: merges.slice(-100) }, null, 2) + '\n')
  } catch {}
}

export const methodNames = (source) => [...String(source ?? '').matchAll(/^\s*'([\w.]+)'\s*:/gm)].map((m) => m[1])

export function addedMethods(before, after) {
  if (!before.length) return []
  const had = new Set(before)
  return after.filter((m) => !had.has(m))
}

const awayHost = () => {
  try {
    return JSON.parse(readFileSync(join(homedir(), '.neurath', 'away.json'), 'utf8')).host || null
  } catch {
    return null
  }
}

let awayDeploying = null
function deployAwayAt(dev, sha) {
  const host = process.platform === 'darwin' ? awayHost() : null
  if (!host || awayDeploying === sha) return
  awayDeploying = sha
  const started = Date.now()
  const tick = setInterval(() => {
    if (awayDeploying !== sha) return clearInterval(tick)
    if (tryGit(dev, 'rev-parse', 'HEAD') !== sha && Date.now() - started < 15 * 60_000) return
    clearInterval(tick)
    const child = spawn(process.execPath, [join(dev, 'scripts', 'away.mjs'), 'deploy', host, '--from', dev], { cwd: dev, stdio: 'ignore', detached: true })
    child.on('exit', (code) => logEvent('away.follow-deploy', { sha, host, code }))
    child.unref()
  }, 5_000)
  tick.unref?.()
}

const mergeAddsMethods = (dev, head, origin) => addedMethods(methodNames(tryGit(dev, 'show', `${head}:src/shared/backend.ts`)), methodNames(tryGit(dev, 'show', `${origin}:src/shared/backend.ts`)))

function fastForward(dev, manifest, incoming, head, origin) {
  const kept = new Set(Object.keys(manifest).filter((rel) => asOrigin(dev, rel)))
  const touched = new Set(incoming.filter((rel) => manifest[rel] && manifest[rel] !== MERGED && !kept.has(rel)).map((rel) => manifest[rel]))
  const modes = new Map(
    git(dev, 'ls-tree', '-r', origin, '--', MIRRORED)
      .split('\n')
      .filter(Boolean)
      .map((l) => [l.slice(l.indexOf('\t') + 1), l.split(' ')[0]])
  )
  const inPlace = incoming.filter((rel) => rel.startsWith(`${MIRRORED}/`) && !kept.has(rel) && (!modes.has(rel) || modes.get(rel) === '100644' || existsSync(join(dev, rel))))
  for (const rel of inPlace) putAs(dev, origin, rel)
  const staged = [...new Set([...kept, ...inPlace])].filter((rel) => existsSync(join(dev, rel)) || blob(dev, head, rel) !== null)
  for (let i = 0; i < staged.length; i += 200) git(dev, 'add', '-A', '--', ...staged.slice(i, i + 200))
  try {
    git(dev, 'merge', '--quiet', '--ff-only', 'origin/dev')
  } catch (e) {
    const now = tryGit(dev, 'rev-parse', 'HEAD')
    if (now === origin) {
      logEvent('live.merge-error', { error: String(e?.message ?? e).slice(0, 300), moved: true })
    } else {
      for (let i = 0; i < staged.length; i += 200) tryGit(dev, 'reset', '--quiet', '--', ...staged.slice(i, i + 200))
      for (const rel of inPlace) if (!manifest[rel]) putAs(dev, now ?? head, rel)
      logEvent('live.merge-error', { error: String(e?.message ?? e).slice(0, 300), moved: false })
      syncAll(dev)
      throw e
    }
  }
  try {
    relinkDeps(dev)
  } catch (e) {
    logEvent('window.deps-link-error', { error: String(e?.message ?? e).slice(0, 300) })
  }
  const after = readManifest(dev)
  for (const rel of kept) if (after[rel] === MERGED) delete after[rel]
  writeManifest(dev, after)
  sweepMerged(dev, after)
  syncAll(dev)
  const now = readManifest(dev)
  let dropped = false
  for (const w of touched) {
    if (!found.get(w)?.batch.length) continue
    for (const rel of goingLast(dev, Object.keys(now).filter((rel) => now[rel] === w))) {
      restore(dev, rel)
      delete now[rel]
      dropped = true
    }
  }
  if (dropped) writeManifest(dev, now)
  return `updated to ${git(dev, 'rev-parse', '--short', 'HEAD')}`
}

const QUIET_MS = 150
const BACKEND_QUIET_MS = Number(process.env.HARNESS_LIVE_BACKEND_QUIET_MS ?? 10_000)
export const backendFile = (rel) => /^(src\/)?(backend|shared)\//.test(String(rel).split('\\').join('/'))
const STEP_MS = 120
const FEED_RETRY_CAP_MS = 8000

const LIVE_GAP_MS = Number(process.env.HARNESS_LIVE_BACKEND_GAP_MS ?? 600_000)
const BATCH_QUIET_MS = Number(process.env.HARNESS_LIVE_BATCH_QUIET_MS ?? 60_000)
const BATCH_MAX_WAIT_MS = Number(process.env.HARNESS_LIVE_BATCH_MAX_WAIT_MS ?? 300_000)
const BATCH_RULE = (dev) =>
  `mirrored saves and merges that change the backend go in together, ${Math.round(BATCH_QUIET_MS / 1000)} s after the last of them (at most ${Math.round(BATCH_MAX_WAIT_MS / 1000)} s after the first), and at most once every ${Math.round(backendGapMs(dev) / 1000)} s`
const GAP_WITHOUT_HANDOVER_MS = Math.max(LIVE_GAP_MS, 240_000)
let handoverChecked = { at: 0, dev: '', gap: GAP_WITHOUT_HANDOVER_MS }
function backendGapMs(dev) {
  if (process.env.HARNESS_LIVE_BACKEND_GAP_MS) return LIVE_GAP_MS
  if (handoverChecked.dev === dev && Date.now() - handoverChecked.at < 60_000) return handoverChecked.gap
  let gap = GAP_WITHOUT_HANDOVER_MS
  try {
    const app = dirname(realpathSync(git(dev, 'rev-parse', '--path-format=absolute', '--git-common-dir')))
    if (readFileSync(join(app, 'src', 'main', 'backend.ts'), 'utf8').includes('private async handover(')) gap = LIVE_GAP_MS
  } catch {}
  handoverChecked = { at: Date.now(), dev, gap }
  return gap
}
const HANDOFF_WAIT_MS = 60_000

function hotModules(dev) {
  try {
    return new Set(readdirSync(join(dev, 'out', 'backend-dev', 'hot')).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3)))
  } catch {
    return new Set()
  }
}

export function restartFiles(dev, rels) {
  const hot = hotModules(dev)
  return rels.filter((rel) => backendFile(rel) && !(/^src\/backend\/[^/]+\.ts$/.test(rel) && hot.has(basename(rel, '.ts'))))
}

export function handoff(agentDir = process.env.HARNESS_AGENT_DIR || join(homedir(), '.neurath', 'agent'), now = Date.now()) {
  try {
    const f = process.env.HARNESS_EVENTS_FILE || join(homedir(), '.neurath', 'events.jsonl')
    const size = statSync(f).size
    const fd = openSync(f, 'r')
    const buf = Buffer.alloc(Math.min(size, 32 * 1024))
    readSync(fd, buf, 0, buf.length, size - buf.length)
    closeSync(fd)
    for (const l of buf.toString('utf8').split('\n').reverse()) {
      if (!l.includes('"runner.start"')) continue
      const e = JSON.parse(l)
      if (now - e.ts < 10_000) return `chat ${String(e.chat).slice(0, 8)}'s runner started ${Math.round((now - e.ts) / 1000)} s ago`
      break
    }
  } catch {}
  try {
    for (const name of readdirSync(join(agentDir, 'queue'))) {
      if (!name.endsWith('.json')) continue
      let chat = ''
      try {
        chat = JSON.parse(readFileSync(join(agentDir, 'queue', name), 'utf8')).sessionId ?? ''
      } catch {
        continue
      }
      if (!/^[\w-]+$/.test(chat)) continue
      let pid = 0
      try {
        pid = Number(readFileSync(join(agentDir, 'lanes', chat, 'runner.pid'), 'utf8'))
      } catch {}
      let alive = false
      try {
        alive = pid > 0 && process.kill(pid, 0)
      } catch {}
      if (!alive) return `a message for chat ${chat.slice(0, 8)} waits for its next runner`
    }
  } catch {}
  return null
}

const gate = {
  at: 0,
  opening: false,
  forced: 0,
  timer: null,
  due: 0,
  told: '',
  waiting: new Map(),
  follow: null,
  along: [],
  first: 0,
  last: 0,
  pending: new Map(),
  onWrote: null,
  log: console.log
}

function notePending(source, signature) {
  if (gate.pending.get(source) === signature) return
  gate.pending.set(source, signature)
  const now = Date.now()
  gate.first ||= now
  gate.last = now
}

function clearPending() {
  gate.first = 0
  gate.last = 0
  gate.pending.clear()
}

const dueAt = (dev) =>
  restartDue({ restartedAt: lastBackendChange(dev), first: gate.first, last: gate.last, gapMs: backendGapMs(dev), quietMs: BATCH_QUIET_MS, maxWaitMs: BATCH_MAX_WAIT_MS })

function lastBackendChange(dev) {
  let built = 0
  try {
    built = statSync(join(dev, 'out', 'backend-dev', 'index.js')).mtimeMs
  } catch {}
  return Math.max(gate.at, built)
}

const gateOpen = (dev) => gate.opening || Date.now() - gate.forced < 60_000 || Date.now() >= dueAt(dev)

export const gateState = (dev) => ({
  merges: gate.follow?.subjects.length ?? 0,
  backend: gate.waiting.size + (gate.follow?.files.length ? 1 : 0) > 0,
  tasks: [...gate.waiting.keys()].map(task),
  at: gate.waiting.size || gate.follow ? new Date(dueAt(dev)).toISOString() : null,
  forced: Date.now() - gate.forced < 60_000,
  busy: gate.told || null
})

export function restartNow(dev) {
  gate.forced = Date.now()
  if (!gate.waiting.size && !gate.follow) return null
  logEvent('backend.restart-now', { merges: gate.follow?.subjects.length ?? 0, tasks: [...gate.waiting.keys()].map(task) })
  return releaseGate(dev)
}

const gateIn = (dev) => Math.max(0, Math.ceil((dueAt(dev) - Date.now()) / 1000))

function passed(cause, tasks, files, extra = {}) {
  if (gate.first) extra = { pendingMs: Date.now() - gate.first, ...extra }
  clearPending()
  gate.at = Date.now()
  logEvent('backend.restart', { cause, tasks, files: files.slice(0, 20), ...extra })
  gate.log(`live: backend restarts for ${tasks.join(', ')} (${cause}): ${files.slice(0, 6).join(', ')}${files.length > 6 ? ` and ${files.length - 6} more` : ''}`)
}

function holdAtGate(dev) {
  saveGate(dev)
  if (gate.timer) return
  gate.timer = setTimeout(() => releaseGate(dev), gateIn(dev) * 1000)
  gate.timer.unref?.()
}

function releaseGate(dev) {
  clearTimeout(gate.timer)
  gate.timer = null
  if (!gate.waiting.size && !gate.follow) return null
  if (!gateOpen(dev) && !gate.follow?.adds) return holdAtGate(dev), null
  if (!gate.due) gate.due = Date.now()
  const busy = Date.now() - gate.due < HANDOFF_WAIT_MS ? handoff() : null
  if (busy) {
    if (gate.told !== busy) gate.log(`live: backend restart waits: ${busy}`)
    gate.told = busy
    gate.timer = setTimeout(() => releaseGate(dev), 5000)
    gate.timer.unref?.()
    saveGate(dev)
    return null
  }
  const waited = Date.now() - gate.due
  gate.forced = 0
  const pendingMs = gate.first ? Date.now() - gate.first : 0
  clearPending()
  const waiting = [...gate.waiting]
  const follow = gate.follow
  gate.waiting.clear()
  gate.follow = null
  gate.due = 0
  gate.told = ''
  gate.opening = true
  const files = new Set()
  const tasks = []
  let state = null
  try {
    if (follow) {
      const from = tryGit(dev, 'rev-parse', 'HEAD')
      try {
        state = followDev(dev, { fetch: false })
        gate.log(`Dev: ${state}`)
        if (state.startsWith('updated')) {
          const to = tryGit(dev, 'rev-parse', 'HEAD')
          const subjects = (from && to && tryGit(dev, 'log', '--format=%s', `${from}..${to}`)?.split('\n').filter(Boolean).slice(0, 10)) || follow.subjects
          tasks.push(...subjects.map((s) => `merge "${s}"`))
          for (const f of follow.files) files.add(f)
        }
      } catch (e) {
        state = `paused: fast-forward failed: ${e.message}`
        gate.log(`live: held fast-forward failed: ${e.message}`)
      }
    }
    for (const [worktree] of waiting) {
      try {
        const manifest = readManifest(dev)
        const r = syncWorktree(dev, worktree, manifest)
        for (const group of r.later) r.did.push(...writeBatch(dev, worktree, manifest, group))
        gate.onWrote?.(worktree, r.did)
      } catch (e) {
        gate.log(`live: ${worktree}: ${e.message}`)
      }
    }
  } finally {
    gate.opening = false
    saveGate(dev)
  }
  const along = gate.along.splice(0)
  for (const [t, fs] of along) {
    if (!tasks.includes(t)) tasks.push(t)
    for (const f of fs) files.add(f)
  }
  const merged = follow && tasks.some((t) => t.startsWith('merge '))
  if (files.size) passed(merged ? (along.length || waiting.length ? 'merge+live' : 'merge') : 'live', tasks, [...files], { waitedMs: waited, pendingMs, ...(merged ? { mergeWaitMs: Date.now() - follow.since } : {}) })
  return state
}

const gateFile = () => join(homedir(), '.neurath', 'backend-gate.json')
function saveGate(dev) {
  try {
    if (!gate.waiting.size && !gate.follow) return rmSync(gateFile(), { force: true })
    const at = new Date(dueAt(dev)).toISOString()
    writeFileSync(gateFile(), JSON.stringify({ at, gapMs: backendGapMs(dev), rule: BATCH_RULE(dev), waiting: [...gate.waiting].map(([worktree, files]) => ({ worktree, files })), follow: gate.follow }, null, 2) + '\n')
  } catch {}
}

export function startLive(dev, log = console.log) {
  const watchers = new Map()
  const heads = new Map()
  const pending = new Map()
  const say = (worktree, did) => {
    if (did.length) {
      log(`live: ${task(worktree)} ${did.join(' ')}`)
      const files = did.filter((d) => /^[+-] /.test(d)).map((d) => d.slice(2))
      logEvent('live.batch', { task: task(worktree), host: isRemote(worktree) ? hostOf(worktree) : null, files, backend: files.filter(backendFile) })
    }
    for (const w of takersOf(worktree, did)) if (watchers.has(w) || remotes.has(w)) sync(w)
  }
  gate.onWrote = say
  gate.log = log
  const told = new Map()
  const writing = new Map()
  const slow = new Set()
  const sync = (worktree, backend = false) => {
    clearTimeout(pending.get(worktree))
    if (backend) slow.add(worktree)
    pending.set(
      worktree,
      setTimeout(() => {
        slow.delete(worktree)
        if (writing.has(worktree)) return writing.set(worktree, true)
        try {
          const { did, later } = syncWorktree(dev, worktree)
          if (later.length) {
            writing.set(worktree, false)
            writeLater(dev, worktree, later, (rest) => {
              say(worktree, [...did, ...rest])
              const again = writing.get(worktree)
              writing.delete(worktree)
              if (again) sync(worktree)
            })
          } else say(worktree, did)
          const why = (heldBack().find((h) => h.worktree === worktree)?.reasons ?? []).join('; ')
          if (why && told.get(worktree) !== why) log(`live: ${task(worktree)} held back: ${why}`)
          told.set(worktree, why)
        } catch (e) {
          log(`live: ${worktree}: ${e.message}`)
          logEvent('live.error', { task: task(worktree), error: e.message })
        }
      }, slow.has(worktree) ? (backendGapMs(dev) ? BACKEND_QUIET_MS : QUIET_MS) : isRemote(worktree) ? 0 : QUIET_MS)
    )
  }
  const scan = () => {
    try {
      const live = sources(dev)
      for (const [worktree, w] of watchers) {
        if (live.includes(worktree)) continue
        w.close()
        watchers.delete(worktree)
        heads.delete(worktree)
        handOffFirst(dev)
        say(worktree, syncGone(dev, worktree, readManifest(dev)))
      }
      for (const worktree of live) {
        if (!watchers.has(worktree) && existsSync(join(worktree, MIRRORED))) {
          const w = watch(join(worktree, MIRRORED), { recursive: true }, (_e, name) => sync(worktree, !!name && backendFile(`${MIRRORED}/${name}`)))
          w.on('error', () => {})
          watchers.set(worktree, w)
        }
        const head = tryGit(worktree, 'rev-parse', 'HEAD')
        if (heads.get(worktree) !== head) sync(worktree)
        heads.set(worktree, head)
      }
    } catch (e) {
      log(`live: ${e.message}`)
    }
  }
  scan()
  const timer = setInterval(scan, 3000)
  timer.unref()
  const retry = setInterval(() => {
    if (guardHeld.size) for (const w of [...guardHeld]) if ((watchers.has(w) || remotes.has(w)) && windowGuard(['src/renderer'], 'held saves', w) === null) sync(w)
  }, 10_000)
  retry.unref()
  const feeds = startRemoteFeeds({ sync, gone: (key) => (handOffFirst(dev), say(key, syncGone(dev, key, readManifest(dev)))), log })
  return () => {
    clearInterval(timer)
    clearInterval(retry)
    for (const w of watchers.values()) w.close()
    feeds()
  }
}

const REMOTE_BRIDGE_PORT = 47331
const readJsonFile = (f) => {
  try {
    return JSON.parse(readFileSync(f, 'utf8'))
  } catch {
    return null
  }
}

export function startRemoteFeeds({ sync, gone, log = console.log }) {
  const hosts = Object.entries(readJsonFile(process.env.HARNESS_HOSTS_FILE || join(homedir(), '.neurath', 'hosts.json')) ?? {}).filter(([h, s]) => /^[A-Za-z0-9][\w.-]*$/.test(h) && typeof s?.neurath === 'string' && s.neurath.startsWith('/'))
  const stops = hosts.map(([host, s]) => feed(host, s.neurath, { sync, gone, log }))
  return () => stops.forEach((f) => f())
}

function feed(host, remoteDev, { sync, gone, log }) {
  let child = null
  let stopped = false
  let wait = 2000
  let bridgeMoved = false
  let known = new Set()
  const start = () => {
    if (stopped) return
    const bridge = readJsonFile(process.env.HARNESS_BRIDGE_FILE || join(homedir(), '.neurath', 'bridge.json'))
    const forwards = bridge?.port ? ['-R', `127.0.0.1:${REMOTE_BRIDGE_PORT}:127.0.0.1:${bridge.port}`] : []
    const cmd = `cd '${remoteDev.replace(/'/g, `'\\''`)}' && exec node scripts/live-remote.mjs --watch`
    const began = Date.now()
    child = spawn('ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', '-o', 'ControlMaster=no', '-o', 'ControlPath=none', '-o', `ExitOnForwardFailure=${forwards.length ? 'yes' : 'no'}`, ...forwards, host, cmd], { stdio: ['pipe', 'pipe', 'pipe'] })
    child.stdin.on('error', () => {})
    if (bridge?.token) child.stdin.write(JSON.stringify({ type: 'bridge', port: REMOTE_BRIDGE_PORT, token: bridge.token }) + '\n')
    tellHeld()
    let buf = ''
    child.stdout.on('data', (d) => {
      buf += d
      let nl
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl)
        buf = buf.slice(nl + 1)
        let msg
        try {
          msg = JSON.parse(line)
        } catch {
          continue
        }
        try {
          if (msg.type === 'follow') {
            writeFileSync(followNowFile(), typeof msg.handoff === 'string' ? msg.handoff : '')
            continue
          }
          const keys = remoteReport(host, msg)
          if (msg.type === 'worktrees') {
            const now = new Set(keys)
            for (const k of known) if (!now.has(k)) gone(k)
            known = now
          } else {
            const backend = msg.type === 'snap' && (msg.files ?? []).some((f) => (f.gone || f.data !== undefined) && backendFile(f.rel))
            for (const k of keys) sync(k, backend)
          }
        } catch (e) {
          log(`live: ${host}: ${e.message}`)
        }
      }
    })
    let err = ''
    child.stderr.on('data', (d) => (err = (err + d).slice(-2000)))
    child.on('exit', (code) => {
      child = null
      if (stopped) return
      wait = Date.now() - began > 60_000 || bridgeMoved ? 2000 : Math.min(wait * 2, FEED_RETRY_CAP_MS)
      bridgeMoved = false
      log(`live: ${host} feed ended (${code}${err.trim() ? `: ${err.trim().split('\n').pop()}` : ''}); again in ${wait / 1000}s`)
      err = ''
      setTimeout(start, wait).unref()
    })
  }
  const tellHeld = () => {
    const held = heldBack()
      .filter((h) => h.worktree.startsWith(`${host}:`))
      .map((h) => ({ ...h, worktree: h.worktree.slice(host.length + 1) }))
    child?.stdin.write(JSON.stringify({ type: 'held', held }) + '\n')
  }
  const unheld = onHeldBack(tellHeld)
  start()
  const bridgePath = process.env.HARNESS_BRIDGE_FILE || join(homedir(), '.neurath', 'bridge.json')
  const bridgeKey = () => {
    const b = readJsonFile(bridgePath)
    return b?.port ? `${b.port}:${b.token}` : null
  }
  let lastBridge = bridgeKey()
  const onBridge = () => {
    const key = bridgeKey()
    if (!key || key === lastBridge) return
    lastBridge = key
    log(`live: ${host}: the backend's bridge changed; reconnecting so its forward follows`)
    bridgeMoved = true
    child?.kill()
  }
  watchFile(bridgePath, { interval: 2000 }, onBridge)
  return () => {
    stopped = true
    unwatchFile(bridgePath, onBridge)
    unheld()
    child?.kill()
  }
}

function remoteStatus(worktree) {
  let alive = false
  try {
    process.kill(JSON.parse(readFileSync(join(homedir(), '.neurath', 'mac-bridge.json'), 'utf8')).pid, 0)
    alive = true
  } catch {}
  if (!alive) return ['The Mac isn’t connected (no live mirror feed runs here), so saves don’t reach the window until it is.']
  let held = []
  try {
    held = JSON.parse(readFileSync(join(homedir(), '.neurath', 'live-held.json'), 'utf8')).held ?? []
  } catch {}
  const here = realpathSync(worktree)
  const s = held.find((h) => h.worktree === worktree || h.worktree === here)
  const shows = 'Every save shows in the window (mirrored to the Mac over ssh).'
  if (!s) return [shows]
  return [
    ...(s.waits ?? []).map((w) => `Waiting: ${w}`),
    ...(s.reasons?.length ? [`Held back since ${s.since} (the window shows dev’s or another task’s text for these):`, ...s.reasons.map((r) => `  ${r}`)] : s.waits?.length ? [] : [shows]),
    ...(s.clashes?.length ? ['Shown, but another task changes it too:', ...s.clashes.map((r) => `  ${r}`)] : [])
  ]
}

export function liveStatus(worktree) {
  if (!existsSync(join(gitDir(worktree), MARKER))) return ['This worktree isn’t mirrored: only worktrees made by `npm run task` show in the window.']
  if (existsSync(join(homedir(), '.neurath', 'mac-bridge.json'))) return remoteStatus(worktree)
  if (!existsSync(join(homedir(), '.neurath', 'preview.json'))) return ['No dev preview is running, so nothing is mirrored (see docs/task-flow.md step 2).']
  let s = null
  try {
    s = JSON.parse(readFileSync(join(gitDir(worktree), STATUS), 'utf8'))
  } catch {}
  let g = null
  try {
    g = JSON.parse(readFileSync(join(homedir(), '.neurath', 'backend-gate.json'), 'utf8'))
  } catch {}
  const mine = g?.waiting?.find((w) => w.worktree === worktree)
  const gap = g?.gapMs ? `${Math.round(g.gapMs / 1000)} s` : 'gap'
  const inS = g ? Math.max(0, Math.round((Date.parse(g.at) - Date.now()) / 1000)) : 0
  const waits = mine ? [`Waiting for the next backend restart, at ${g.at} (in ${inS} s; ${g.rule ?? `mirrored saves and merges restart the backend at most once every ${gap}, together`}): ${mine.files.join(', ')} and the rest of this batch`] : []
  if (!s) return waits.length ? waits : ['Every save shows in the window.']
  return [
    ...waits,
    ...(s.reasons.length ? [`Held back since ${s.since} (the window shows dev’s or another task’s text for these):`, ...s.reasons.map((r) => `  ${r}`)] : waits.length ? [] : ['Every save shows in the window.']),
    ...(s.clashes.length ? ['Shown, but another task changes it too:', ...s.clashes.map((r) => `  ${r}`)] : [])
  ]
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, dev] = process.argv.slice(2)
  if (mode === 'status') {
    console.log(liveStatus(dev ?? process.cwd()).join('\n'))
    process.exit(0)
  }
  if (!dev || !['--once', '--follow', '--off'].includes(mode)) {
    console.error('usage: node scripts/live.mjs --once | --follow | --off <dev checkout>\n       npm run live -- status   (in a task worktree: which saves the window isn’t showing, and why)')
    process.exit(1)
  }
  if (mode === '--follow') console.log(followDev(dev))
  else console.log((mode === '--once' ? syncAll(dev) : clearAll(dev)).join('\n') || 'nothing to change')
}
