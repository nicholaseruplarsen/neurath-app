import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

interface Billing { key: string; enabled: boolean; workspaceId?: string; capUsd?: number | null }
const file = (dir: string) => join(dir, 'claude-billing.json')

function read(dir: string): Billing {
  try {
    const value = JSON.parse(readFileSync(file(dir), 'utf8'))
    if (typeof value.key !== 'string' || typeof value.enabled !== 'boolean') throw new Error('Invalid billing settings')
    if (value.workspaceId !== undefined && (typeof value.workspaceId !== 'string' || (value.workspaceId && !/^[A-Za-z0-9_-]{1,128}$/.test(value.workspaceId)))) throw new Error('Invalid workspace ID')
    return value
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { key: '', enabled: false }
    throw new Error('Could not read Claude API fallback settings. Save the key again in Settings → Agents.')
  }
}

export function claudeBillingView(dir: string): { configured: boolean; enabled: boolean; workspaceId: string; capUsd: number | null } {
  const value = read(dir)
  return { configured: !!value.key, enabled: value.enabled, workspaceId: value.workspaceId ?? '', capUsd: value.capUsd ?? null }
}

export function setClaudeBilling(dir: string, patch: { key?: string; enabled?: boolean; workspaceId?: string; capUsd?: number | null }): ReturnType<typeof claudeBillingView> {
  let value: Billing
  try { value = read(dir) } catch (e) {
    if (typeof patch.key !== 'string' || !patch.key.trim()) throw e
    value = { key: '', enabled: false }
  }
  if (patch.key !== undefined) {
    if (typeof patch.key !== 'string' || (patch.key.trim() && !/^sk-ant-[A-Za-z0-9_-]+$/.test(patch.key.trim()))) throw new Error('Paste an Anthropic API key beginning with sk-ant-.')
    value.key = patch.key.trim()
    if (!value.key) value.enabled = false
  }
  if (patch.enabled !== undefined) {
    if (typeof patch.enabled !== 'boolean') throw new Error('API fallback must be on or off.')
    if (patch.enabled && !value.key) throw new Error('Save an Anthropic API key first.')
    value.enabled = patch.enabled
  }
  if (patch.workspaceId !== undefined) {
    if (typeof patch.workspaceId !== 'string' || (patch.workspaceId.trim() && !/^[A-Za-z0-9_-]{1,128}$/.test(patch.workspaceId.trim()))) throw new Error('Paste the workspace ID from the Claude Console, without spaces or a URL.')
    value.workspaceId = patch.workspaceId.trim()
  }
  if (patch.capUsd !== undefined) {
    if (patch.capUsd !== null && !(typeof patch.capUsd === 'number' && Number.isFinite(patch.capUsd) && patch.capUsd > 0)) throw new Error('The spend cap must be a dollar amount above 0, or empty for none.')
    value.capUsd = patch.capUsd
  }
  mkdirSync(dir, { recursive: true })
  const tmp = `${file(dir)}.${randomUUID()}.tmp`
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 })
  renameSync(tmp, file(dir))
  return claudeBillingView(dir)
}

export function claudeFallbackKey(dir: string): string | null {
  const value = read(dir)
  return value.enabled && value.key ? value.key : null
}

export function subscriptionExhausted(error: string): boolean {
  return /(?:you(?:'|’)?ve|you have) (?:hit|reached) your (?:(?:usage|weekly|daily|session|subscription|5-hour|opus|sonnet) )?limit|(?:usage|weekly|daily|session|subscription) limit (?:reached|exceeded)|out of (?:extra usage|usage|credits)|extra usage (?:limit|balance).*(?:reached|exhausted)/i.test(error)
}

export function fallbackEnvironment(key: string, workspaceId = ''): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ANTHROPIC_API_KEY: key }
  for (const name of ['ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'ANTHROPIC_BASE_URL']) delete env[name]
  if (workspaceId) {
    const headers = (env.ANTHROPIC_CUSTOM_HEADERS ?? '').split('\n').filter((line) => !/^\s*anthropic-workspace-id\s*:/i.test(line) && line.trim())
    env.ANTHROPIC_CUSTOM_HEADERS = [...headers, `anthropic-workspace-id: ${workspaceId}`].join('\n')
  }
  return env
}

interface ApiAccount { since: string; resetAt: string; resetText: string; noticed: string[] }
const modeFile = (dir: string) => join(dir, 'api-mode.json')
const spendFile = (dir: string) => join(dir, 'api-spend.jsonl')
const PROBE_MS = 60 * 60_000

function readMode(dir: string): Record<string, ApiAccount> {
  try {
    const value = JSON.parse(readFileSync(modeFile(dir), 'utf8'))
    return value && typeof value === 'object' ? value : {}
  } catch {
    return {}
  }
}

function writeMode(dir: string, value: Record<string, ApiAccount>): void {
  mkdirSync(dir, { recursive: true })
  const tmp = `${modeFile(dir)}.${randomUUID()}.tmp`
  writeFileSync(tmp, JSON.stringify(value))
  renameSync(tmp, modeFile(dir))
}

function zoneOffset(at: number, zone: string): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(at)).map((p) => [p.type, p.value]))
  return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second) - Math.floor(at / 1000) * 1000
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

