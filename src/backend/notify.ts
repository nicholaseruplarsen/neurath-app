import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { enqueue, type AgentConfig } from './agent'
import { agentMessageText, postMessage } from './inbox'
import { ensureJarvis } from './jarvis'
import { SCRIPT } from './message-log'
import { ChatRegistry } from './chats'
import { decide, type RouteState } from './notice-route'

export interface Notice {
  from: string
  to: 'jarvis' | 'inbox'
  id?: string
  title: string
  body?: string
  resendAfter?: number
}

export type NoticeResult = { sent: true; to: string; note?: string } | { sent: false; dropped: string } | { sent: false; duplicate: true; lastAt: string }

const INBOX_PER_DAY = 3
const DAY = 24 * 60 * 60_000
const KEEP_MS = 90 * DAY

const SLUG = /^[a-z0-9][a-z0-9._-]{0,39}$/i
const stateFile = (dir: string) => join(dir, 'notify', 'sent.json')
export const spoolDir = () => process.env.HARNESS_NOTIFY_SPOOL || join(homedir(), '.neurath', 'notify-spool')

type Sent = Record<string, { at: string; to: Notice['to'] }>

function readSent(dir: string): Sent {
  try {
    return JSON.parse(readFileSync(stateFile(dir), 'utf8')) as Sent
  } catch {
    return {}
  }
}

function writeSent(dir: string, sent: Sent): void {
  const now = Date.now()
  for (const [k, v] of Object.entries(sent)) if (now - Date.parse(v.at) > KEEP_MS) delete sent[k]
  mkdirSync(join(dir, 'notify'), { recursive: true })
  writeFileSync(`${stateFile(dir)}.tmp`, JSON.stringify(sent, null, 2))
  renameSync(`${stateFile(dir)}.tmp`, stateFile(dir))
}

function check(n: Notice): Notice {
  const from = String(n?.from ?? '').trim()
  if (!SLUG.test(from)) throw new Error('from must be the script’s name: letters, digits, . _ - (at most 40)')
  const to = n.to === 'inbox' ? 'inbox' : n.to === 'jarvis' || n.to == null ? 'jarvis' : null
  if (!to) throw new Error('to must be jarvis or inbox')
  const title = String(n.title ?? '').trim()
  if (!title) throw new Error('A notice needs a title')
  const id = n.id == null || n.id === '' ? undefined : String(n.id).trim().slice(0, 200)
  const resendAfter = n.resendAfter == null ? undefined : Number(n.resendAfter)
  if (resendAfter !== undefined && !(resendAfter > 0)) throw new Error('resendAfter is a number of seconds above 0')
  return { from, to, id, title: title.slice(0, 300), body: n.body ? String(n.body).trim().slice(0, 3000) : undefined, resendAfter }
}

const routeFile = (dir: string) => join(dir, 'notify', 'route-state.json')
function readRoute(dir: string): RouteState {
  try {
    return JSON.parse(readFileSync(routeFile(dir), 'utf8')) as RouteState
  } catch {
    return {}
  }
}
function writeRoute(dir: string, s: RouteState): void {
  mkdirSync(join(dir, 'notify'), { recursive: true })
  writeFileSync(`${routeFile(dir)}.tmp`, JSON.stringify(s, null, 2))
  renameSync(`${routeFile(dir)}.tmp`, routeFile(dir))
}
const fullId = (dir: string, prefix: string): string | null => new ChatRegistry(dir).read().find((c) => c.id.startsWith(prefix) && !c.archived)?.id ?? null

export function sendNotice(config: AgentConfig, raw: Notice): NoticeResult {
  const n = check(raw)
  const sent = readSent(config.dir)
  const key = n.id ? `${n.from}\u0000${n.id}` : null
  const last = key ? sent[key] : undefined
  if (last && !(n.resendAfter && Date.now() - Date.parse(last.at) >= n.resendAfter * 1000)) return { sent: false, duplicate: true, lastAt: last.at }
  const at = new Date().toISOString()
  const today = Object.entries(sent).filter(([k, v]) => k.startsWith(`${n.from}\u0000`) && v.to === 'inbox' && Date.now() - Date.parse(v.at) < DAY).length
  const to: Notice['to'] = n.to === 'inbox' && today >= INBOX_PER_DAY ? 'jarvis' : n.to
  const text = `**${n.title}**${n.body ? `\n\n${n.body}` : ''}${n.id ? `\n\n(alert id: ${n.id})` : ''}`
  const jarvis = ensureJarvis(config.dir)
  const name = `${n.from} (script)`
  const signed = `${n.from} (a script on ${process.env.HARNESS_AWAY === '1' ? 'devbox' : 'the Mac'}, not an agent)`
  if (to === 'inbox') {
    postMessage(config.dir, { from: jarvis, to: 'you', kind: 'message', text: `From the script ${n.from}: ${text}` })
    enqueue(config, jarvis, agentMessageText(name, signed, n.from, null, `${text}\n\nThis is in Owner's inbox too; no reply reaches the script.`), [], undefined, undefined, { hold: 'digest' })
  } else {
    const d = decide(n, readRoute(config.dir), Date.now())
    writeRoute(config.dir, d.state)
    if (d.drop) {
      if (key) writeSent(config.dir, { ...sent, [key]: { at, to } })
      return { sent: false, dropped: d.reason }
    }
    const owner = d.owner ? fullId(config.dir, d.owner) : null
    if (owner) {
      postMessage(config.dir, { from: `${SCRIPT}${n.from}`, to: owner, kind: 'message', text })
      enqueue(config, owner, agentMessageText(name, signed, n.from, null, d.text), [], undefined, undefined, { hold: 'debounce' })
      if (key) writeSent(config.dir, { ...sent, [key]: { at, to } })
      return { sent: true, to: d.name }
    }
    postMessage(config.dir, { from: `${SCRIPT}${n.from}`, to: jarvis, kind: 'message', text })
    enqueue(config, jarvis, agentMessageText(name, signed, n.from, null, `${text}\n\nA script sent this; it can’t read a reply. Forward to Owner (forward_to_user) only if it needs him.`), [], undefined, undefined, { hold: 'debounce' })
  }
  if (key) {
    sent[key] = { at, to }
    writeSent(config.dir, sent)
  }
  return { sent: true, to: to === 'inbox' ? 'Owner' : 'Jarvis', ...(to !== n.to ? { note: `${n.from} already reached the inbox ${INBOX_PER_DAY} times today; this went to Jarvis` } : {}) }
}

export function drainSpool(config: AgentConfig): number {
  let names: string[]
  try {
    names = readdirSync(spoolDir()).filter((f) => f.endsWith('.json')).sort()
  } catch {
    return 0
  }
  let done = 0
  for (const f of names) {
    const path = join(spoolDir(), f)
    let n: Notice
    try {
      n = JSON.parse(readFileSync(path, 'utf8')) as Notice
    } catch {
      rmSync(path, { force: true })
      continue
    }
    try {
      sendNotice(config, n)
      rmSync(path, { force: true })
      done++
    } catch (e) {
      if (!/Jarvis lives on the Mac/.test((e as Error).message)) rmSync(path, { force: true })
    }
  }
  return done
}
