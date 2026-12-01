import type { LessonsStatus, SocraticStatus } from '../shared/lessons'
import { LESSONS_MAC_URL, LESSONS_URL, SOCRATIC_PLUGIN, socraticOf } from '../shared/lessons'
import { crossHostRead } from './cross-host'
import { Tunnel } from './platform'

const STATUS_KEY = 'lessons.status'
const STATUS_TTL_MS = 10_000

const service = (process.env.HARNESS_LESSONS_URL || LESSONS_URL).replace(/\/+$/, '')
const servicePort = new URL(service).port || '80'
const tunnelled = Boolean(new Tunnel([]).host) && !process.env.HARNESS_LESSONS_URL
const url = tunnelled ? LESSONS_MAC_URL : service
const tunnel = new Tunnel([tunnelled ? `${new URL(LESSONS_MAC_URL).port}:${servicePort}` : servicePort])

const REOPEN_EVERY_MS = 60_000
let reopenedAt = 0

async function probe(): Promise<LessonsStatus> {
  await tunnel.open()
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(4000), redirect: 'manual' })
    if (r.status >= 500) return { reachable: false, url, error: `it answered HTTP ${r.status}` }
    return { reachable: true, url }
  } catch (e) {
    const why = tunnel.error() ?? (e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : String(e))
    return { reachable: false, url, error: why }
  }
}

async function check(): Promise<LessonsStatus> {
  const s = await probe()
  if (s.reachable || !tunnel.host || Date.now() - reopenedAt < REOPEN_EVERY_MS) return s
  reopenedAt = Date.now()
  tunnel.close()
  return probe()
}

async function socraticPluginCall(path: string, init?: RequestInit): Promise<SocraticStatus> {
  await tunnel.open()
  const r = await fetch(url + path, { ...init, headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(8000) })
  const j = (await r.json().catch(() => null)) as { plugins?: { id: string }[]; error?: string } | null
  if (!r.ok) throw new Error(`Lessons answered HTTP ${r.status}${j?.error ? `: ${j.error}` : ''}`)
  return socraticOf(j)
}

export const lessons = {
  socratic: (): Promise<SocraticStatus> => socraticPluginCall('/api/plugins'),
  setSocratic: (on: unknown): Promise<SocraticStatus> => {
    if (typeof on !== 'boolean') return Promise.reject(new Error('on must be true or false'))
    return socraticPluginCall(`/api/plugins/${SOCRATIC_PLUGIN}`, { method: 'PUT', body: JSON.stringify({ enabled: on }) })
  },
  status: (): Promise<LessonsStatus> => crossHostRead(STATUS_KEY, STATUS_TTL_MS, check),
  reconnect: (): Promise<LessonsStatus> => {
    reopenedAt = Date.now()
    tunnel.close()
    return crossHostRead(STATUS_KEY, STATUS_TTL_MS, probe, { fresh: true })
  }
}
