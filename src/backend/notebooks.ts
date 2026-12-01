import { execFile } from 'node:child_process'
import { crossHostRead, forgetCrossHost, onOtherHost } from './cross-host'
import {
  NOTEBOOK_PROJECTS,
  NOTEBOOK_TOKEN_FILE,
  NOTEBOOK_VENV,
  notebookPath,
  type NotebookList,
  type NotebookOpen,
  type NotebookProject,
  type NotebookSession,
  type NotebookStatus
} from '../shared/notebooks'
import { NOTEBOOK_HOST_PY } from './notebooks-host'
import { Tunnel } from './platform'

const HOST = process.env.HARNESS_NOTEBOOK_SSH ?? process.env.HARNESS_PLATFORM_SSH ?? (process.platform === 'darwin' ? 'devbox' : '')
const onDevbox = () => !HOST && process.platform === 'linux'

const said = (s: string) => {
  try {
    return JSON.parse(s.trim().split('\n').pop() ?? '') as { error?: string }
  } catch {
    return null
  }
}

function local(req: string, timeoutMs: number): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = execFile('python3', ['-I', '-', req], { timeout: timeoutMs, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout)
      reject(new Error(said(stdout)?.error ?? said(stderr)?.error ?? (stderr.trim().split('\n').pop() || err.message)))
    })
    child.stdin?.end(NOTEBOOK_HOST_PY)
  })
}

async function host<T>(cmd: string, extra: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<T> {
  const req = Buffer.from(JSON.stringify({ cmd, venv: NOTEBOOK_VENV, token: NOTEBOOK_TOKEN_FILE, projects: NOTEBOOK_PROJECTS, ...extra })).toString('base64')
  let stdout: string
  try {
    stdout = HOST ? String(await onOtherHost(HOST, `python3 -I - ${req}`, { timeout: timeoutMs, input: NOTEBOOK_HOST_PY })) : await local(req, timeoutMs)
  } catch (e) {
    const why = (e as Error).message
    const answer = said(why.replace(/^ssh [^:]+: /, ''))
    throw new Error(answer?.error ?? (HOST && /ssh|Connection|resolve|timed out/i.test(why) ? `can’t reach ${HOST} over ssh: ${why}` : why))
  }
  const out = said(stdout)
  if (!out) throw new Error(`${HOST || 'the notebook host'} gave no answer to ${cmd}`)
  if (out.error) throw new Error(out.error)
  return out as T
}

type HostStatus = Omit<NotebookStatus, 'tunnel' | 'tunnelError'>
type Overview = { status: HostStatus; list: NotebookList }
const OVERVIEW = 'notebooks.overview'
const OVERVIEW_TTL_MS = 20_000
const ENSURE_EVERY_MS = 60_000

const projectOf = (p: unknown): NotebookProject => {
  const id = String(p ?? '').trim().toLowerCase()
  const found = NOTEBOOK_PROJECTS.find((x) => x.id === id)
  if (!found) throw new Error(`project is one of ${NOTEBOOK_PROJECTS.map((x) => x.id).join(', ')}`)
  return found.id
}

export class Notebooks {
  private readonly tunnel = new Tunnel(NOTEBOOK_PROJECTS.map((p) => String(p.port)))
  private token: string | null = null
  private timer: NodeJS.Timeout | null = null

  private ensuredAt = 0

  constructor() {
    if (onDevbox()) {
      this.timer = setInterval(() => void this.ensure().catch(() => undefined), ENSURE_EVERY_MS)
      this.timer.unref()
    }
  }

  private withTunnel(s: HostStatus): NotebookStatus {
    if (HOST && s.servers.some((x) => x.up)) void this.tunnel.open()
    return { ...s, tunnel: this.tunnel.host ? HOST : null, tunnelError: this.tunnel.error() }
  }

  private overview(): Promise<Overview> {
    return crossHostRead<Overview>(OVERVIEW, OVERVIEW_TTL_MS, () => host<Overview>('overview'))
  }

  async status(): Promise<NotebookStatus> {
    const { status } = await this.overview()
    const startable = status.ok && status.servers.some((x) => !x.up && !/isn't (installed|on devbox)/.test(x.error ?? ''))
    if (startable && Date.now() - this.ensuredAt > ENSURE_EVERY_MS) void this.ensure().catch(() => undefined)
    return this.withTunnel(status)
  }

  async ensure(): Promise<NotebookStatus> {
    this.ensuredAt = Date.now()
    const s = await host<HostStatus>('ensure', {}, 40_000)
    forgetCrossHost(OVERVIEW)
    return this.withTunnel(s)
  }

  reconnect(): Promise<NotebookStatus> {
    this.tunnel.close()
    return this.ensure()
  }

  theme(css: unknown, dark: unknown): Promise<{ changed: boolean; css: string }> {
    return host<{ changed: boolean; css: string }>('theme', { css: String(css ?? ''), dark: !!dark })
  }

  async list(): Promise<NotebookList> {
    return (await this.overview()).list
  }

  sessions(): Promise<{ sessions: NotebookSession[] }> {
    return host<{ sessions: NotebookSession[] }>('sessions', {}, 60_000)
  }

  async create(project: unknown, name: unknown): Promise<{ project: NotebookProject; name: string; path: string }> {
    const made = await host<{ project: NotebookProject; name: string; path: string }>('create', { project: projectOf(project), name: String(name ?? '') })
    forgetCrossHost(OVERVIEW)
    return made
  }

  async rename(project: unknown, from: unknown, to: unknown): Promise<{ project: NotebookProject; name: string; path: string }> {
    const moved = await host<{ project: NotebookProject; name: string; path: string }>('rename', { project: projectOf(project), from: String(from ?? ''), to: String(to ?? '') })
    forgetCrossHost(OVERVIEW)
    return moved
  }

  async open(project: unknown, name: unknown): Promise<NotebookOpen> {
    const id = projectOf(project)
    const file = notebookPath(id, String(name ?? '').trim())
    if (!/^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9_./-]*\.py$/.test(file)) throw new Error('name is a notebook’s path in its project (notebooks.list names them), e.g. notebooks/explore.py, or a bare name in its notebooks folder')
    const known = await this.status()
    const s = known.servers.find((x) => x.project === id)?.up ? known : await this.ensure()
    const server = s.servers.find((x) => x.project === id)
    if (!s.ok) throw new Error(s.error ?? 'marimo isn’t ready on devbox')
    if (!server?.up) throw new Error(`${server?.label ?? id}’s marimo server on devbox didn’t start${server?.error ? `: ${server.error}` : ''} (log: ${server?.log ?? '?'})`)
    await this.tunnel.open()
    this.token ??= (await host<{ token: string }>('token')).token
    const q = new URLSearchParams({ file, access_token: this.token })
    return { url: `http://127.0.0.1:${server.port}/?${q}`, project: id, name: file }
  }
}
