
export interface NoticeIn {
  from: string
  id?: string
  title: string
  body?: string
}

export interface Route {
  from: string
  match?: RegExp
  owner: string
  name: string
}

export const SALVATORE = { owner: '5bee0f48', name: 'Salvatore' }
export const SCHOLAR = { owner: '2e1e502d', name: 'Scholar' }
export const COMPUTE = { owner: '98713f5a', name: 'Compute' }
export const VENTURE = { owner: '01458611', name: 'Venture' }
export const SEER = { owner: '1245da79', name: 'Seer' }
export const WR_DATA = { owner: 'fa16451b', name: 'Steward' }

export const ROUTES: Route[] = [
  { from: 'r2publish', ...WR_DATA },
  { from: 'r2publish-retention', ...WR_DATA },
  { from: 'r2-storage-check', ...SALVATORE },
  { from: 'devbox-watcher', match: /\br2|R2\b/, ...SALVATORE },
  { from: 'devbox-watcher', match: /datahub|wr-cycle|\bwr-/i, ...VENTURE },
  { from: 'runlog-platform', ...SCHOLAR },
  { from: 'compute', ...COMPUTE },
  { from: 'mac-link-check', ...COMPUTE },
  { from: 'seer-interim-weekly', ...SEER },
]

export const DEBOUNCE_MS = 24 * 60 * 60_000

export interface RouteState {
  lastBody?: Record<string, string>
  lastFail?: Record<string, string>
}

export type Decision =
  | { drop: true; reason: string; state: RouteState }
  | { drop: false; owner: string | null; name: string; text: string; state: RouteState }

const hay = (n: NoticeIn) => `${n.id ?? ''}\n${n.title}\n${n.body ?? ''}`

export function ownerOf(n: NoticeIn, routes: Route[] = ROUTES): Route | null {
  return routes.find((r) => r.from === n.from && (!r.match || r.match.test(hay(n)))) ?? null
}

function dropReason(n: NoticeIn, state: RouteState, now: number): { reason: string; state: RouteState } | null {
  const text = `${n.title}\n${n.body ?? ''}`
  if (n.from === 'gha-usage') {
    const same = state.lastBody?.[n.from] === text
    return same ? { reason: 'gha-usage: same as last time', state } : null
  }
  if (n.from === 'worktree-sweep') {
    if (/^Worktree sweep: \d+ (removed|would be removed) \(clean, merged, idle > \d+ d\)/.test(n.title)) return { reason: 'worktree-sweep: routine', state }
    return null
  }
  if (/\bback up\b|\bis up again\b/i.test(n.title) || /-up-/.test(n.id ?? '')) return { reason: 'back up: needs no action', state }
  const disk = /^compute:([^:]+):([^:]+):(fail|ok):/.exec(n.id ?? '')
  if (disk) {
    const key = `${disk[1]}:${disk[2]}`
    if (disk[3] === 'ok') return { reason: `${key}: passing again needs no action`, state }
    const last = state.lastFail?.[key]
    if (last && now - Date.parse(last) < DEBOUNCE_MS) return { reason: `${key}: already failed within a day (flapping)`, state }
  }
  return null
}

function remember(n: NoticeIn, state: RouteState, now: number): RouteState {
  const next: RouteState = { lastBody: { ...state.lastBody }, lastFail: { ...state.lastFail } }
  if (n.from === 'gha-usage') next.lastBody![n.from] = `${n.title}\n${n.body ?? ''}`
  const disk = /^compute:([^:]+):([^:]+):fail:/.exec(n.id ?? '')
  if (disk) next.lastFail![`${disk[1]}:${disk[2]}`] = new Date(now).toISOString()
  return next
}

const TRIM_NOTE =
  '\n\nYou approve this yourself: every version on a trim list is already backed up and md5-checked, so when every backup in the list matches, approving it is routine. Only a mismatch, or something you can’t settle, goes to Jarvis (message_jarvis).'

export function decide(n: NoticeIn, state: RouteState, now: number, routes: Route[] = ROUTES): Decision {
  const d = dropReason(n, state, now)
  if (d) return { drop: true, ...d }
  const r = ownerOf(n, routes)
  const text = `**${n.title}**${n.body ? `\n\n${n.body}` : ''}${n.id ? `\n\n(alert id: ${n.id})` : ''}`
  const trim = /trim list/i.test(`${n.title}\n${n.body ?? ''}`) && (r?.owner === WR_DATA.owner || r?.owner === SALVATORE.owner)
  const tail = r
    ? `${trim ? TRIM_NOTE : ''}\n\nA script sent this to you as its owner; it can’t read a reply. Handle it; escalate to Jarvis (message_jarvis) only what needs Owner.`
    : '\n\nA script sent this; it can’t read a reply. Forward to Owner (forward_to_user) only if it needs him.'
  return { drop: false, owner: r?.owner ?? null, name: r?.name ?? 'Jarvis', text: text + tail, state: remember(n, state, now) }
}
