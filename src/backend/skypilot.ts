import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import type { SkyActionResult, SkyCluster, SkyInfra, SkyJob, SkyLaunch, SkyView, SkyVolume } from '../shared/skypilot'

const NOT_FOUND = Symbol('not found')

function skyCommand(): string {
  return process.env.HARNESS_SKY || 'sky'
}

function run(args: string[], timeoutMs: number): Promise<string> {
  const PATH = [process.env.PATH, join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(delimiter)
  return new Promise((resolve, reject) => {
    execFile(skyCommand(), args, { timeout: timeoutMs, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, PATH }, windowsHide: true }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout)
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return reject(NOT_FOUND)
      const said = (stderr || '').trim().split('\n').filter(Boolean).pop()
      reject(new Error((err as { killed?: boolean }).killed ? `sky ${args.join(' ')} gave no answer within ${timeoutMs / 1000} s` : said || err.message))
    })
  })
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null)

const when = (v: unknown): string | null => {
  const t = num(v)
  if (t === null || t <= 0) return null
  return new Date(t > 1e12 ? t : t * 1000).toISOString()
}

const status = (v: unknown): string => (str(v) ?? 'UNKNOWN').split('.').pop()!.toUpperCase()

const place = (o: any): string | null => str(o.infra) ?? ([str(o.cloud), str(o.region)].filter(Boolean).join(' · ') || null)

function toCluster(c: any): SkyCluster {
  const autostop = num(c.autostop)
  return {
    name: str(c.name) ?? str(c.cluster_name) ?? '(unnamed)',
    status: status(c.status),
    resources: str(c.resources_str_full) ?? str(c.resources_str) ?? str(c.resources),
    where: place(c),
    cloud: str(c.cloud),
    accelerators: str(c.accelerators),
    cpus: str(c.cpus) ?? (num(c.cpus) !== null ? String(num(c.cpus)) : null),
    memory: str(c.memory) ?? (num(c.memory) !== null ? String(num(c.memory)) : null),
    nodes: num(c.nodes) ?? 1,
    launchedAt: when(c.launched_at),
    autostopMinutes: autostop !== null && autostop >= 0 ? autostop : null,
    autodown: c.to_down === true,
    user: str(c.user_name)
  }
}

function toJob(j: any): SkyJob {
  return {
    id: num(j.job_id) ?? num(j.id) ?? 0,
    name: str(j.job_name) ?? str(j.name) ?? str(j.task_name),
    status: status(j.status),
    resources: str(j.cluster_resources) ?? str(j.resources),
    where: place(j),
    cloud: str(j.cloud),
    user: str(j.user_name),
    submittedAt: when(j.submitted_at),
    durationSeconds: num(j.job_duration),
    recoveries: num(j.recovery_count) ?? 0
  }
}

function toInfra(data: unknown): SkyInfra[] {
  const by = new Map<string, Set<string>>()
  for (const clouds of Object.values((data ?? {}) as Record<string, unknown>)) {
    if (!clouds || typeof clouds !== 'object') continue
    for (const [name, caps] of Object.entries(clouds as Record<string, unknown>)) {
      const set = by.get(name) ?? new Set<string>()
      for (const c of Array.isArray(caps) ? caps : []) if (typeof c === 'string') set.add(c)
      by.set(name, set)
    }
  }
  return [...by].map(([name, caps]) => ({ name, capabilities: [...caps] })).sort((a, b) => a.name.localeCompare(b.name))
}

function toVolume(v: any): SkyVolume {
  const size = str(v.size) ?? (num(v.size) !== null ? String(num(v.size)) : null)
  return { name: str(v.name) ?? '(unnamed)', type: str(v.type), where: place(v), size: size && /^\d+$/.test(size) ? `${size} GB` : size, status: v.status == null ? null : status(v.status) }
}

const NAME = /^[a-z]([a-z0-9-]{0,38}[a-z0-9])?$/
const GPUS = /^[A-Za-z0-9_.-]+(:\d+)?$/
const INFRA = /^[a-z0-9]+(\/[A-Za-z0-9_.*-]+){0,2}$/

