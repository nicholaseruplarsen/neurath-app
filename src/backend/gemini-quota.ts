import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ChatUsage, QuotaBucket, QuotaReading } from '../shared/agent'

const CODE_ASSIST_API = 'https://daily-cloudcode-pa.googleapis.com/v1internal:'
const AGY_TOKEN = join(homedir(), '.gemini', 'antigravity-cli', 'antigravity-oauth-token')
const FRESH_MS = 60_000
const HISTORY = 60
const KEEP_SAME_MS = 10 * 60_000

type Limits = NonNullable<ChatUsage['limits']>
type QuotaInfo = { remainingFraction?: number; resetTime?: string }
type ModelEntry = { displayName?: string; quotaInfo?: QuotaInfo }
type Store = Record<string, { history: QuotaReading[]; lastReset: QuotaBucket['lastReset'] }>
type RawBucket = { id: string; models: string[]; ids: string[]; gemini: boolean; remaining: number; resetsAt: string | null }


export function groupBuckets(models: Record<string, ModelEntry>): RawBucket[] {
  const groups = new Map<string, { ids: string[]; names: Set<string>; q: QuotaInfo }>()
  for (const [id, m] of Object.entries(models)) {
    const q = m.quotaInfo
    if (!q?.resetTime) continue
    const k = `${q.remainingFraction ?? 0}|${q.resetTime}`
    const g = groups.get(k) ?? { ids: [], names: new Set<string>(), q }
    g.ids.push(id)
    g.names.add(m.displayName || id)
    groups.set(k, g)
  }
  return [...groups.values()]
    .map((g) => {
      const ids = g.ids.sort()
      return { id: ids.join(','), ids, models: [...g.names].sort(), gemini: ids.every((i) => i.startsWith('gemini-')), remaining: g.q.remainingFraction ?? 0, resetsAt: g.q.resetTime ?? null }
    })
    .sort((a, b) => Number(b.gemini) - Number(a.gemini) || a.remaining - b.remaining)
}

export function detectReset(prev: QuotaReading | undefined, next: QuotaReading): QuotaBucket['lastReset'] {
  if (!prev || next.remaining <= prev.remaining + 0.01) return null
  return { at: next.at, from: prev.remaining, to: next.remaining, previousResetsAt: prev.resetsAt }
}

export function addReading(history: QuotaReading[], r: QuotaReading): QuotaReading[] {
  const last = history[history.length - 1]
  const same = last && last.remaining === r.remaining && last.resetsAt === r.resetsAt && Date.parse(r.at) - Date.parse(last.at) < KEEP_SAME_MS
  return same ? history : [...history, r].slice(-HISTORY)
}

export function limitingId(buckets: RawBucket[], model: string): string | null {
  const own = buckets.find((b) => b.ids.includes(model))
  if (own) return own.id
  return buckets.filter((b) => b.gemini).sort((a, b) => a.remaining - b.remaining)[0]?.id ?? null
}

function previousOf(store: Store, b: RawBucket): Store[string] | undefined {
  if (store[b.id]) return store[b.id]
  let best: [number, string] | null = null
  for (const id of Object.keys(store)) {
    const n = id.split(',').filter((x) => b.ids.includes(x)).length
    if (n && (!best || n > best[0])) best = [n, id]
  }
  return best ? store[best[1]] : undefined
}

export function withHistory(raw: RawBucket[], store: Store, model: string, at: string): { buckets: QuotaBucket[]; store: Store } {
  const next: Store = {}
  const lim = limitingId(raw, model)
  const buckets = raw.map((b) => {
    const reading = { at, remaining: b.remaining, resetsAt: b.resetsAt }
    const old = previousOf(store, b) ?? { history: [], lastReset: null }
    const history = addReading(old.history, reading)
    const lastReset = detectReset(old.history[old.history.length - 1], reading) ?? old.lastReset
    next[b.id] = { history, lastReset }
    return { id: b.id, models: b.models, gemini: b.gemini, remaining: b.remaining, resetsAt: b.resetsAt, limiting: b.id === lim, lastReset, history }
  })
  return { buckets, store: next }
}


