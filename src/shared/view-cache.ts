export const HEAVY_READS: readonly string[] = ['companies.home', 'machines.dwell', 'tracker.overview', 'life.dashboard']

export const VIEW_CACHE_SKIP: Record<string, string> = {
  'agent.view': 'a chat transcript: every new message must show at once, and it has its own snapshot cache',
  'inbox.view': 'the inbox changes with every message agents send, from other processes',
  'jarvis.view': 'Jarvis’s live chat state',
  'journal.view': 'the window journal measures the window itself; a cached answer would hide the latest frames',
  'settings.view': 'a form he edits; it must read back exactly what was just saved, and it is cheap',
  'avatars.view': 'cheap file read, and picks must show right after he chooses one',
  'hosts.view': 'cheap file read, and the host list is edited in Settings',
  'sentinel.view': 'live alarm state',
  'watchdog.view': 'live alarm state',
  'board.view': 'tickets change from agents’ MCP calls in other chats; the board must show them on the next poll',
  'groups.view': 'live group membership and status, changed by other chats'
}

export const FRESH_ARG: Record<string, number> = { 'releases.view': 0, 'tracks.view': 1 }

export const VIEW_FRESH_MS = 5_000
export const VIEW_MAX_AGE_MS = 10 * 60_000
export const VIEW_CACHE_MAX = 200

export const cachesView = (method: string): boolean => !(method in VIEW_CACHE_SKIP) && (method.endsWith('.view') || HEAVY_READS.includes(method))

export const viewKey = (method: string, args: unknown[]): string => {
  let n = args.length
  while (n > 0 && args[n - 1] === undefined) n--
  return `${method}:${JSON.stringify(args.slice(0, n))}`
}

export const wantsFresh = (method: string, args: unknown[]): boolean => method in FRESH_ARG && args[FRESH_ARG[method]] === true

export function settled(v: unknown): boolean {
  if (!v || typeof v !== 'object') return true
  const o = v as Record<string, unknown>
  if (o.stale === true || o.scanning === true) return false
  const inner = (x: unknown) => (x && typeof x === 'object' ? (x as Record<string, unknown>) : null)
  if (inner(o.view)?.stale === true || inner(o.scan)?.scanning === true) return false
  const r = inner(o.reading)
  if (r && typeof r.done === 'number' && typeof r.total === 'number' && r.done < r.total) return false
  return true
}

export type ViewStep = 'fresh' | 'stale' | 'miss'

export const viewStep = (at: number | undefined, now: number, freshMs = VIEW_FRESH_MS, maxAgeMs = VIEW_MAX_AGE_MS): ViewStep =>
  at === undefined || now - at >= maxAgeMs ? 'miss' : now - at < freshMs ? 'fresh' : 'stale'

export const NOT_WRITES: readonly string[] = ['agent.prewarm', 'agent.ensureRunner', 'agent.restartRunner', 'agent.releaseHeld', 'preview.restartFollow']

export const invalidatesViews = (method: string, tier: string): boolean =>
  (tier === 'act' || tier === 'confirm') && !method.startsWith('ui.') && !NOT_WRITES.includes(method)
