import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const SERVICES: Record<string, string> = {
  runlog: 'http://127.0.0.1:8775/api/addons/platform/',
  mlflow: 'http://127.0.0.1:5057/'
}

export const NEON_TOOLS = [
  {
    name: 'local_api',
    description: 'Call a research service on this machine over HTTP, which your sandboxed shell can’t reach. service "runlog": Runlog’s platform API, path relative to http://127.0.0.1:8775/api/addons/platform/ (e.g. "predict", "resolve"). service "mlflow": the MLflow tracker, path relative to http://127.0.0.1:5057/ (e.g. "api/2.0/mlflow/experiments/search"). Returns the HTTP status and body.',
    inputSchema: {
      type: 'object',
      properties: {
        service: { type: 'string', enum: Object.keys(SERVICES) },
        path: { type: 'string', description: 'Path under the service’s base, with an optional ?query' },
        method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], description: 'Default GET, or POST when body is given' },
        body: { description: 'JSON body (object or array), sent as application/json' }
      },
      required: ['service', 'path']
    }
  },
  {
    name: 'compute',
    description: 'Run the compute CLI (jobs on gpu-server for free, else rented boxes within the paid caps) outside your sandbox, which has no network. args are its words without "compute", e.g. ["docs"], ["status"], ["run", "--help"], ["logs", "<job>"]. Runs in your working folder unless cwd is given; returns exit code, stdout and stderr.',
    inputSchema: {
      type: 'object',
      properties: {
        args: { type: 'array', items: { type: 'string' } },
        cwd: { type: 'string', description: 'Absolute folder to run it in (for run/push of a local dir)' },
        timeout_sec: { type: 'number', description: 'Default 300, at most 1800' }
      },
      required: ['args']
    }
  }
]

const clip = (s: string, n = 100_000) => (s.length > n ? `${s.slice(0, n)}… [${s.length - n} more characters]` : s)

export function serviceUrl(service: string, path: string): string {
  const base = SERVICES[service]
  if (!base) throw new Error(`Unknown service ${service}; one of ${Object.keys(SERVICES).join(', ')}`)
  const rel = path.replace(/^\/+/, '')
  if (/(^|[/\\])\.\.([/\\?#]|$)|%2e|%2f|%5c|\\/i.test(rel)) throw new Error('The path may not leave the service’s base')
  const url = new URL(rel, base)
  if (!url.href.startsWith(base)) throw new Error('The path may not leave the service’s base')
  return url.href
}

async function localApi(a: Record<string, unknown>): Promise<unknown> {
  const url = serviceUrl(String(a.service ?? ''), String(a.path ?? ''))
  const hasBody = a.body !== undefined && a.body !== null
  const method = typeof a.method === 'string' ? a.method.toUpperCase() : hasBody ? 'POST' : 'GET'
  const res = await fetch(url, {
    method,
    headers: hasBody ? { 'content-type': 'application/json' } : {},
    body: hasBody ? JSON.stringify(a.body) : undefined,
    signal: AbortSignal.timeout(120_000)
  })
  const text = await res.text()
  let body: unknown = clip(text)
  try {
    body = JSON.parse(text)
  } catch {
  }
  return { status: res.status, ok: res.ok, url, body }
}

export function computeBin(env: NodeJS.ProcessEnv = process.env): string {
  if (env.HARNESS_COMPUTE_BIN) return env.HARNESS_COMPUTE_BIN
  const local = join(homedir(), '.local', 'bin', 'compute')
  return existsSync(local) ? local : 'compute'
}

function compute(a: Record<string, unknown>): Promise<unknown> {
  if (!Array.isArray(a.args) || a.args.some((x) => typeof x !== 'string')) throw new Error('args must be an array of strings')
  const cwd = typeof a.cwd === 'string' && a.cwd.trim() ? a.cwd : process.env.HARNESS_CHAT_CWD || process.cwd()
  const timeout = Math.min(1800, Math.max(5, Number(a.timeout_sec) || 300)) * 1000
  return new Promise((resolve) => {
    execFile(computeBin(), a.args as string[], { cwd, timeout, maxBuffer: 20 * 1024 * 1024, env: process.env }, (err, stdout, stderr) => {
      const code = err ? ((err as { code?: unknown }).code ?? null) : 0
      resolve({ exit: typeof code === 'number' ? code : null, ...(err && typeof code !== 'number' ? { error: err.message } : {}), stdout: clip(String(stdout)), stderr: clip(String(stderr), 20_000) })
    })
  })
}

export function callNeonTool(name: string, a: Record<string, unknown>): Promise<unknown> | undefined {
  if (name === 'local_api') return localApi(a)
  if (name === 'compute') return compute(a)
  return undefined
}
