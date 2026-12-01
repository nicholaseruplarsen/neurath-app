#!/usr/bin/env node
const USAGE = `Worktree hygiene for every repo on this machine: one folder per repo (~/worktrees/<repo>/<name>),
removal when a task ends, and a nightly sweep.

  worktrees new <name> [--repo <dir>] [--base <ref>] [--branch <b>]   make ~/worktrees/<repo>/<name>, owned by this session
  worktrees own <path> [--owner <id>]                                  record which chat owns an existing worktree
  worktrees release (--owner <id> | <path>) [--apply] [--delay <s>]    a task ended: remove its clean merged worktrees;
                                                                       push (private GitHub) or bundle the rest, then remove
  worktrees sweep [--apply] [--notify]                                 the nightly sweep; without --apply it only reports

Never touched: worktrees holding a symlink target from ~/.local/bin or ~/bin, a path named in the crontab
or a systemd user unit, a running process's cwd, a path an open chat uses, locked worktrees, dev and release branches.`
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const HOME = homedir()
const ROOT = process.env.WORKTREES_ROOT || join(HOME, 'worktrees')
const OWNERS = process.env.WORKTREES_OWNERS || join(HOME, '.neurath', 'worktree-owners')
const BUNDLES = join(HOME, 'archive', 'worktree-bundles')
const SCRATCH = join(HOME, 'scratch')
const LOG = join(HOME, '.neurath', 'worktree-sweep.log')
const AGENT_DIR = process.env.HARNESS_AGENT_DIR || join(HOME, '.neurath', 'agent')
const IDLE_DAYS = 3
const SCRATCH_DAYS = 14
const DAY = 86400_000
const REGENERABLE = /^(node_modules|\.venv|venv|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.c2p|dist|out|build|\.next|\.turbo|\.vite|\.cache|.*\.pyc|\.DS_Store|.*\.egg-info)\/?$/

const sh = (cmd, args, o = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: o.timeout ?? 60_000, cwd: o.cwd, env: o.env ?? process.env, maxBuffer: 64 << 20 })
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() || r.error?.message || '' }
}
const git = (dir, ...args) => sh('git', ['-C', dir, '--no-optional-locks', ...args])
const real = (p) => {
  try {
    return realpathSync(p)
  } catch {
    return resolve(p)
  }
}
const inside = (p, dir) => p === dir || p.startsWith(dir.endsWith('/') ? dir : `${dir}/`)
const day = (t = Date.now()) => new Date(t).toISOString().slice(0, 10)

const ownerFile = (path) => join(OWNERS, `${createHash('sha1').update(real(path)).digest('hex').slice(0, 16)}.json`)
export function recordOwner(path, owner = process.env.CLAUDE_CODE_SESSION_ID || process.env.CODEX_THREAD_ID || process.env.NEURATH_CHAT_ID || '') {
  if (!owner) return null
  mkdirSync(OWNERS, { recursive: true })
  const rec = { path: real(path), owner, createdAt: new Date().toISOString() }
  writeFileSync(ownerFile(path), JSON.stringify(rec, null, 2))
  return rec
}
const owners = () => {
  const out = new Map()
  try {
    for (const f of readdirSync(OWNERS)) {
      try {
        const r = JSON.parse(readFileSync(join(OWNERS, f), 'utf8'))
        if (r.path) out.set(r.path, { ...r, file: join(OWNERS, f) })
      } catch {}
    }
  } catch {}
  return out
}

const SCAN = [HOME, join(HOME, 'Desktop'), join(HOME, 'desktop'), join(HOME, 'Desktop', 'Venture'), ROOT, '~/Desktop', '~/Desktop/Venture', join(HOME, '.neurath')]
function repos() {
  const commons = new Set()
  const orphans = []
  const look = (dir, depth) => {
    let ents
    try {
      ents = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of ents) {
      const p = join(dir, e.name)
      if (e.name === '.git') {
        if (e.isDirectory()) commons.add(real(p))
        else if (e.isFile()) {
          const m = /^gitdir: (.+)$/m.exec(readFileSync(p, 'utf8'))
          const gd = m ? resolve(dir, m[1].trim()) : ''
          if (!gd || !existsSync(gd)) orphans.push(dir)
          else if (!gd.includes('/modules/')) {
            const cd = existsSync(join(gd, 'commondir')) ? resolve(gd, readFileSync(join(gd, 'commondir'), 'utf8').trim()) : gd
            commons.add(real(cd))
          }
        }
        continue
      }
      if (depth <= 0 || !e.isDirectory() || e.isSymbolicLink() || e.name === 'node_modules' || e.name === '.cache' || e.name === '.local' || e.name === '.npm' || e.name === '.git') continue
      look(p, depth - 1)
    }
  }
  for (const r of new Set(SCAN.map(real))) if (existsSync(r)) look(r, r === real(HOME) ? 3 : 2)
  return { commons: [...commons].filter((c) => !c.includes('/modules/')), orphans: [...new Set(orphans)] }
}

