import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { sshStream } from './ssh-master'
import type { LinkPath } from '../shared/link-path'
import { swrStep } from '../shared/swr'

const FILE = join(homedir(), '.neurath', 'mac-path.json')
const FRESH_MS = 20_000
const STALE_MS = 3 * 60_000

let cache: { at: number; value: LinkPath | null; flight: Promise<LinkPath | null> | null } = { at: 0, value: null, flight: null }

const parse = (text: string): LinkPath | null => {
  try {
    const v = JSON.parse(text) as LinkPath
    return { ...v, stale: !v.at || Date.now() - Date.parse(v.at) > STALE_MS }
  } catch {
    return null
  }
}

function readRemote(host: string): Promise<string> {
  return new Promise((done) => {
    sshStream(host, 'cmd', ['-T', host, 'cat ~/.neurath/mac-path.json'], { stdio: ['ignore', 'pipe', 'ignore'] })
      .then((c) => {
        let out = ''
        const kill = setTimeout(() => c.kill(), 10_000)
        c.stdout?.setEncoding('utf8').on('data', (d: string) => (out += d))
        c.on('close', () => (clearTimeout(kill), done(out)))
        c.on('error', () => (clearTimeout(kill), done('')))
      })
      .catch(() => done(''))
  })
}

export function linkPath(host: string | null): Promise<LinkPath | null> {
  const step = swrStep(cache.at ? cache : undefined, Date.now(), FRESH_MS)
  if (step === 'fresh') return Promise.resolve(cache.value)
  if (step === 'stale') {
    if (!cache.flight) void refreshLinkPath(host)
    return Promise.resolve(cache.value)
  }
  return cache.flight ?? refreshLinkPath(host)
}

function refreshLinkPath(host: string | null): Promise<LinkPath | null> {
  const flight = (async () => {
    let text = ''
    if (host) text = await readRemote(host)
    else
      try {
        text = readFileSync(FILE, 'utf8')
      } catch {}
    const value = parse(text)
    cache = { at: Date.now(), value, flight: null }
    return value
  })()
  cache.flight = flight
  void flight.finally(() => {
    if (cache.flight === flight) cache.flight = null
  })
  return flight
}
