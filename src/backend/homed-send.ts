import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { AgentStatus } from '../shared/agent'
import type { Attachment, AttachmentRef } from '../shared/attachments'
import type { SendTraceLine } from '../shared/send-trace'
import type { AgentChat } from './agent'
import { AwayRefusal, awayCall, awayHost, forgetTunnel } from './away'
import { hostAlive } from './ssh-master'
import { traceHop } from './send-trace'

const RETRY_MS = [1500, 3000, 4500]
const heldFile = () => process.env.HARNESS_HELD_SENDS_FILE || join(homedir(), '.neurath', 'held-sends.json')
const ORPHAN_MAX_MS = Number(process.env.HARNESS_ORPHAN_MAX_MS) || 10 * 60_000
const OWN_STALE_MS = 2 * 60_000

interface HeldSend {
  home: string
  args: unknown[]
  at: string
  why: string
  state?: 'sending' | 'held'
  pid?: number
}

const readHeld = (): HeldSend[] => {
  try {
    return JSON.parse(readFileSync(heldFile(), 'utf8')) as HeldSend[]
  } catch {
    return []
  }
}

function writeHeld(all: HeldSend[]) {
  mkdirSync(dirname(heldFile()), { recursive: true })
  const tmp = `${heldFile()}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(all, null, 2))
  renameSync(tmp, heldFile())
}

const nonceOf = (args: unknown[]): string => String(args[2])
const keep = (h: HeldSend) => writeHeld([...readHeld().filter((x) => x.args[2] !== h.args[2]), h])
const settle = (nonce: string) => {
  const all = readHeld()
  if (all.some((x) => x.args[2] === nonce)) writeHeld(all.filter((x) => x.args[2] !== nonce))
}
export interface OutboxItem {
  nonce: string
  text: string
  at: string
  state: 'sending' | 'resending' | 'held'
  why: string
}

export function outboxFor(chat: string): OutboxItem[] {
  return readHeld()
    .filter((h) => h.args[3] === chat)
    .map((h) => ({ nonce: nonceOf(h.args), text: String(h.args[0] ?? ''), at: h.at, state: orphaned(h) ? 'resending' : (h.state ?? 'held'), why: h.why }))
}

const alive = (pid: number | undefined) => {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

const resolved = (agent: AgentChat, args: unknown[]): Attachment[] =>
  ((args[1] as AttachmentRef[] | undefined) ?? []).flatMap((r) => {
    try {
      return [agent.attachments.resolve(r)]
    } catch {
      return []
    }
  })

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const ahead = new Map<string, Promise<void>>()
const AHEAD_KEPT = 200

function upload(agent: AgentChat, ref: AttachmentRef): Promise<void> {
  const bytes = agent.attachments.bytes(ref.id)
  if (!bytes) return Promise.resolve()
  return awayCall('attachments.add', [ref.name, new Uint8Array(bytes)], 120_000, 'upload').then(() => undefined)
}

export function pushAhead(agent: AgentChat, id: string, name: string): void {
  if (!awayHost() || ahead.has(id)) return
  const p = upload(agent, { id, name })
  ahead.set(id, p)
  p.catch((e: Error) => {
    ahead.delete(id)
    console.log(`${new Date().toISOString()} couldn’t upload ${name} ahead to ${awayHost()}: ${e.message}`)
  })
  if (ahead.size > AHEAD_KEPT) ahead.delete(ahead.keys().next().value as string)
}

async function bringImages(agent: AgentChat, refs: AttachmentRef[]): Promise<string> {
  const early = refs.filter((r) => ahead.has(r.id))
  const rest = refs.filter((r) => !ahead.has(r.id))
  const missing = new Set(rest.length ? (((await awayCall('attachments.missing', [rest.map((r) => r.id)], 10_000, 'send').catch(() => rest.map((r) => r.id))) as string[]) ?? []) : [])
  const late = rest.filter((r) => missing.has(r.id))
  await Promise.all([
    ...early.map((r) => ahead.get(r.id)!.catch(() => upload(agent, r))),
    ...late.map((r) => upload(agent, r).then(() => void ahead.set(r.id, Promise.resolve())))
  ])
  const parts = [early.length && `${early.length} sent at paste`, rest.length - late.length && `${rest.length - late.length} already there`, late.length && `${late.length} uploaded now`].filter(Boolean)
  return parts.join(', ')
}

async function sendThere(agent: AgentChat, args: unknown[]): Promise<AgentStatus> {
  const id = args[3] as string
  const refs = (args[1] as AttachmentRef[] | undefined) ?? []
  if (refs.length) {
    const kb = Math.round(refs.reduce((n, r) => n + (agent.attachments.bytes(r.id)?.length ?? 0), 0) / 1024)
    traceHop(args[2], id, 'upload', { note: `${refs.length} file${refs.length === 1 ? '' : 's'}, ${kb} KB` })
    traceHop(args[2], id, 'uploaded', { note: await bringImages(agent, refs) })
  }
  traceHop(args[2], id, 'relay')
  try {
    const { sendHops, ...sent } = (await sendFast(args)) as AgentStatus & { sendHops?: SendTraceLine[] }
    traceHop(args[2], id, 'relayed')
    for (const h of sendHops ?? []) if (h && h.n === args[2]) traceHop(h.n, h.ch || id, h.k, { at: h.at, w: h.w, note: h.note })
    return sent as AgentStatus
  } catch (e) {
    if (!(e instanceof AwayRefusal && /is archived/.test(e.message))) throw e
    await awayCall('agent.archiveChat', [id, false, 'send'], 30_000, 'send')
    return (await awayCall('agent.send', args, 30_000, 'send')) as AgentStatus
  }
}

const DEAD_TUNNEL_MS = 5000

const HEDGE_MS = 1200

function hedged(args: unknown[]): Promise<unknown> {
  const first = awayCall('agent.send', args, DEAD_TUNNEL_MS, 'send')
  return new Promise((resolve, reject) => {
    let second: Promise<unknown> | null = null
    let failed: Error | null = null
    const timer = setTimeout(() => {
      second = awayCall('agent.send', args, DEAD_TUNNEL_MS, 'send2')
      console.log(`${new Date().toISOString()} agent.send for ${String(args[3])} had no answer in ${HEDGE_MS} ms; sent a second copy on the other send lane`)
      second.then(resolve, fail)
    }, HEDGE_MS)
    const fail = (e: Error) => {
      if (e instanceof AwayRefusal) return (clearTimeout(timer), reject(e))
      if (failed || !second) {
        if (!second) clearTimeout(timer)
        return reject(failed ?? e)
      }
      failed = e
    }
    first.then((v) => (clearTimeout(timer), resolve(v)), fail)
  })
}

async function sendFast(args: unknown[]): Promise<unknown> {
  const t0 = Date.now()
  try {
    const v = await hedged(args)
    const ms = Date.now() - t0
    if (ms > 1000) console.log(`${new Date().toISOString()} agent.send for ${String(args[3])} took ${ms} ms on the send lane`)
    return v
  } catch (e) {
    if (e instanceof AwayRefusal || !/didn’t answer in/.test((e as Error).message)) throw e
    console.log(`${new Date().toISOString()} agent.send for ${String(args[3])} got no answer in ${Date.now() - t0} ms; reopening the send lane and sending again`)
    forgetTunnel('send')
    return awayCall('agent.send', args, 30_000, 'send')
  }
}

const deliveries = new Map<string, Promise<unknown>>()
const delivering = new Set<string>()

export async function sendHomed(agent: AgentChat, home: string, args: unknown[], local: (...a: unknown[]) => unknown, refused: (e: Error) => Error, delivered?: (status?: AgentStatus) => void): Promise<unknown> {
  const id = args[3] as string
  const t0 = Date.now()
  if (typeof args[2] !== 'string' || !args[2]) args = [args[0], args[1], randomUUID(), ...args.slice(3)]
  const nonce = nonceOf(args)
  keep({ home, args, at: new Date().toISOString(), why: '', state: 'sending', pid: process.pid })
  delivering.add(nonce)
  const before = deliveries.get(id) ?? Promise.resolve()
  const delivery = before
    .catch(() => undefined)
    .then(() => deliver(agent, home, args, local, refused))
    .then(
      (v) => {
        if (!(v as { heldOn?: string } | undefined)?.heldOn) settle(nonce)
        return v
      },
      (e: Error) => {
        if (e instanceof RefusedHere) settle(nonce)
        throw e
      }
    )
    .finally(() => delivering.delete(nonce))
  const tail = delivery.catch(() => undefined)
  deliveries.set(id, tail)
  void tail.finally(() => deliveries.get(id) === tail && deliveries.delete(id))
  let answer: AgentStatus | undefined
  void delivery
    .then(
      (v) => {
        const s = v as (AgentStatus & { heldOn?: string }) | undefined
        if (s && !s.heldOn && s.sessionId === id) answer = s
        console.log(`${new Date().toISOString()} delivered a message to ${id} on ${home} in the background (${Date.now() - t0} ms)`)
      },
      (e: Error) => failLate(agent, home, args, local, e)
    )
    .finally(() => delivered?.(answer))
  return { ...agent.status(id), sessionId: id, queued: [{ id: `sending-${nonce}`, text: String(args[0] ?? ''), attachments: resolved(agent, args) }] }
}

class RefusedHere extends Error {}

async function markFailed(home: string, args: unknown[], why: string): Promise<boolean> {
  const id = args[3] as string
  try {
    await awayCall('agent.recordFailed', [id, String(args[0] ?? ''), (args[1] as AttachmentRef[] | undefined) ?? [], `Not sent: ${why}`])
    return true
  } catch (err) {
    console.log(`${new Date().toISOString()} couldn’t mark a message for ${id} failed on ${home}: ${(err as Error).message}`)
    return false
  }
}

async function failLate(agent: AgentChat, home: string, args: unknown[], local: (...a: unknown[]) => unknown, e: Error): Promise<void> {
  const id = args[3] as string
  const why = e.message.replace(/\.$/, '').slice(0, 300)
  console.log(`${new Date().toISOString()} ${home} refused a message for ${id} after it was acknowledged: ${why}`)
  if (await markFailed(home, args, why)) return settle(nonceOf(args))
  if (agent.canStandIn(id)) {
    agent.standIn(id, why)
    await Promise.resolve(local(...args)).then(
      () => settle(nonceOf(args)),
      (err: Error) => console.log(`${new Date().toISOString()} the Mac couldn’t take the message for ${id} either: ${err.message}`)
    )
    return
  }
  keep({ home, args, at: new Date().toISOString(), why, state: 'held' })
}

async function deliver(agent: AgentChat, home: string, args: unknown[], local: (...a: unknown[]) => unknown, refused: (e: Error) => Error): Promise<unknown> {
  const id = args[3] as string
  let last: Error = new Error(`${home} didn’t answer`)
  for (let i = 0; i <= RETRY_MS.length; i++) {
    if (i) await sleep(RETRY_MS[i - 1])
    try {
      return await sendThere(agent, args)
    } catch (e) {
      if (e instanceof AwayRefusal) throw Object.assign(new RefusedHere(refused(e).message), { cause: e })
      last = e as Error
    }
  }
  const why = last.message.replace(/^ssh [^:]+: /, '').replace(/\.$/, '').slice(0, 160)
  if (agent.canStandIn(id)) {
    agent.standIn(id, why)
    return local(...args)
  }
  keep({ home, args, at: new Date().toISOString(), why, state: 'held' })
  console.log(`${new Date().toISOString()} ${home} unreachable (${why}); holding a message for ${id} until it answers`)
  const text = String(args[0] ?? '')
  return { ...agent.status(id), sessionId: id, heldOn: home, queued: [{ id: `held-${nonceOf(args)}`, text, attachments: resolved(agent, args) }] }
}

function orphaned(h: HeldSend): boolean {
  if (h.state !== 'sending') return false
  if (delivering.has(nonceOf(h.args))) return false
  if (h.pid !== process.pid) return !alive(h.pid)
  return Date.now() - Date.parse(h.at) > OWN_STALE_MS
}

let tending = false

export async function tendHomed(agent: AgentChat): Promise<void> {
  const home = awayHost()
  if (tending || !home) return
  const held = readHeld().filter((x) => x.home === home && (x.state !== 'sending' || orphaned(x)))
  const standing = agent.registry.read().filter((c) => c.standIn?.home === home)
  if (!held.length && !standing.length) return
  tending = true
  try {
    if (!(await hostAlive(home)).ok) return
    for (const h of held) {
      const id = String(h.args[3])
      const nonce = nonceOf(h.args)
      if (h.state === 'sending' && Date.now() - Date.parse(h.at) > ORPHAN_MAX_MS) {
        console.log(`${new Date().toISOString()} a message for ${id} was left unsent by a backend that stopped ${Math.round((Date.now() - Date.parse(h.at)) / 60_000)} min ago; marking it failed`)
        if (await markFailed(home, h.args, 'Neurath restarted while sending it')) settle(nonce)
        continue
      }
      try {
        await sendThere(agent, h.args)
        console.log(`${new Date().toISOString()} delivered a ${h.state === 'sending' ? 'message a stopped backend was still sending' : 'held message'} to ${id} on ${home}`)
      } catch (e) {
        if (!(e instanceof AwayRefusal)) return
        console.log(`${new Date().toISOString()} ${home} refused a held message for ${id}: ${e.message}`)
        if (!(await markFailed(home, h.args, e.message.replace(/\.$/, '').slice(0, 300)))) continue
      }
      settle(nonce)
    }
    for (const c of standing) await agent.returnHome(c.id).catch((e: Error) => console.log(`${new Date().toISOString()} ${c.id} not moved back to ${home} yet: ${e.message}`))
  } finally {
    tending = false
  }
}