function worktreesOf(common) {
  const main = basename(common) === '.git' ? dirname(common) : common
  const r = git(main, 'worktree', 'list', '--porcelain')
  if (!r.ok) return []
  const blocks = r.out.split('\n\n').filter(Boolean)
  return blocks.slice(1).map((b) => ({
    repo: main,
    path: /^worktree (.+)$/m.exec(b)?.[1],
    head: /^HEAD (\w+)$/m.exec(b)?.[1] ?? '',
    branch: /^branch refs\/heads\/(.+)$/m.exec(b)?.[1] ?? null,
    locked: /^locked/m.test(b),
    prunable: /^prunable/m.test(b),
  }))
}

const pathsIn = (text) => [...text.matchAll(/(?:^|[\s'"=:(])((?:~|\/)[^\s'"<>|;&)]+)/g)].map((m) => m[1].replace(/^~(?=\/)/, HOME).replace(/\/+$/, '')).filter((p) => p.length > 1)
function tail(file, bytes = 96 << 10) {
  try {
    const size = statSync(file).size
    const fd = openSync(file, 'r')
    const buf = Buffer.alloc(Math.min(bytes, size))
    readSync(fd, buf, 0, buf.length, Math.max(0, size - buf.length))
    closeSync(fd)
    return buf.toString('utf8')
  } catch {
    return ''
  }
}
const cwdsIn = (text) => [...text.matchAll(/"cwd":"((?:[^"\\]|\\.)+)"/g)].map((m) => JSON.parse(`"${m[1]}"`))

function protectedPaths() {
  const list = []
  const add = (path, why, chat) => path && isAbsolute(path) && list.push({ path: real(path), why, chat })
  for (const bin of [join(HOME, '.local', 'bin'), join(HOME, 'bin')]) {
    try {
      for (const f of readdirSync(bin)) {
        const p = join(bin, f)
        try {
          if (lstatSync(p).isSymbolicLink()) add(resolve(bin, readlinkSync(p)), `symlink target of ${p.replace(HOME, '~')}`)
          else if (statSync(p).isFile() && statSync(p).size < 64 << 10) for (const q of pathsIn(readFileSync(p, 'utf8'))) if (inside(q, HOME)) add(q, `named in ${p.replace(HOME, '~')}`)
        } catch {}
      }
    } catch {}
  }
  const cron = sh('crontab', ['-l'])
  if (cron.ok) for (const line of cron.out.split('\n')) if (!/^\s*#/.test(line)) for (const p of pathsIn(line)) add(p, 'named in the crontab')
  for (const d of [join(HOME, '.config', 'systemd', 'user')]) {
    try {
      for (const f of readdirSync(d)) {
        const p = join(d, f)
        try {
          if (statSync(p).isFile()) for (const q of pathsIn(readFileSync(p, 'utf8'))) add(q, `named in systemd unit ${f}`)
        } catch {}
      }
    } catch {}
  }
  for (const pid of readdirSync('/proc').filter((p) => /^\d+$/.test(p))) {
    try {
      const cwd = readlinkSync(`/proc/${pid}/cwd`)
      if (cwd !== '/' && cwd !== HOME) add(cwd, `cwd of running process ${pid} (${readFileSync(`/proc/${pid}/comm`, 'utf8').trim()})`)
    } catch {}
  }
  const transcripts = transcriptIndex()
  const open = new Map()
  for (const c of chatList()) {
    if (c.archived) continue
    const who = `open chat ${c.agentName || c.title || c.id.slice(0, 8)}`
    open.set(c.id, c.agentName || c.title || c.id.slice(0, 8))
    if (c.cwd && c.cwd !== HOME) add(c.cwd, who, c.id)
    const t = transcripts.get(c.id)
    if (!t) continue
    const text = tail(t)
    for (const p of new Set([...cwdsIn(text), ...pathsIn(text.replace(/\\\\/g, '/').replace(/\\[nt"]/g, ' '))])) if (p !== HOME && inside(p, HOME)) add(p, `${who} names it`, c.id)
  }
  list.openChats = open
  return list
}
function chatList() {
  try {
    const chats = JSON.parse(readFileSync(join(AGENT_DIR, 'chats.json'), 'utf8'))
    return Array.isArray(chats) ? chats : chats.chats ?? []
  } catch {
    return []
  }
}
function transcriptIndex() {
  const m = new Map()
  const base = join(HOME, '.claude', 'projects')
  try {
    for (const d of readdirSync(base)) {
      try {
        for (const f of readdirSync(join(base, d))) if (f.endsWith('.jsonl')) m.set(f.slice(0, -6), join(base, d, f))
      } catch {}
    }
  } catch {}
  return m
}
function recentUse(transcripts) {
  const seen = new Map()
  const since = Date.now() - (IDLE_DAYS + 1) * DAY
  for (const f of transcripts.values()) {
    let st
    try {
      st = statSync(f)
    } catch {
      continue
    }
    if (st.mtimeMs < since) continue
    for (const cwd of new Set(cwdsIn(tail(f, 256 << 10)))) seen.set(cwd, Math.max(seen.get(cwd) ?? 0, st.mtimeMs))
  }
  return seen
}

let visibility = new Map()
function repoVisibility(repo) {
  if (visibility.has(repo)) return visibility.get(repo)
  const url = git(repo, 'remote', 'get-url', 'origin')
  let v = url.ok ? 'unknown' : 'none'
  if (url.ok && /github\.com/.test(url.out)) {
    const r = sh('gh', ['repo', 'view', url.out.replace(/\.git$/, ''), '--json', 'visibility', '-q', '.visibility'], { timeout: 20_000 })
    if (r.ok && r.out) v = r.out.toLowerCase()
  }
  visibility.set(repo, v)
  return v
}
const fetched = new Set()
function fetchOnce(repo) {
  if (fetched.has(repo)) return
  fetched.add(repo)
  if (git(repo, 'remote').out.split('\n').includes('origin')) sh('git', ['-C', repo, 'fetch', '--quiet', '--prune', 'origin'], { timeout: 90_000 })
}
function mergedPr(repo, branch, head) {
  if (!branch || repoVisibility(repo) === 'none') return false
  const r = sh('gh', ['pr', 'list', '--repo', git(repo, 'remote', 'get-url', 'origin').out.replace(/\.git$/, ''), '--head', branch, '--state', 'merged', '--json', 'headRefOid', '-q', '.[].headRefOid'], { timeout: 20_000 })
  return r.ok && r.out.split('\n').includes(head)
}

export function inspect(w, ctx) {
  const path = real(w.path)
  const v = { ...w, path, owner: ctx.owners.get(path) ?? null }
  if (!existsSync(w.path)) return { ...v, state: 'missing' }
  const gd = real(resolve(w.path, git(w.path, 'rev-parse', '--git-dir').out || '.git'))
  const mt = (f) => {
    try {
      return statSync(join(gd, f)).mtimeMs
    } catch {
      return 0
    }
  }
  const commit = Number(git(w.path, 'log', '-1', '--format=%ct', 'HEAD').out) * 1000 || 0
  let used = 0
  for (const [cwd, t] of ctx.recent) if (inside(real(cwd), path)) used = Math.max(used, t)
  v.lastActive = Math.max(commit, mt('index'), mt('HEAD'), mt('logs/HEAD'), used)
  v.idleDays = (Date.now() - v.lastActive) / DAY
  const st = git(w.path, 'status', '--porcelain', '--ignored=matching', '--untracked-files=normal')
  if (!st.ok) return { ...v, state: 'broken', why: st.err.split('\n')[0] }
  const lines = st.out.split('\n').filter(Boolean)
  v.dirty = lines.filter((l) => !l.startsWith('!!')).length
  v.keptIgnored = lines.filter((l) => l.startsWith('!!') && !l.slice(3).split('/').some((seg, i, a) => REGENERABLE.test(i < a.length - 1 ? `${seg}/` : seg))).map((l) => l.slice(3))
  fetchOnce(w.repo)
  const onRemote = git(w.path, 'branch', '-r', '--contains', 'HEAD').out.split('\n').filter((b) => b.trim() && !b.includes('->'))
  v.merged = onRemote.length > 0 || mergedPr(w.repo, w.branch, w.head)
  v.holders = ctx.protect.filter((p) => inside(p.path, path))
  if (v.owner && ctx.openChats.has(v.owner.owner)) v.holders.push({ path, why: `owned by open chat ${ctx.openChats.get(v.owner.owner)}`, chat: v.owner.owner })
  if (w.locked) v.holders.push({ path, why: 'locked (git worktree lock)' })
  if (w.branch && (/^(dev|main|master|preview)$/.test(w.branch) || /^\d+\.\d+$/.test(w.branch))) v.holders.push({ path, why: `on long-lived branch ${w.branch}` })
  v.protectedBy = [...new Set(v.holders.map((p) => p.why))]
  v.inHome = dirname(path) === real(HOME)
  v.state = v.dirty ? 'dirty' : !v.merged ? 'unmerged' : v.keptIgnored.length ? 'ignored-files' : 'clean-merged'
  return v
}

function removeWorktree(v) {
  const nm = join(v.path, 'node_modules')
  try {
    if (lstatSync(nm).isSymbolicLink()) rmSync(nm)
  } catch {}
  const r = sh('git', ['-C', v.repo, 'worktree', 'remove', '--force', v.path])
  if (!r.ok) return `remove failed: ${r.err.split('\n')[0]}`
  if (v.owner?.file) rmSync(v.owner.file, { force: true })
  try {
    if (inside(dirname(v.path), ROOT) && !readdirSync(dirname(v.path)).length) rmSync(dirname(v.path), { recursive: true })
  } catch {}
  return null
}
function preserve(v) {
  let ref = v.branch ? `refs/heads/${v.branch}` : null
  if (v.dirty || !ref) {
    const idx = join(dirname(OWNERS), `wt-index-${process.pid}`)
    const env = { ...process.env, GIT_INDEX_FILE: idx }
    rmSync(idx, { force: true })
    sh('git', ['-C', v.path, 'read-tree', 'HEAD'], { env })
    const add = sh('git', ['-C', v.path, 'add', '-A'], { env })
    const tree = sh('git', ['-C', v.path, 'write-tree'], { env })
    rmSync(idx, { force: true })
    if (!add.ok || !tree.ok) return { error: `couldn't snapshot uncommitted work: ${(add.err || tree.err).split('\n')[0]}` }
    const c = sh('git', ['-C', v.path, 'commit-tree', tree.out, '-p', 'HEAD', '-m', `Saved by worktrees release: ${v.path} at ${new Date().toISOString()}${v.owner ? ` (task ${v.owner.owner.slice(0, 8)})` : ''}`])
    if (!c.ok) return { error: `commit-tree failed: ${c.err}` }
    ref = `refs/heads/saved/${(v.branch ?? basename(v.path)).replace(/[^\w./-]/g, '-')}-${day()}`
    sh('git', ['-C', v.repo, 'update-ref', ref, c.out])
  }
  const vis = repoVisibility(v.repo)
  if (vis === 'private' || vis === 'internal') {
    const p = sh('git', ['-C', v.repo, 'push', '--quiet', 'origin', `${ref}:${ref}`], { timeout: 120_000 })
    if (p.ok) return { kept: `pushed ${ref.replace('refs/heads/', '')} to origin` }
  }
  const dir = join(BUNDLES, basename(v.repo))
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${basename(v.path)}-${day()}-${Date.now().toString(36)}.bundle`)
  const b = sh('git', ['-C', v.repo, 'bundle', 'create', file, ref, '--not', '--remotes'], { timeout: 300_000 })
  if (!b.ok && !/empty bundle/.test(b.err)) return { error: `bundle failed: ${b.err.split('\n')[0]}` }
  if (!b.ok) return { kept: `${ref.replace('refs/heads/', '')} kept locally (all commits are on a remote)` }
  return { kept: `bundled ${ref.replace('refs/heads/', '')} to ${file.replace(HOME, '~')}${vis === 'public' ? ' (public repo: not pushed)' : ''}` }
}

function context() {
  const transcripts = transcriptIndex()
  const protect = protectedPaths()
  return { owners: owners(), protect, openChats: protect.openChats, recent: recentUse(transcripts) }
}
const short = (p) => p.replace(HOME, '~')

export function release({ owner, path, apply }) {
  const ctx = context()
  const found = repos()
  let targets = found.commons.flatMap(worktreesOf)
  if (owner) {
    const mine = new Set([...ctx.owners.values()].filter((o) => o.owner === owner || o.owner.startsWith(owner)).map((o) => o.path))
    targets = targets.filter((w) => mine.has(real(w.path)))
  } else targets = targets.filter((w) => real(w.path) === real(path))
  const out = []
  for (const w of targets) {
    const v = inspect(w, ctx)
    if (v.state === 'missing') {
      if (apply) sh('git', ['-C', v.repo, 'worktree', 'prune'])
      out.push(`${short(v.path)}: already gone${apply ? ', pruned' : ''}`)
      continue
    }
    if (v.state === 'broken') {
      out.push(`${short(v.path)}: kept, git can't read it: ${v.why}`)
      continue
    }
    const held = v.holders.filter((p) => !(owner && p.chat && p.chat.startsWith(owner)))
    if (held.length) {
      out.push(`${short(v.path)}: kept, ${held[0].why}`)
      continue
    }
    if (v.state === 'clean-merged') {
      const e = apply ? removeWorktree(v) : null
      out.push(`${short(v.path)}: ${e ?? (apply ? 'removed (clean, merged)' : 'would remove (clean, merged)')}`)
      continue
    }
    if (!apply) {
      out.push(`${short(v.path)}: would save (${v.state}${v.dirty ? `, ${v.dirty} changed files` : ''}) and remove`)
      continue
    }
    const k = preserve(v)
    if (k.error) {
      out.push(`${short(v.path)}: kept, ${k.error}`)
      continue
    }
    const e = removeWorktree(v)
    out.push(`${short(v.path)}: ${k.kept}; ${e ?? 'removed'}`)
  }
  if (!targets.length) out.push(owner ? `no worktrees recorded for ${owner.slice(0, 8)}` : `${path} is not a worktree of a known repo`)
  log(`release ${owner ?? path}${apply ? '' : ' (dry run)'}\n  ${out.join('\n  ')}`)
  return out
}

export function sweep({ apply }) {
  const ctx = context()
  const found = repos()
  const closed = closedTasks()
  const rows = []
  for (const common of found.commons) for (const w of worktreesOf(common)) rows.push(inspect(w, ctx))
  const removed = [], saved = [], listed = [], pruned = new Set(), failed = []
  for (const v of rows) {
    if (v.state === 'missing') {
      pruned.add(v.repo)
      continue
    }
    if (v.state === 'broken') {
      listed.push({ v, why: `git can't read it: ${v.why}` })
      continue
    }
    if (v.protectedBy.length) {
      if (v.inHome || v.state !== 'clean-merged' || v.idleDays > IDLE_DAYS) listed.push({ v, held: v.protectedBy[0] })
      continue
    }
    const taskClosed = v.owner && closed.has(v.owner.owner)
    if (v.state === 'clean-merged' && (v.idleDays > IDLE_DAYS || taskClosed)) {
      const e = apply ? removeWorktree(v) : null
      ;(e ? failed : removed).push({ v, why: e ?? `clean, merged, idle ${v.idleDays.toFixed(0)} d${taskClosed ? ', task closed' : ''}` })
      continue
    }
    if (taskClosed && v.idleDays > 1) {
      if (!apply) {
        saved.push({ v, why: `task closed; would save (${v.state}) and remove` })
        continue
      }
      const k = preserve(v)
      const e = k.error ?? removeWorktree(v)
      ;(e ? failed : saved).push({ v, why: e ?? `task closed; ${k.kept}; removed` })
      continue
    }
    if (v.idleDays > IDLE_DAYS || v.inHome) listed.push({ v, why: describe(v) })
  }
  if (apply) for (const r of pruned) sh('git', ['-C', r, 'worktree', 'prune'])
  if (apply) for (const o of ctx.owners.values()) if (!existsSync(o.path)) rmSync(o.file, { force: true })
  const scratch = archiveScratch(apply, ctx)
  const report = render({ apply, rows, removed, saved, listed, failed, pruned, orphans: found.orphans, scratch })
  log(report)
  return report
}
const describe = (v) =>
  [v.state === 'dirty' ? `${v.dirty} uncommitted` : v.state === 'unmerged' ? 'commits on no remote' : v.state === 'ignored-files' ? `ignored files kept (${v.keptIgnored.slice(0, 2).join(', ')}${v.keptIgnored.length > 2 ? '…' : ''})` : 'clean, merged', `idle ${v.idleDays.toFixed(0)} d`, v.inHome ? 'directly in ~' : null].filter(Boolean).join(', ')

function closedTasks() {
  try {
    const t = JSON.parse(readFileSync(join(AGENT_DIR, 'tasks.json'), 'utf8'))
    return new Set((Array.isArray(t) ? t : t.tasks ?? []).filter((x) => x.state === 'closed').map((x) => x.id))
  } catch {
    return new Set()
  }
}

function archiveScratch(apply, ctx) {
  const out = []
  let ents = []
  try {
    ents = readdirSync(SCRATCH)
  } catch {
    return out
  }
  for (const d of ents.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()) {
    if (Date.now() - Date.parse(d) < SCRATCH_DAYS * DAY) continue
    const dir = join(SCRATCH, d)
    if (ctx.protect.some((p) => inside(p.path, real(dir)))) {
      out.push(`${d}: kept, in use`)
      continue
    }
    if (!apply) {
      out.push(`${d}: would archive`)
      continue
    }
    mkdirSync(join(SCRATCH, 'archive'), { recursive: true })
    const tgz = join(SCRATCH, 'archive', `${d}.tar.gz`)
    if (existsSync(tgz)) {
      out.push(`${d}: kept, ${short(tgz)} already exists`)
      continue
    }
    const t = sh('tar', ['-czf', tgz, '-C', SCRATCH, d], { timeout: 1800_000 })
    if (!t.ok || !sh('tar', ['-tzf', tgz], { timeout: 600_000 }).ok) {
      rmSync(tgz, { force: true })
      out.push(`${d}: archive failed (${t.err.split('\n')[0]}), kept`)
      continue
    }
    rmSync(dir, { recursive: true })
    out.push(`${d}: archived to ${short(tgz)}`)
  }
  return out
}

function render({ apply, rows, removed, saved, listed, failed, pruned, orphans, scratch }) {
  const L = []
  const verb = apply ? '' : 'would be '
  L.push(`Worktree sweep ${apply ? '' : '(dry run) '}on ${process.env.HOSTNAME || sh('hostname', []).out}, ${new Date().toISOString().slice(0, 16)}Z: ${rows.length} linked worktrees in ${new Set(rows.map((r) => r.repo)).size} repos.`)
  L.push(`${removed.length} ${verb}removed (clean, merged, idle > ${IDLE_DAYS} d)${removed.length ? ':' : '.'}`)
  for (const { v, why } of removed) L.push(`  - ${short(v.path)} (${why})`)
  if (saved.length) {
    L.push(`${saved.length} of closed tasks ${verb}saved and removed:`)
    for (const { v, why } of saved) L.push(`  - ${short(v.path)}: ${why}`)
  }
  if (failed.length) {
    L.push(`${failed.length} failed:`)
    for (const { v, why } of failed) L.push(`  - ${short(v.path)}: ${why}`)
  }
  if (pruned.size) L.push(`Stale worktree records ${verb}pruned in: ${[...pruned].map(short).join(', ')}.`)
  const decide = listed.filter((l) => !l.held).sort((a, b) => a.v.path.localeCompare(b.v.path))
  L.push(`${decide.length} idle or misplaced, left for their owner to decide${decide.length ? ':' : '.'}`)
  for (const { v, why } of decide) L.push(`  - ${short(v.path)} [${basename(v.repo)}${v.branch ? ` ${v.branch}` : ''}]: ${why}`)
  const kinds = new Map()
  for (const { v, held } of listed.filter((l) => l.held)) {
    const k = held.startsWith('named in the crontab') ? 'named in the crontab' : held.startsWith('cwd of running') ? 'a running process is in it' : /^open chat|^owned by open chat/.test(held) ? 'an open chat uses it' : held
    kinds.set(k, [...(kinds.get(k) ?? []), basename(v.path)])
  }
  if (kinds.size) {
    L.push(`${listed.length - decide.length} in use, never touched:`)
    for (const [k, names] of kinds) L.push(`  - ${k}: ${names.join(', ')}`)
  }
  if (orphans.length) {
    L.push(`${orphans.length} folders whose .git points at a missing repo (not touched):`)
    for (const o of orphans) L.push(`  - ${short(o)}`)
  }
  if (scratch.length) {
    L.push(`~/scratch older than ${SCRATCH_DAYS} d:`)
    for (const s of scratch) L.push(`  - ${s}`)
  }
  return L.join('\n')
}

function log(text) {
  try {
    mkdirSync(dirname(LOG), { recursive: true })
    writeFileSync(LOG, `\n[${new Date().toISOString()}] ${text}\n`, { flag: 'a' })
  } catch {}
}

export function create(name, { repo = process.cwd(), base, branch } = {}) {
  const top = git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir')
  if (!top.ok) throw new Error(`${repo} is not inside a git repo`)
  const main = basename(top.out) === '.git' ? dirname(top.out) : top.out
  const dir = join(ROOT, basename(main), name.replace(/\//g, '-'))
  if (existsSync(dir)) throw new Error(`${dir} already exists`)
  mkdirSync(dirname(dir), { recursive: true })
  const b = branch ?? name
  const args = git(main, 'rev-parse', '--verify', '--quiet', `refs/heads/${b}`).ok ? ['worktree', 'add', dir, b] : ['worktree', 'add', '-b', b, dir, ...(base ? [base] : [])]
  const r = sh('git', ['-C', main, ...args])
  if (!r.ok) throw new Error(r.err)
  recordOwner(dir)
  return dir
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(real(process.argv[1])).href
if (isMain) {
  const argv = process.argv.slice(2)
  const flag = (n) => {
    const i = argv.indexOf(n)
    return i >= 0 ? argv.splice(i, 2)[1] : undefined
  }
  const bool = (n) => {
    const i = argv.indexOf(n)
    return i >= 0 ? (argv.splice(i, 1), true) : false
  }
  const cmd = argv.shift()
  if (cmd === 'new') {
    const repo = flag('--repo'), base = flag('--base'), branch = flag('--branch')
    if (!argv[0]) throw new Error('usage: worktrees new <name> [--repo <dir>] [--base <ref>] [--branch <b>]')
    console.log(create(argv[0], { repo, base, branch }))
  } else if (cmd === 'own') {
    const owner = flag('--owner')
    const r = recordOwner(argv[0] ?? process.cwd(), owner)
    console.log(r ? `${r.path} is owned by ${r.owner}` : 'no owner: pass --owner <chat id> (no CLAUDE_CODE_SESSION_ID here)')
  } else if (cmd === 'release') {
    const owner = flag('--owner'), delay = Number(flag('--delay') ?? 0), apply = bool('--apply')
    if (delay > 0) {
      spawn(process.execPath, [real(process.argv[1]), 'release', ...(owner ? ['--owner', owner] : [argv[0]]), ...(apply ? ['--apply'] : [])], { detached: true, stdio: 'ignore', env: { ...process.env, WORKTREES_SLEEP: String(delay) } }).unref()
    } else {
      const s = Number(process.env.WORKTREES_SLEEP || 0)
      if (s > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, s * 1000)
      console.log(release({ owner, path: argv[0], apply }).join('\n'))
    }
  } else if (cmd === 'sweep') {
    const apply = bool('--apply'), notify = bool('--notify')
    const report = sweep({ apply })
    console.log(report)
    if (notify) {
      const n = sh(join(HOME, '.local', 'bin', 'neurath-notify'), ['--from', 'worktree-sweep', '--to', 'jarvis', '--title', `Worktree sweep: ${report.split('\n')[1]}`, '--body', report, '--id', `worktree-sweep-${day()}`], { timeout: 60_000 })
      if (!n.ok) console.error(`neurath-notify failed: ${n.err}`)
    }
  } else {
    console.log(USAGE)
    process.exit(cmd ? 1 : 0)
  }
}
