import { existsSync } from 'node:fs'
import type { Preview } from '../shared/preview'
import { watchFile } from './watch-file'

export function parsePreview(text: string, alive: (pid: number) => boolean = isAlive): Preview | null {
  if (!text.trim()) return null
  try {
    const p = JSON.parse(text) as Partial<Preview>
    if (typeof p.branch !== 'string' || typeof p.root !== 'string' || typeof p.url !== 'string' || typeof p.pid !== 'number') return null
    if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(p.url)) return null
    if (!existsSync(p.root) || !alive(p.pid)) return null
    return { branch: p.branch, root: p.root, url: p.url.replace(/\/$/, ''), pid: p.pid }
  } catch {
    return null
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

const same = (a: Preview | null, b: Preview | null) => a?.url === b?.url && a?.root === b?.root && a?.pid === b?.pid && a?.branch === b?.branch

export function watchPreview(file: string, onChange: (p: Preview | null) => void, pollMs = 2000): () => void {
  let text = ''
  let current: Preview | null = null
  const check = () => {
    const next = parsePreview(text)
    if (same(next, current)) return
    current = next
    onChange(next)
  }
  const stopWatch = watchFile(file, (t) => {
    text = t
    check()
  })
  const timer = setInterval(check, pollMs)
  timer.unref()
  return () => {
    clearInterval(timer)
    stopWatch()
  }
}

export function forwardOrigin(
  protocol: Electron.Protocol,
  fetch: (input: string | Request, init?: RequestInit & { bypassCustomProtocolHandlers?: boolean }) => Promise<Response>,
  own: string,
  served: string,
  target: () => string | null,
  fallback: () => string | null = () => null
): void {
  const origin = new URL(own).origin
  const home = new URL(served).origin
  protocol.handle('http', (req) => {
    const url = new URL(req.url)
    if (url.origin !== origin) return fetch(req, { bypassCustomProtocolHandlers: true })
    const to = target()
    if (!to) {
      const page = fallback()
      const doc = url.pathname === '/' || url.pathname === '/index.html'
      if (page !== null) return new Response(doc ? page : '', { status: doc ? 200 : 404, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
      if (home === origin) return fetch(req, { bypassCustomProtocolHandlers: true })
    }
    const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : req.body
    return fetch((to ?? home) + url.pathname + url.search, {
      method: req.method,
      headers: req.headers,
      body,
      redirect: 'manual',
      bypassCustomProtocolHandlers: true,
      ...(body ? { duplex: 'half' } : {})
    } as RequestInit)
  })
}
