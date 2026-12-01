#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const dir = process.env.HARNESS_AGENT_DIR || join(homedir(), '.neurath', 'agent')
const at = process.argv.indexOf('--watch')
const watchMs = at > 0 ? Number(process.argv[at + 1]) * 1000 : 0
const read = (f) => {
  try {
    return readFileSync(f, 'utf8')
  } catch {
    return ''
  }
}
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}

function homed() {
  const raw = JSON.parse(read(join(dir, 'chats.json')) || '{}')
  const list = Array.isArray(raw) ? raw : Array.isArray(raw.chats) ? raw.chats : Object.values(raw.chats ?? raw)
  return new Map(list.filter((c) => c?.home).map((c) => [c.id, c.home]))
}

const since = new Date().toISOString()
const seen = new Set()
function check() {
  const chats = homed()
  const found = []
  const hold = Number(read(join(dir, 'home-hold.pid'))) || 0
  if (chats.size && !(hold && alive(hold))) found.push(`the placeholder runner (home-hold.pid ${hold || 'missing'}) isn't running`)
  for (const [id, home] of chats) {
    const pid = Number(read(join(dir, 'lanes', id, 'runner.pid'))) || 0
    if (pid !== hold) found.push(`${id.slice(0, 8)} (on ${home}): its lane names runner ${pid || 'none'}, not the placeholder`)
  }
  const ps = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 16 << 20 })
  for (const line of ps.split('\n')) {
    const m = /^\s*(\d+)\s.*\s(\S+)\s--agent-runner\s(\S+)/.exec(line)
    if (m && chats.has(m[3])) found.push(`${m[3].slice(0, 8)} (on ${chats.get(m[3])}): runner ${m[1]} runs here, from ${m[2]}`)
  }
  const queue = join(dir, 'queue')
  for (const f of existsSync(queue) ? readdirSync(queue) : []) {
    const id = JSON.parse(read(join(queue, f)) || '{}').sessionId
    const age = Date.now() - (Number(f.split('-')[0]) || 0)
    if (chats.has(id) && age > 60_000) found.push(`${id.slice(0, 8)} (on ${chats.get(id)}): message ${f} has waited in this queue ${Math.round(age / 1000)} s; the sweep should have moved it to the relay`)
  }
  for (const line of read(join(dir, 'runner.log')).split('\n')) {
    const m = /^(\S+Z) (?:run|handed to the running turn in) ([0-9a-f-]{36})/.exec(line)
    if (m && m[1] >= since && chats.has(m[2])) found.push(`${m[2].slice(0, 8)} (on ${chats.get(m[2])}): a turn started here at ${m[1]}`)
  }
  return found
}

const end = Date.now() + watchMs
let bad = false
for (;;) {
  for (const f of check()) {
    if (seen.has(f)) continue
    seen.add(f)
    bad = true
    console.log(`${new Date().toISOString()} ${f}`)
  }
  if (Date.now() >= end) break
  await new Promise((r) => setTimeout(r, 2000))
}
console.log(bad ? 'homed-check: found the above' : `homed-check: ${homed().size} homed chats, none runs here`)
process.exit(bad ? 1 : 0)
