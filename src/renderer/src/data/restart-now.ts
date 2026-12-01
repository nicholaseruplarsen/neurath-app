import { useEffect, useState } from 'react'
import { heldReload } from '@/data/reload-held'
import { whenSendsSettled } from '@/data/chat-outgoing'

export interface GateState {
  merges: number
  backend: boolean
  tasks: string[]
  at: string | null
  forced: boolean
  busy: string | null
}

export interface Pending {
  merges: number
  backend: boolean
  reload: string | null
  forced: boolean
  busy: string | null
  at: string | null
}

export function pendingLabel(p: Pending): string | null {
  const parts: string[] = []
  if (p.merges) parts.push(`${p.merges} update${p.merges > 1 ? 's' : ''}`)
  else if (p.reload) parts.push('window update')
  if (p.backend) parts.push('backend restart')
  return parts.length ? parts.join(' · ') : null
}

export function pendingTitle(p: Pending): string {
  const lines = ['Restart now and ⌘R do the same: fast-forward dev, restart the backend if it changed, reload this window. Drafts and scroll are kept; a send still on its way finishes first.']
  if (p.merges) lines.push(`• ${p.merges} merge${p.merges > 1 ? 's' : ''} held for the next backend restart`)
  else if (p.backend) lines.push('• live saves wait for the next backend restart')
  if (p.reload) lines.push(`• the window holds a reload (${p.reload.replace(/^vite:/, '')}) until it’s away`)
  if (p.at && (p.merges || p.backend)) lines.push(`Left alone, the backend restarts by itself at ${new Date(p.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`)
  if (p.busy) lines.push(`Waiting: ${p.busy}`)
  return lines.join('\n')
}

let gate: GateState | null = null
const EVENT = 'neurath:gate-state'
let listening = false

function listen(): void {
  const hot = import.meta.hot
  if (!hot || listening) return
  listening = true
  hot.on('neurath:gate', (g: GateState) => {
    gate = g
    window.dispatchEvent(new Event(EVENT))
  })
  hot.send('neurath:gate?')
}

export function currentPending(): Pending {
  const r = heldReload()
  return { merges: gate?.merges ?? 0, backend: !!gate?.backend, reload: r?.why ?? null, forced: !!gate?.forced, busy: gate?.busy ?? null, at: gate?.at ?? null }
}

export function usePending(): Pending {
  const [p, setP] = useState(currentPending)
  useEffect(() => {
    listen()
    const on = (): void => setP(currentPending())
    window.addEventListener(EVENT, on)
    window.addEventListener('neurath:reload-held', on)
    on()
    return () => {
      window.removeEventListener(EVENT, on)
      window.removeEventListener('neurath:reload-held', on)
    }
  }, [])
  return p
}

const SEND_WAIT_MS = 30_000
let restarting = false

export function restartNow(): { merges: number; backend: boolean; reloading: boolean } {
  const p = currentPending()
  if (restarting) return { merges: p.merges, backend: p.backend, reloading: true }
  restarting = true
  const hot = import.meta.hot
  if (hot && (p.merges || p.backend)) hot.send('neurath:restart-now')
  const reload = (): void => {
    try {
      sessionStorage.setItem('neurath.loadWhy', `restart-now: ${pendingLabel(p) ?? 'reload'}`)
    } catch {}
    location.reload()
  }
  setTimeout(() => whenSendsSettled(reload, SEND_WAIT_MS), p.merges || p.backend ? 400 : 0)
  return { merges: p.merges, backend: p.backend, reloading: true }
}

;(window as unknown as { __neurathRestartNow?: () => unknown }).__neurathRestartNow = restartNow
