import { usePolled } from './polled'
import type { LinkPath } from '../../../shared/link-path'

export function useLinkPath(): LinkPath | null {
  return usePolled('link.path', () => window.neurath.call<LinkPath | null>('link.path').catch(() => null), 30_000, false).value
}

export const linkRelayed = (p: LinkPath | null): p is LinkPath => !!p && p.path === 'relay' && !p.stale

export const linkPathLabel = (p: LinkPath): string => `relay${p.relay ? ` ${p.relay}` : ''}`

export function linkPathTitle(p: LinkPath): string {
  const mins = p.since ? Math.max(0, Math.round((Date.now() - Date.parse(p.since)) / 60_000)) : null
  const nudge = p.nudge ? `\nLast nudge (tailscale ping) at ${new Date(p.nudge.at).toTimeString().slice(0, 5)}: ${p.nudge.direct ? 'went direct' : 'still relayed'} (${p.nudge.said || 'no answer'}).` : ''
  return `devbox ↔ Mac runs through Tailscale's ${p.relay ?? 'DERP'} relay${mins !== null ? ` for ${mins} min` : ''}, not a direct path, so backend calls from devbox are slow (10–16 s on 2026-11-16, against ~250 ms direct). devbox retries a direct path with tailscale ping every 5 min; Sentinel's link.tailscale probe reports it.${nudge}`
}
