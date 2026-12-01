#!/usr/bin/env node

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join, resolve as pathResolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolve } from './context.mjs'

const SPAN_MS = 10 * 60_000
const SPREE = 3

const READERS = /^(grep|egrep|fgrep|rg|ugrep|ag|sed|head|tail|cat|nl|awk|less|bat)$/

function segments(cmd) {
  const out = []
  let ws = []
  let w = null
  let q = null
  const end = () => {
    if (w !== null) ws.push(w)
    w = null
  }
  const cut = () => {
    end()
    while (ws.length && /^(\w+=\S*|sudo|command|xargs|time)$/.test(ws[0])) ws.shift()
    if (ws.length) out.push(ws)
    ws = []
  }
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]
    if (q) {
      if (c === q) q = null
      else if (c === '\\' && q === '"' && i + 1 < cmd.length) w += cmd[++i]
      else w += c
    } else if (c === "'" || c === '"') {
      q = c
      w ??= ''
    } else if (c === '\\' && i + 1 < cmd.length) w = (w ?? '') + cmd[++i]
    else if (/[|;&\n()]/.test(c)) cut()
    else if (/\s/.test(c)) end()
    else w = (w ?? '') + c
  }
  cut()
  return out
}

const NEURATH_ROOTS = [join(homedir(), '.neurath', 'tasks.noindex'), '~/Desktop/neurath', '~/Desktop/neurath-tasks.noindex', ...(process.env.NEURATH_HOOK_ROOTS ?? '').split(':').filter(Boolean)]
let cwd = process.cwd()
export const setCwd = (dir) => {
  if (dir) cwd = String(dir)
}
const inNeurath = (p) => {
  const abs = pathResolve(cwd, p.replace(/^~(?=\/|$)/, homedir()))
  return NEURATH_ROOTS.some((r) => abs === r || abs.startsWith(`${r}/`))
}
const isSrc = (p) => /(^|\/)src(\/|$)/.test(p) && !/node_modules|\/vendor\//.test(p) && inNeurath(p)
const INDEXED = /(^|\/)src\/(backend\/index|shared\/control|shared\/backend)\.ts$/

export function classify(tool, input) {
  if (tool === 'Read') {
    const p = String(input?.file_path ?? '')
    if (!isSrc(p)) return null
    return { kind: input.offset || input.limit ? 'slice' : 'read', targets: [p], pattern: null }
  }
  if (tool === 'Grep') {
    const p = String(input?.path ?? '')
    if (!isSrc(p) && !isSrc(String(input?.glob ?? ''))) return null
    return { kind: 'grep', targets: [p], pattern: String(input?.pattern ?? '') }
  }
  if (tool !== 'Bash') return null
  const cmd = String(input?.command ?? '')
  let best = null
  const rank = { slice: 3, grep: 2, read: 1 }
  for (const ws of segments(cmd)) {
    const prog = basename(ws[0])
    if (!READERS.test(prog)) continue
    const args = ws.slice(1)
    const targets = args.filter((a) => !a.startsWith('-') && isSrc(a))
    if (!targets.length) continue
    let kind = 'read'
    let pattern = null
    if (/grep|^rg$|^ag$/.test(prog)) {
      kind = 'grep'
      const e = args.indexOf('-e')
      pattern = e >= 0 ? args[e + 1] : args.find((a) => !a.startsWith('-') && !isSrc(a)) ?? null
    } else if (prog === 'sed' && args.some((a) => /^\d+(,\d+)?p$/.test(a) || /^-n\d/.test(a))) kind = 'slice'
    else if (prog === 'awk' && args.some((a) => /NR\s*[<>=]/.test(a))) kind = 'slice'
    else if ((prog === 'sed' || prog === 'awk') && !args.some((a) => /^\d|NR/.test(a))) continue
    if (!best || rank[kind] > rank[best.kind]) best = { kind, targets, pattern }
  }
  return best
}

