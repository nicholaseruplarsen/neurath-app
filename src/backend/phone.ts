import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import * as webpushModule from '../../scripts/phone/webpush.mjs'
import { bridgeFile } from './bridge'

interface Tailnet {
  host: string
  login: string
}

let tailnet: Tailnet | null = null
const TAILSCALE = ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale']

function readTailnet(i = 0): void {
  if (i >= TAILSCALE.length) return
  execFile(TAILSCALE[i], ['status', '--json'], { timeout: 10_000, maxBuffer: 8 * 1024 * 1024 }, (err, out) => {
    if (err) return readTailnet(i + 1)
    try {
      const s = JSON.parse(out)
      const host = String(s.Self?.DNSName ?? '').replace(/\.$/, '')
      const login = String(s.User?.[s.Self?.UserID]?.LoginName ?? '')
      if (host && login) tailnet = { host, login }
    } catch {
      readTailnet(i + 1)
    }
  })
}

export function phoneAddress(): string | null {
  return tailnet ? `https://${tailnet.host}:8443` : null
}

const token = (): string | null => {
  try {
    return (JSON.parse(readFileSync(bridgeFile(), 'utf8')) as { token?: string }).token ?? null
  } catch {
    return null
  }
}

type WebPush = typeof webpushModule
export function loadWebPush(): Promise<WebPush> {
  return Promise.resolve(webpushModule)
}

export async function pushToPhone(message: string, title = 'Jarvis', url = '/#/jarvis', icon: string | null = null): Promise<{ sent: number }> {
  return (await loadWebPush()).pushAll(message, { title, url, ...(icon ? { icon: `/__phone/avatar/${icon}.png` } : {}) })
}

export function startPhone(): void {
  readTailnet()
  setInterval(() => readTailnet(), 10 * 60_000).unref()
}

export function phoneLink(): string | null {
  const a = phoneAddress()
  const t = token()
  return a && t ? `${a}/?bridge=${t}#/jarvis` : null
}