export function limitReset(error: string, now = Date.now()): { at: number; text: string } | null {
  const m = /resets\s+(?:([A-Za-z]{3})[a-z]*\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*\(([A-Za-z_]+(?:\/[A-Za-z_+-]+)*)\)/i.exec(error)
  if (!m) return null
  const [, mon, day, h, min, ampm, zone] = m
  try {
    zoneOffset(now, zone)
  } catch {
    return null
  }
  const hour = (+h % 12) + (ampm.toLowerCase() === 'pm' ? 12 : 0)
  const local = new Date(now + zoneOffset(now, zone))
  const at = (y: number, mo: number, d: number) => {
    const guess = Date.UTC(y, mo, d, hour, +(min ?? 0))
    const first = guess - zoneOffset(guess, zone)
    return guess - zoneOffset(first, zone)
  }
  let when: number
  if (mon && MONTHS.includes(mon.toLowerCase())) {
    when = at(local.getUTCFullYear(), MONTHS.indexOf(mon.toLowerCase()), +day!)
    if (when < now - 86_400_000) when = at(local.getUTCFullYear() + 1, MONTHS.indexOf(mon.toLowerCase()), +day!)
  } else {
    when = at(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate())
    if (when <= now) when = at(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1)
  }
  return { at: when, text: m[0].replace(/^resets\s+/i, '') }
}

export function apiMode(dir: string, account: string): ApiAccount | null {
  const all = readMode(dir)
  const a = all[account]
  if (!a) return null
  if (Date.parse(a.resetAt) > Date.now()) return a
  delete all[account]
  writeMode(dir, all)
  return null
}

export function enterApiMode(dir: string, account: string, error: string): ApiAccount {
  const all = readMode(dir)
  const reset = limitReset(error)
  const current = all[account] && Date.parse(all[account].resetAt) > Date.now() ? all[account] : null
  const a: ApiAccount = {
    since: current?.since ?? new Date().toISOString(),
    resetAt: new Date(reset?.at ?? Date.now() + PROBE_MS).toISOString(),
    resetText: reset?.text ?? '',
    noticed: current?.noticed ?? []
  }
  all[account] = a
  writeMode(dir, all)
  return a
}

export function firstNotice(dir: string, account: string, sessionId: string): boolean {
  const all = readMode(dir)
  const a = all[account]
  if (!a) return true
  if (a.noticed.includes(sessionId)) return false
  a.noticed.push(sessionId)
  writeMode(dir, all)
  return true
}

const totalsFile = (dir: string) => join(dir, 'session-cost.json')

export function noteTurnCost(dir: string, account: string, sessionId: string, total: number, api: boolean): void {
  if (!(total >= 0)) return
  let totals: Record<string, number> = {}
  try { totals = JSON.parse(readFileSync(totalsFile(dir), 'utf8')) ?? {} } catch { }
  const prev = totals[sessionId]
  totals[sessionId] = total
  mkdirSync(dir, { recursive: true })
  const tmp = `${totalsFile(dir)}.${randomUUID()}.tmp`
  writeFileSync(tmp, JSON.stringify(totals))
  renameSync(tmp, totalsFile(dir))
  if (!api) return
  const usd = typeof prev !== 'number' ? null : total >= prev ? total - prev : total
  appendFileSync(spendFile(dir), JSON.stringify({ at: new Date().toISOString(), account, sessionId, usd, total }) + '\n')
}

export interface ApiCreditsView { active: boolean; since: string | null; resetAt: string | null; resetText: string; spentUsd: number; turns: number; unpriced: number; capUsd: number | null }

export function apiCreditsView(dir: string): ApiCreditsView {
  const all = readMode(dir)
  const now = Date.now()
  const active = Object.entries(all).filter(([, a]) => Date.parse(a.resetAt) > now)
  let capUsd: number | null = null
  try { capUsd = read(dir).capUsd ?? null } catch { }
  if (!active.length) return { active: false, since: null, resetAt: null, resetText: '', spentUsd: 0, turns: 0, unpriced: 0, capUsd }
  const since = new Map(active.map(([k, a]) => [k, Date.parse(a.since)]))
  let spentUsd = 0
  let turns = 0
  let unpriced = 0
  let lines: string[] = []
  try { lines = readFileSync(spendFile(dir), 'utf8').split('\n') } catch { }
  const legacy = new Map<string, number>()
  for (const line of lines) {
    if (!line) continue
    try {
      const r = JSON.parse(line)
      const from = since.get(r.account)
      if (from === undefined || Date.parse(r.at) < from) continue
      let usd: number | null = typeof r.usd === 'number' ? r.usd : null
      if (!('total' in r) && usd !== null) {
        const prev = legacy.get(r.sessionId)
        legacy.set(r.sessionId, usd)
        usd = prev === undefined ? null : usd >= prev ? usd - prev : usd
      }
      turns++
      if (usd === null) unpriced++
      else spentUsd += usd
    } catch { }
  }
  const first = active.reduce((a, b) => (Date.parse(a[1].since) <= Date.parse(b[1].since) ? a : b))[1]
  const last = active.reduce((a, b) => (Date.parse(a[1].resetAt) >= Date.parse(b[1].resetAt) ? a : b))[1]
  return { active: true, since: first.since, resetAt: last.resetAt, resetText: last.resetText, spentUsd, turns, unpriced, capUsd }
}