function patternTerm(pattern) {
  if (!pattern) return null
  const ids = pattern.split(/\\\||\||\\b|[\s(){}[\]^$*+?.:'"=<>,;]+/).filter((w) => /^[A-Za-z_$][\w$]{3,}$/.test(w) && !/^(function|const|export|import|class|interface|type|return|async)$/.test(w))
  return ids.find((w) => /[A-Z_]/.test(w.slice(1))) ?? ids.sort((a, b) => b.length - a.length)[0] ?? null
}

export function suggest(hit) {
  const term = hit.kind === 'grep' ? patternTerm(hit.pattern) : null
  if (term) return term
  const file = hit.targets.find((t) => /\.\w+$/.test(t))
  if (file) {
    const name = basename(file).replace(/\.\w+$/, '')
    return name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').toLowerCase()
  }
  return basename(hit.targets[0] || 'src').toLowerCase()
}

const quote = (s) => (/^[\w./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`)

const srcRel = (p) => String(p).match(/(?:^|\/)(src\/.*)$/)?.[1] ?? null

export function contextArgs(tool, input) {
  if (tool !== 'Bash') return null
  for (const ws of segments(String(input?.command ?? ''))) {
    const run = ws.indexOf('run')
    if (basename(ws[0]) === 'npm' && run > 0 && ws[run + 1] === 'context') return ws.slice(run + 2).filter((a) => a !== '--')
    if (basename(ws[0]) === 'node' && /(^|\/)scripts\/context\.mjs$/.test(ws[1] ?? '')) return ws.slice(2)
  }
  return null
}

const filesOf = (args) => {
  try {
    return resolve(args).files.map((f) => srcRel(f) ?? f)
  } catch {
    return []
  }
}

const command = (area) => `npm run context -- ${area.split(' ').map(quote).join(' ')}`

const withoutHeredocBodies = (cmd) => cmd.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g, '<<$2$3')

const editedFiles = (prog, args) => {
  const script = args.indexOf('-e')
  const files = args.filter((a, i) => a && !a.startsWith('-') && i !== script + 1 && !(script >= 0 && i === script))
  return prog === 'sed' && script < 0 && !args.some((a) => /^-[a-zA-Z]*f$/.test(a)) ? files.slice(1) : files
}

export function srcWrite(tool, input) {
  if (tool !== 'Bash') return null
  const cmd = withoutHeredocBodies(String(input?.command ?? ''))
  for (const m of cmd.matchAll(/(?:^|[^\d&<>=-])>>?\s*(['"]?)([^\s'";|&<>]+)\1/g)) if (isSrc(m[2])) return m[2]
  for (const ws of segments(cmd)) {
    const prog = basename(ws[0])
    const args = ws.slice(1)
    const inPlace = (prog === 'sed' && args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))) || (prog === 'perl' && args.some((a) => /^-[a-zA-Z0-9]*i/.test(a)))
    const t = inPlace ? editedFiles(prog, args).find(isSrc) : prog === 'tee' && args.find((a) => !a.startsWith('-') && isSrc(a))
    if (t) return t
  }
  return null
}

export function decide(tool, input, state, now = Date.now()) {
  const r = explore(tool, input, state, now)
  const write = srcWrite(tool, input)
  if (!write) return r
  return { ...r, hit: r.hit ?? { kind: 'write', targets: [write], pattern: null }, area: r.area ?? suggest({ kind: 'read', targets: [write] }), nudge: `Edit files with the Edit tool (CLAUDE.md Rules), not sed -i, perl -i, tee or a > redirect into src/ (${write}).`, enforced: true, write: true }
}

function explore(tool, input, state, now) {
  state.nudged ??= {}
  state.loaded ??= { areas: [], files: [] }
  const args = contextArgs(tool, input)
  if (args) {
    const words = args.filter((a) => !a.startsWith('-'))
    if (!words.length) return { hit: null, nudge: null }
    state.loaded.areas.push(words.join(' ').toLowerCase())
    state.loaded.files.push(...filesOf(args))
    return { hit: null, nudge: null, loaded: words.join(' ') }
  }
  const hit = classify(tool, input)
  if (!hit) return { hit: null, nudge: null }
  if (hit.targets.length && hit.targets.every((t) => INDEXED.test(t))) return { hit, area: suggest(hit), nudge: null }
  state.calls = (state.calls ?? []).filter((t) => now - t < SPAN_MS)
  state.calls.push(now)
  const area = suggest(hit)
  const spree = state.calls.length >= SPREE
  const targets = hit.targets.map(srcRel).filter((t) => t && /\.\w+$/.test(t))
  const loaded = state.loaded.areas.includes(area.toLowerCase()) || (targets.length > 0 && targets.every((t) => state.loaded.files.includes(t)))
  if (loaded || !(hit.kind === 'slice' || spree)) return { hit, area, nudge: null }
  const lastNudge = Math.max(0, ...Object.values(state.nudged))
  if (now - lastNudge < SPAN_MS) return { hit, area, nudge: null }
  state.nudged[area] = now
  const why = hit.kind === 'slice' ? 'This reads a slice of a source file by line numbers' : `This is your ${state.calls.length}th grep/sed/head/cat over src/ in ${Math.round(SPAN_MS / 60_000)} minutes`
  const nudge = `${why}. To read named definitions, look them all up in one call instead of grep then sed:\n\n  npm run def -- <Name> [<Name> ...]   (whole definitions with line numbers; --callers <Name> for call sites)\n\nOr load the whole area in one go:\n\n  ${command(area)}\n\nIt packs that area into one file of at most ~25 KB (whole files, the rest as signatures with line numbers) and prints its path; read that with Read (allow_large). This is guidance only: your call goes through, and Read stays allowed (the Edit tool needs it). Other forms: \`npm run context -- <Name>\` packs every file defining or calling a name, \`npm run context -- <path>…\` packs those files.`
  return { hit, area, nudge }
}

function main() {
  let ev = {}
  try {
    ev = JSON.parse(readFileSync(0, 'utf8') || '{}')
  } catch {
    return
  }
  const dir = join(tmpdir(), 'neurath-explore')
  const file = join(dir, `${String(ev.session_id || 'none').replace(/[^\w-]/g, '')}.json`)
  setCwd(ev.cwd)
  let state = {}
  try {
    state = JSON.parse(readFileSync(file, 'utf8'))
  } catch {}
  const { hit, area, nudge, enforced, loaded } = decide(ev.tool_name, ev.tool_input, state)
  if (!hit && !loaded) return
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(file, JSON.stringify(state))
    const log = join(homedir(), '.neurath', 'explore-log.jsonl')
    const row = loaded ? { kind: 'context', area: loaded } : { kind: hit.kind, area, nudged: !!nudge && !enforced, refused: !!enforced }
    appendFileSync(log, `${JSON.stringify({ at: new Date().toISOString(), session: ev.session_id, tool: ev.tool_name, ...row })}\n`)
  } catch {}
  if (!nudge) return
  const out = enforced ? { permissionDecision: 'deny', permissionDecisionReason: nudge } : { additionalContext: nudge }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', ...out } }))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main()
  } catch {}
}
