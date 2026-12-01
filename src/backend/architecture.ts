import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { architectureView, collectSpans, parsePhoneLoads, type ArchView, type HostSamples } from '../shared/architecture'
import type { SendTraceLine } from '../shared/send-trace'
import type { LinkOutage, LinkStat } from '../shared/speed-measure'
import { store, traceHost } from './tracer'

const PHONE_LOADS = () => process.env.HARNESS_PHONE_LOADS_FILE || join(homedir(), '.neurath', 'phone-loads.ndjson')

function tail(path: string, bytes: number): string {
  let fd: number | null = null
  try {
    fd = openSync(path, 'r')
    const size = fstatSync(fd).size
    const n = Math.min(size, bytes)
    const buf = Buffer.alloc(n)
    readSync(fd, buf, 0, n, size - n)
    const text = buf.toString('utf8')
    return n < size ? text.slice(text.indexOf('\n') + 1) : text
  } catch {
    return ''
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

export function archSamples(sinceMs: number, untilMs = Date.now()): HostSamples {
  const host = traceHost()
  return { host, spans: collectSpans(store.scan(sinceMs * 1000, untilMs * 1000), host), phone: parsePhoneLoads(tail(PHONE_LOADS(), 4 * 1024 * 1024), sinceMs) }
}

export interface ArchDeps {
  remote: () => string | null
  fromAway: (since: number, until: number) => Promise<HostSamples | null>
  lines: (since: number) => Promise<SendTraceLine[]>
  links: (since: number) => Promise<{ paths: LinkStat[]; outages: LinkOutage[] }>
}

const cache = new Map<number, { at: number; v: Promise<ArchView> }>()

export function archView(deps: ArchDeps, periodMs: number): Promise<ArchView> {
  const hit = cache.get(periodMs)
  if (hit && Date.now() - hit.at < 60_000) return hit.v
  const v = (async () => {
    const until = Date.now()
    const since = until - periodMs
    const here = archSamples(since, until)
    const other = deps.remote()
    let there: HostSamples | null = null
    let why: string | undefined
    if (other) {
      there = await deps.fromAway(since, until).catch((e: Error) => {
        why = e.message
        return null
      })
      if (!there && !why) why = 'no answer'
    }
    const [lines, link] = await Promise.all([deps.lines(since).catch(() => []), deps.links(since).catch(() => ({ paths: [], outages: [] }))])
    const hosts = [{ host: here.host, ok: true }, ...(other ? [{ host: other, ok: !!there, ...(there ? {} : { why: `${other} didn’t answer: ${why}` }) }] : [])]
    return architectureView({ since, until, hosts, samples: there ? [here, there] : [here], lines, links: link.paths, outages: link.outages })
  })()
  cache.set(periodMs, { at: Date.now(), v })
  v.catch(() => cache.delete(periodMs))
  return v
}