const why = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const OFFLINE = Symbol('offline')

function endpoint(): string {
  const env = process.env.SKYPILOT_API_SERVER_ENDPOINT?.trim()
  if (env) return env.replace(/\/+$/, '')
  try {
    const m = readFileSync(join(homedir(), '.sky', 'config.yaml'), 'utf8').match(/^api_server:\s*\n(?:[ \t]+.*\n)*?[ \t]+endpoint:\s*['"]?([^'"\s#]+)/m)
    if (m) return m[1].replace(/\/+$/, '')
  } catch {}
  return 'http://127.0.0.1:46580'
}

function envVars(): Record<string, string> {
  const vars: Record<string, string> = {}
  try {
    vars.SKYPILOT_USER_ID = readFileSync(join(homedir(), '.sky', 'user_hash'), 'utf8').trim()
  } catch {}
  try {
    vars.SKYPILOT_USER = userInfo().username
  } catch {}
  return vars
}

function installed(): boolean {
  const cmd = skyCommand()
  if (cmd.includes('/')) return existsSync(cmd)
  return [process.env.PATH, join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']
    .filter(Boolean)
    .join(delimiter)
    .split(delimiter)
    .some((d) => existsSync(join(d, cmd)))
}

async function ask(method: 'GET' | 'POST', path: string, body: object | null, timeoutMs: number): Promise<any> {
  const base = endpoint()
  const signal = AbortSignal.timeout(timeoutMs)
  let res: Response
  try {
    res = await fetch(base + path, { method, signal, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify({ env_vars: envVars(), ...body }) : undefined })
  } catch (e) {
    if (signal.aborted) throw new Error(`SkyPilot's API server gave no answer within ${timeoutMs / 1000} s`)
    throw OFFLINE
  }
  const id = res.headers.get('x-skypilot-request-id')
  await res.arrayBuffer().catch(() => undefined)
  if (!res.ok || !id) throw new Error(`SkyPilot's API server answered ${path} with ${res.status}`)
  let got: Response
  try {
    got = await fetch(`${base}/api/get?request_id=${encodeURIComponent(id)}`, { signal })
  } catch {
    if (signal.aborted) throw new Error(`SkyPilot's API server gave no answer within ${timeoutMs / 1000} s`)
    throw OFFLINE
  }
  const data: any = await got.json().catch(() => null)
  const record = data?.detail && typeof data.detail === 'object' ? data.detail : data
  if (got.ok && record?.status === 'SUCCEEDED') return typeof record.return_value === 'string' ? JSON.parse(record.return_value) : record.return_value
  let message = typeof data?.detail === 'string' ? data.detail : `SkyPilot's ${path.slice(1)} request ${String(record?.status ?? got.status).toLowerCase()}`
  try {
    const err = JSON.parse(record.error)
    if (typeof err?.message === 'string' && err.message) message = err.message
  } catch {}
  throw new Error(message)
}

const SAVED = () => process.env.HARNESS_SKYPILOT_FILE || join(homedir(), '.neurath', 'skypilot.json')

function readSaved(): SkyView | null {
  try {
    const v = JSON.parse(readFileSync(SAVED(), 'utf8'))
    return v && v.state === 'ok' ? (v as SkyView) : null
  } catch {
    return null
  }
}

function writeSaved(v: SkyView): void {
  try {
    const path = SAVED()
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path + '.tmp', JSON.stringify(v))
    renameSync(path + '.tmp', path)
  } catch {}
}

export class SkyPilot {
  private cached: { at: number; value: SkyView } | null = null
  private pending: Promise<SkyView> | null = null
  private version: { command: string; value: string | null } | null = null
  private jobs: { at: number; jobs: SkyJob[]; error: string | null } | null = null
  private infra: { at: number; list: SkyInfra[]; error: string | null } | null = null
  private volumes: { at: number; list: SkyVolume[]; error: string | null } | null = null

  launch(spec: SkyLaunch): Promise<SkyActionResult> {
    const bad = this.check(spec)
    if (bad) return Promise.resolve({ ok: false, output: bad })
    const idle = Math.round(Number(spec.idleMinutes ?? 0))
    const args = ['launch', '-y', '--async', '-c', spec.name.trim()]
    if (spec.gpus.trim()) args.push('--gpus', spec.gpus.trim())
    if (spec.infra.trim()) args.push('--infra', spec.infra.trim())
    if (idle > 0) args.push('-i', String(idle), '--down')
    return this.act(args)
  }

  launchJob(spec: SkyLaunch): Promise<SkyActionResult> {
    const bad = this.check(spec)
    if (bad) return Promise.resolve({ ok: false, output: bad })
    const command = (spec.command ?? '').trim()
    if (!command) return Promise.resolve({ ok: false, output: 'A job needs a command to run.' })
    const args = ['jobs', 'launch', '-y', '--async', '-n', spec.name.trim()]
    if (spec.gpus.trim()) args.push('--gpus', spec.gpus.trim())
    if (spec.infra.trim()) args.push('--infra', spec.infra.trim())
    return this.act([...args, '--', command])
  }

  down(name: string): Promise<SkyActionResult> {
    if (!this.cached || this.cached.value.state !== 'ok' || !this.cached.value.clusters.some((c) => c.name === name)) return Promise.resolve({ ok: false, output: `No cluster named ${name} here.` })
    return this.act(['down', '-y', '--async', name])
  }

  cancelJob(id: number): Promise<SkyActionResult> {
    if (!Number.isInteger(id) || id <= 0) return Promise.resolve({ ok: false, output: 'No such job.' })
    return this.act(['jobs', 'cancel', '-y', String(id)])
  }

  private check(spec: SkyLaunch): string | null {
    if (!spec || typeof spec.name !== 'string' || !NAME.test(spec.name.trim())) return 'The name must be lower-case letters, digits and dashes, starting with a letter.'
    if (typeof spec.gpus !== 'string' || (spec.gpus.trim() && !GPUS.test(spec.gpus.trim()))) return 'GPUs are written as a model and a count, like RTX4090:1.'
    if (typeof spec.infra !== 'string' || (spec.infra.trim() && !INFRA.test(spec.infra.trim()))) return 'Infra is a cloud name like vast or runpod.'
    return null
  }

  private async act(args: string[]): Promise<SkyActionResult> {
    try {
      const out = await run(args, 120_000)
      return { ok: true, output: out.trim().split('\n').filter(Boolean).slice(-3).join('\n') }
    } catch (e) {
      return { ok: false, output: e === NOT_FOUND ? `${skyCommand()} is not installed here.` : why(e) }
    } finally {
      this.cached = null
      this.jobs = null
    }
  }

  private saved: SkyView | null | undefined

  last(): SkyView | null {
    if (this.cached) return this.cached.value
    if (this.saved === undefined) this.saved = readSaved()
    return this.saved
  }

  view(): Promise<SkyView> {
    if (this.pending) return this.pending
    if (this.cached && Date.now() - this.cached.at < 8_000) return Promise.resolve(this.cached.value)
    this.pending = this.read()
      .then((value) => {
        this.cached = { at: Date.now(), value }
        if (value.state === 'ok' && !value.offline) {
          const { at: _a, ...now } = value
          const before = this.saved && this.saved.state === 'ok' ? (({ at: _b, ...rest }) => rest)(this.saved) : null
          if (JSON.stringify(now) !== JSON.stringify(before)) writeSaved(value)
          this.saved = value
        }
        return value
      })
      .finally(() => {
        this.pending = null
      })
    return this.pending
  }

  private async read(): Promise<SkyView> {
    const command = skyCommand()
    try {
      if (this.version?.command !== command) {
        const health = await fetch(endpoint() + '/api/health', { signal: AbortSignal.timeout(5_000) }).then((r) => r.json(), () => { throw OFFLINE })
        this.version = { command, value: str(health?.version) }
      }
      const [clusters] = await Promise.all([
        ask('POST', '/status', { all_users: true, include_credentials: false, include_handle: false }, 60_000).then(
          (list) => ({ list: (Array.isArray(list) ? list : []).filter((r: unknown) => r && typeof r === 'object').map(toCluster), error: null as string | null }),
          (e) => {
            if (e === OFFLINE) throw e
            return { list: [] as SkyCluster[], error: why(e) }
          }
        ),
        this.refreshJobs(),
        this.refreshInfra(),
        this.refreshVolumes()
      ])
      return {
        state: 'ok',
        command,
        version: this.version.value,
        clusters: clusters.list,
        clustersError: clusters.error,
        jobs: this.jobs?.jobs ?? [],
        jobsError: this.jobs?.error ?? null,
        infra: this.infra?.list ?? [],
        infraError: this.infra?.error ?? null,
        volumes: this.volumes?.list ?? [],
        volumesError: this.volumes?.error ?? null,
        offline: null,
        at: new Date().toISOString()
      }
    } catch (e) {
      if (e !== OFFLINE) throw e
      this.version = null
      if (!installed()) return { state: 'not-installed', command }
      const offline = `SkyPilot's API server (${endpoint()}) isn't running. Neurath doesn't start it just to look; any sky command, or Start below, does.`
      const last = this.last()
      return last && last.state === 'ok' ? { ...last, offline } : { state: 'offline', command, message: offline }
    }
  }

  async upClusters(): Promise<string[] | null> {
    try {
      const list = await ask('POST', '/status', { all_users: false, include_credentials: false, include_handle: false }, 30_000)
      return (Array.isArray(list) ? list : []).filter((c: any) => c && status(c.status) === 'UP').map((c: any) => str(c.name) ?? str(c.cluster_name)).filter((x: string | null): x is string => !!x)
    } catch {
      return null
    }
  }

  startServer(): Promise<SkyActionResult> {
    return this.act(['api', 'start'])
  }

  private async refreshInfra(): Promise<void> {
    if (this.infra && Date.now() - this.infra.at < 5 * 60_000) return
    try {
      this.infra = { at: Date.now(), list: toInfra(await ask('POST', '/check', {}, 120_000)), error: null }
    } catch (e) {
      if (e === OFFLINE) throw e
      this.infra = { at: Date.now(), list: this.infra?.list ?? [], error: why(e) }
    }
  }

  private async refreshVolumes(): Promise<void> {
    if (this.volumes && Date.now() - this.volumes.at < 60_000) return
    try {
      const list = await ask('GET', '/volumes', null, 60_000)
      this.volumes = { at: Date.now(), list: (Array.isArray(list) ? list : []).filter((r: unknown) => r && typeof r === 'object').map(toVolume), error: null }
    } catch (e) {
      if (e === OFFLINE) throw e
      this.volumes = { at: Date.now(), list: this.volumes?.list ?? [], error: why(e) }
    }
  }

  private async refreshJobs(): Promise<void> {
    if (this.jobs && Date.now() - this.jobs.at < 30_000) return
    try {
      const out = await ask('POST', '/jobs/queue/v2', { all_users: true, skip_finished: false, refresh: false }, 60_000)
      const list = Array.isArray(out) && Array.isArray(out[0]) ? out[0] : Array.isArray(out) ? out : Array.isArray(out?.jobs) ? out.jobs : []
      this.jobs = { at: Date.now(), jobs: list.filter((r: unknown) => r && typeof r === 'object').map(toJob), error: null }
    } catch (e) {
      if (e === OFFLINE) throw e
      const none = /No in-progress managed jobs/i.test(why(e))
      this.jobs = { at: Date.now(), jobs: none ? [] : (this.jobs?.jobs ?? []), error: none ? null : why(e) }
    }
  }
}
