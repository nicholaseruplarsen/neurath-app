import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_APP_SETTINGS, type AppSettings } from '../shared/settings'

const DOMAIN = 'neurath.text-input'

function file(): string {
  return join(process.env.HARNESS_AGENT_DIR || join(homedir(), '.neurath', 'agent'), 'app-settings.json')
}

const validWindow = (v: unknown): v is number => v === 0 || (Number.isInteger(v) && (v as number) >= 100_000 && (v as number) <= 1_000_000)

const validIdle = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 120

let lastGood: AppSettings | null = null

function readStrict(): AppSettings {
  const f = file()
  let text: string
  try {
    text = readFileSync(f, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { ...DEFAULT_APP_SETTINGS }
    throw e
  }
  let s: unknown
  try {
    s = JSON.parse(text)
  } catch (e) {
    throw new Error(`${f} doesn’t parse (${(e as Error).message}); fix it or restore it before settings can change`)
  }
  if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error(`${f} isn’t a settings object; fix it or restore it before settings can change`)
  const o = s as Record<string, unknown>
  const out = { ...DEFAULT_APP_SETTINGS }
  for (const k of ['autocorrect', 'predictions', 'banners', 'phonePush', 'sharedRuntime', 'claudeAcp', 'claudeAcpTasks'] as const) if (typeof o[k] === 'boolean') out[k] = o[k]
  if (o.agentPriority === 'normal' || o.agentPriority === 'utility') out.agentPriority = o.agentPriority
  if (validWindow(o.autoCompactWindow)) out.autoCompactWindow = o.autoCompactWindow
  if (validWindow(o.longLivedCompactWindow)) out.longLivedCompactWindow = o.longLivedCompactWindow
  if (validIdle(o.agentIdleMinutes)) out.agentIdleMinutes = o.agentIdleMinutes
  lastGood = out
  return { ...out }
}

export function appSettingsError(): string | null {
  try {
    readStrict()
    return null
  } catch (e) {
    return (e as Error).message
  }
}

export function readAppSettings(): AppSettings {
  try {
    return readStrict()
  } catch {
    return { ...(lastGood ?? DEFAULT_APP_SETTINGS) }
  }
}

export const idleSleepMs = (): number => readAppSettings().agentIdleMinutes * 60_000

export function writeAppSettings(patch: Partial<AppSettings>): AppSettings {
  const next = readStrict()
  for (const [k, v] of Object.entries(patch) as [keyof AppSettings, unknown][]) {
    if (!(k in DEFAULT_APP_SETTINGS)) throw new Error(`No setting called ${k}`)
    if (typeof v !== typeof DEFAULT_APP_SETTINGS[k] || (k === 'agentPriority' && v !== 'utility' && v !== 'normal') || ((k === 'autoCompactWindow' || k === 'longLivedCompactWindow') && !validWindow(v)) || (k === 'agentIdleMinutes' && !validIdle(v))) throw new Error(`${k} can’t be ${JSON.stringify(v)}`)
    ;(next as unknown as Record<string, unknown>)[k] = v
  }
  const f = file()
  if (!existsSync(join(f, '..'))) mkdirSync(join(f, '..'), { recursive: true })
  const tmp = `${f}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(next, null, 2))
  renameSync(tmp, f)
  if ('autocorrect' in patch || 'predictions' in patch) void syncNativeFlags(next)
  return next
}

export async function syncNativeFlags(s: AppSettings = readAppSettings()): Promise<void> {
  if (process.platform !== 'darwin') return
  const write = (key: string, on: boolean) =>
    new Promise<void>((done) => execFile('defaults', ['write', DOMAIN, key, '-bool', on ? 'YES' : 'NO'], { timeout: 5000 }, () => done()))
  await write('Autocorrect', s.autocorrect)
  await write('Predictions', s.predictions)
}

export function nativeFlagsLive(): Promise<boolean> {
  if (process.platform !== 'darwin') return Promise.resolve(false)
  return new Promise((done) =>
    execFile('defaults', ['read', DOMAIN, 'PatchPid'], { timeout: 5000 }, (err, out) => {
      const pid = Number(out?.trim())
      if (err || !pid) return done(false)
      try {
        process.kill(pid, 0)
        done(true)
      } catch {
        done(false)
      }
    })
  )
}
