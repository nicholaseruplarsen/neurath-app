import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { BoardConfig } from '../shared/compute'
import { crossHostRead, onOtherHost } from './cross-host'
import { validHost } from './hosts'

const PATHS: Record<string, number> = {
  fleet: 10_000,
  best: 60_000,
  latest: 60_000,
  history: 60_000,
  runs: 60_000,
  workloads: 5 * 60_000,
  benchmarks: 5 * 60_000,
  own: 5 * 60_000
}

function readBoardConfig(): BoardConfig {
  const path = process.env.HARNESS_COMPUTE_FILE || join(homedir(), '.neurath', 'compute.json')
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return { configPath: path, board: null, ssh: null, error: null }
  }
  try {
    const raw = JSON.parse(text) as { board?: unknown; ssh?: unknown }
    const board = typeof raw.board === 'string' && /^https?:\/\/\S+$/.test(raw.board.trim()) ? raw.board.trim().replace(/\/+$/, '') : null
    const ssh = typeof raw.ssh === 'string' && raw.ssh.trim() ? raw.ssh.trim() : null
    return { configPath: path, board, ssh, error: board ? null : `${path} has no "board" URL, like "http://localhost:8787"` }
  } catch (e) {
    return { configPath: path, board: null, ssh: null, error: `${path} is not valid JSON: ${e instanceof Error ? e.message : e}` }
  }
}

const shellQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

export function viaSsh(dest: string, url: string): Promise<string> {
  if (!validHost(dest)) return Promise.reject(new Error(`"ssh" in compute.json is ${dest}; give an ssh alias from ~/.ssh/config, like "devbox"`))
  return onOtherHost(dest, `curl -sS --max-time 20 ${shellQuote(url)}`, { timeout: 30_000 }).then(
    (out) => out.toString('utf8'),
    (e: Error) => Promise.reject(/timed out|SIGTERM|killed/i.test(e.message) ? new Error(`ssh ${dest} gave no answer within 30 s`) : e)
  )
}

async function direct(url: string): Promise<string> {
  let res: Response
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) })
  } catch (e) {
    const cause = (e as { cause?: { code?: string } }).cause?.code
    throw new Error(cause === 'ECONNREFUSED' ? `Nothing answers at ${new URL(url).origin}` : `Could not reach ${new URL(url).origin}: ${e instanceof Error ? e.message : e}`)
  }
  const text = await res.text()
  if (!res.ok) throw new Error(errorOf(text) ?? `The board answered ${res.status} ${res.statusText}`.trim())
  return text
}

function errorOf(text: string): string | null {
  try {
    const e = (JSON.parse(text) as { error?: unknown }).error
    return typeof e === 'string' ? e : null
  } catch {
    return null
  }
}

export class Compute {
  config(): BoardConfig {
    return readBoardConfig()
  }

  async board(path: string, query?: Record<string, unknown>): Promise<unknown> {
    const ttl = PATHS[path]
    if (ttl === undefined) throw new Error(`The board has no ${path} endpoint Neurath reads`)
    const cfg = readBoardConfig()
    if (!cfg.board) throw new Error(cfg.error ?? `No board set up in ${cfg.configPath}`)
    const params = new URLSearchParams()
    for (const [k, v] of Object.entries(query ?? {}).sort(([a], [b]) => a.localeCompare(b))) if (v !== undefined && v !== null && v !== '') params.set(k, String(v))
    const qs = params.toString()
    const url = `${cfg.board}/api/${path}${qs ? `?${qs}` : ''}`
    const ssh = cfg.ssh ?? null
    return crossHostRead(`compute.board ${ssh ?? ''} ${url}`, ttl, () => fetchBoard(url, ssh))
  }
}

async function fetchBoard(url: string, ssh: string | null): Promise<unknown> {
  const text = await (ssh ? viaSsh(ssh, url) : direct(url))
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error(text.trim() ? `The board did not answer JSON: ${text.trim().slice(0, 120)}` : `The board gave an empty answer at ${url}`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 1 && typeof (value as { error?: unknown }).error === 'string') throw new Error((value as { error: string }).error)
  return value
}
