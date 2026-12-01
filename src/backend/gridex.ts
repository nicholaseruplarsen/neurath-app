import { release } from 'node:os'
import { gridexUrl, GRIDEX_PATHS, GRIDEX_TTL as TTL, type GridexPath } from '../shared/gridex'
import { viaSsh } from './compute'
import { crossHostRead } from './cross-host'

const BASE = (process.env.HARNESS_GRIDEX_URL || 'http://127.0.0.1:8765').replace(/\/+$/, '')
const HOST = process.env.HARNESS_GRIDEX_SSH || 'devbox'
const onDevbox = process.platform === 'linux' && /microsoft/i.test(release())
const DOWN = `The Gridex API isn't answering at ${BASE} on devbox. Start it there with systemctl --user start gridex-api`

async function direct(url: string): Promise<string> {
  let res: Response
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
  } catch (e) {
    const code = (e as { cause?: { code?: string } }).cause?.code
    throw new Error(code === 'ECONNREFUSED' ? DOWN : `Could not reach the Gridex API at ${BASE}: ${e instanceof Error ? e.message : e}`)
  }
  const text = await res.text()
  if (!res.ok) throw new Error(errorOf(text) ?? `The Gridex API answered ${res.status} ${res.statusText}`.trim())
  return text
}

function errorOf(text: string): string | null {
  try {
    const e = (JSON.parse(text) as { error?: unknown }).error
    return typeof e === 'string' ? `The Gridex API says: ${e}` : null
  } catch {
    return null
  }
}

async function load(url: string): Promise<unknown> {
  const text = onDevbox ? await direct(url) : await viaSsh(HOST, url).catch((e: Error) => Promise.reject(/curl: \(7\)|Failed to connect|Connection refused/i.test(e.message) ? new Error(DOWN) : e))
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error(text.trim() ? `The Gridex API did not answer JSON: ${text.trim().slice(0, 120)}` : `The Gridex API gave an empty answer at ${url}`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value) && typeof (value as { error?: unknown }).error === 'string' && Object.keys(value).length === 1) throw new Error(`The Gridex API says: ${(value as { error: string }).error}`)
  return value
}

export class Gridex {
  api(path: string, unit?: string | null): Promise<unknown> {
    if (!GRIDEX_PATHS.includes(path as GridexPath)) throw new Error(`The Gridex API has no ${path} endpoint Neurath reads; it reads ${GRIDEX_PATHS.join(', ')}`)
    const p = path as GridexPath
    const url = gridexUrl(BASE, p, unit)
    return crossHostRead(`gridex ${onDevbox ? '' : HOST} ${url}`, TTL[p], () => load(url))
  }
}