const storePath = (dir: string) => join(dir, 'gemini-quota.json')
const turnStamp = (dir: string) => join(dir, 'gemini-quota-turn')

function readStore(dir: string): Store {
  try {
    return JSON.parse(readFileSync(storePath(dir), 'utf8'))
  } catch {
    return {}
  }
}

export function markGeminiTurn(dir: string): void {
  try {
    writeFileSync(turnStamp(dir), new Date().toISOString())
  } catch {
  }
}

function lastTurnAt(dir: string): number {
  try {
    return existsSync(turnStamp(dir)) ? statSync(turnStamp(dir)).mtimeMs : 0
  } catch {
    return 0
  }
}

async function post(token: string, method: string, body: unknown): Promise<any> {
  const r = await fetch(CODE_ASSIST_API + method, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'antigravity' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000)
  })
  if (!r.ok) throw new Error(`Google's quota API answered ${r.status} to ${method}`)
  return r.json()
}

let project: string | null = null

async function load(dir: string, model: string): Promise<Limits> {
  const seenAt = new Date().toISOString()
  try {
    const raw = await readFile(AGY_TOKEN, 'utf8').catch(() => null)
    if (!raw) throw new Error('agy isn’t signed in on this machine')
    const t = JSON.parse(raw).token
    if (!t?.access_token) throw new Error('agy’s sign-in token has no access token')
    if (t.expiry && Date.parse(t.expiry) < Date.now()) throw new Error('agy’s sign-in token expired; it renews on agy’s next turn')
    project ??= (await post(t.access_token, 'loadCodeAssist', { metadata: { ideType: 'ANTIGRAVITY' } })).cloudaicompanionProject ?? null
    const listed = await post(t.access_token, 'fetchAvailableModels', project ? { project } : {})
    const raws = groupBuckets(listed.models ?? {})
    if (!raws.some((b) => b.gemini)) throw new Error('Google’s quota API listed no Gemini model')
    const { buckets, store } = withHistory(raws, readStore(dir), model, seenAt)
    try {
      writeFileSync(storePath(dir), JSON.stringify(store))
    } catch {
    }
    const lim = buckets.find((b) => b.limiting)!
    return { session: { utilization: 1 - lim.remaining, resetsAt: lim.resetsAt }, week: null, seenAt, source: 'gemini', buckets }
  } catch (e) {
    return { session: null, week: null, seenAt, source: 'gemini', error: (e as Error).message }
  }
}

const cache = new Map<string, { at: number; limits: Limits }>()
const pending = new Map<string, Promise<Limits>>()

export async function geminiLimits(dir: string, model: string, maxAgeMs = FRESH_MS, wait = false): Promise<Limits> {
  const hit = cache.get(model)
  if (hit && Date.now() - hit.at < maxAgeMs && hit.at >= lastTurnAt(dir)) return hit.limits
  let p = pending.get(model)
  if (!p) {
    p = load(dir, model)
      .then((limits) => (cache.set(model, { at: Date.now(), limits }), limits))
      .finally(() => pending.delete(model))
    pending.set(model, p)
  }
  return hit && !wait ? hit.limits : p
}


const ctxPath = (dir: string) => join(dir, 'neon-context.json')

export function noteNeonContext(dir: string, chat: string, u: Record<string, any>): void {
  if (typeof u.used !== 'number') return
  try {
    const all = existsSync(ctxPath(dir)) ? JSON.parse(readFileSync(ctxPath(dir), 'utf8')) : {}
    all[chat] = { used: u.used, window: typeof u.size === 'number' ? u.size : null }
    writeFileSync(ctxPath(dir), JSON.stringify(all))
  } catch {
  }
}

export function neonContext(dir: string, chat: string | null): { used: number; window: number | null } | null {
  if (!chat) return null
  try {
    return JSON.parse(readFileSync(ctxPath(dir), 'utf8'))[chat] ?? null
  } catch {
    return null
  }
}
