#!/usr/bin/env node

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { decide } from './explore-hook.mjs'

const args = process.argv.slice(2)
const day = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)) ?? new Date(Date.now() - 86400_000).toISOString().slice(0, 10)
const pi = args.indexOf('--projects')
const match = pi >= 0 ? args[pi + 1] : 'neurath'
const base = join(homedir(), '.claude', 'projects')

const totals = { sessions: 0, explorers: 0, calls: 0, toolCalls: 0, slice: 0, grep: 0, read: 0, context: 0 }
const perSession = []
const dayStart = Date.parse(`${day}T00:00:00Z`)
for (const p of existsSync(base) ? readdirSync(base) : []) {
  if (!p.toLowerCase().includes(match.toLowerCase())) continue
  const dir = join(base, p)
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.jsonl')) continue
    const file = join(dir, f)
    if (statSync(file).mtimeMs < dayStart) continue
    let s = null
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line.startsWith('{') || !line.includes('"tool_use"')) continue
      let e
      try {
        e = JSON.parse(line)
      } catch {
        continue
      }
      if (!String(e.timestamp ?? '').startsWith(day)) continue
      for (const c of e.message?.content ?? []) {
        if (c.type !== 'tool_use') continue
        s ??= { session: f.slice(0, 8), project: p, toolCalls: 0, slice: 0, grep: 0, read: 0, context: 0 }
        s.toolCalls++
        const cmd = c.name === 'Bash' ? String(c.input?.command ?? '') : ''
        if (/npm run (context|views)\b|code2prompt|scripts\/(context|views)\.mjs/.test(cmd)) s.context++
        const { hit, nudge, enforced } = decide(c.name, c.input, (s.state ??= {}), Date.parse(e.timestamp))
        if (enforced) s.wouldRefuse = (s.wouldRefuse ?? 0) + 1
        if (hit) s[hit.kind]++
        if (nudge && !enforced) s.wouldNudge = (s.wouldNudge ?? 0) + 1
      }
    }
    if (!s) continue
    delete s.state
    perSession.push(s)
    totals.sessions++
    totals.toolCalls += s.toolCalls
    for (const k of ['slice', 'grep', 'read', 'context']) totals[k] += s[k]
    if (s.slice + s.grep + s.read) totals.explorers++
  }
}
totals.calls = totals.slice + totals.grep + totals.read

const log = join(homedir(), '.neurath', 'explore-log.jsonl')
let nudged = 0
if (existsSync(log)) for (const l of readFileSync(log, 'utf8').split('\n')) if (l.includes(`"at":"${day}`) && l.includes('"nudged":true')) nudged++

if (args.includes('--json')) console.log(JSON.stringify({ day, match, ...totals, nudged, perSession }, null, 2))
else {
  console.log(`${day}, projects *${match}*: ${totals.sessions} sessions, ${totals.toolCalls} tool calls`)
  console.log(`exploratory reads over src/: ${totals.calls} (${totals.slice} line-range slices, ${totals.grep} greps, ${totals.read} cat/head/whole reads) in ${totals.explorers} sessions; ${(totals.calls / Math.max(1, totals.sessions)).toFixed(1)} per session`)
  console.log(`packed context instead (npm run context/views, code2prompt): ${totals.context}; nudges logged: ${nudged}; replayed through the hook (as if no context were loaded): ${perSession.reduce((n, s) => n + (s.wouldNudge ?? 0), 0)} first nudges, ${perSession.reduce((n, s) => n + (s.wouldRefuse ?? 0), 0)} refusals`)
  for (const s of perSession.sort((a, b) => b.slice + b.grep + b.read - (a.slice + a.grep + a.read)).slice(0, 8)) console.log(`  ${s.session} ${String(s.slice + s.grep + s.read).padStart(4)} exploratory (${s.slice} slices) of ${s.toolCalls} calls, ${s.context} packed`)
}
