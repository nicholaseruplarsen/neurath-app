import { createContext, useContext, useEffect, useSyncExternalStore } from 'react'
import { usePolled, type Polled } from '@/data/polled'
import { updatePersistent } from '@/data/persist'
import { NOTES_OPEN_KEY, NOTES_VIEW_KEY, type NotesView } from '@/data/notes'
import type { Evidence, EvidenceLite, TrackAudit, TrackAudits, TrackMention, TrackRecord, TrackSummary, TrackView, Verdict } from '../../../shared/tracks'

export const useTrackAudits = (id: string): Polled<TrackAudits | null> => usePolled(`tracks.audits:${id}`, () => window.neurath.call<TrackAudits>('tracks.audits', id), 15_000)
export const startTrackAudit = (id: string) => window.neurath.call<TrackAudit>('tracks.audit', id)
export const useTrackMentions = (ref: string | null): Polled<TrackMention[] | null> => usePolled(`tracks.mentions:${ref ?? ''}`, () => (ref ? window.neurath.call<TrackMention[]>('tracks.mentions', ref) : Promise.resolve([])), 120_000)
export function openTrack(id: string) {
  updatePersistent<string | null>(NOTES_OPEN_KEY, null, id)
  updatePersistent<NotesView>(NOTES_VIEW_KEY, 'read', 'tracker')
  window.location.hash = `/notes/${id}`
}
export const useTrackList = () => usePolled<TrackSummary[]>('tracks.list', () => window.neurath.call<TrackSummary[]>('tracks.list'), 60_000, false)

export function openRun(id: string) {
  window.location.hash = `#/tracker/card:${id}`
}

export const TRACKER_AXIS_KEY = 'tracks.axis'
export const TRACKER_LOG_KEY = 'tracks.log'
export const TRACKER_SMOOTH_KEY = 'tracks.smooth'
export const TRACKER_IDEAS_KEY = 'tracks.ideasFilter'

const call = <T,>(method: string, ...args: unknown[]) => window.neurath.call<T>(method, ...args)

export const useTrackView = (id: string): Polled<TrackView | null> => usePolled(`tracks.view:${id}`, () => call<TrackView | null>('tracks.view', id), 60_000)
export const useEvidence = (ref: string): Polled<Evidence | null> => usePolled(`tracks.evidence:${ref}`, () => call<Evidence | null>('tracks.evidence', ref), 120_000)
export const reopenTrack = (id: string, reason: string) => call<TrackRecord>('tracks.reopen', id, reason, 'Owner')

const verdicts = new Map<string, { at: number; v: EvidenceLite }>()
const asking = new Set<string>()
const queue = new Set<string>()
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | null = null
const FRESH_MS = 120_000

function flush() {
  timer = null
  const refs = [...queue]
  queue.clear()
  if (!refs.length) return
  refs.forEach((r) => asking.add(r))
  call<Record<string, EvidenceLite>>('tracks.verdicts', refs)
    .then((got) => {
      const at = Date.now()
      for (const r of refs) verdicts.set(r, { at, v: got?.[r] ?? { ref: r, kind: 'run', verdict: 'open', why: 'Not on the research platform', found: false } })
    })
    .catch(() => undefined)
    .finally(() => {
      refs.forEach((r) => asking.delete(r))
      listeners.forEach((l) => l())
    })
}

function want(ref: string) {
  const have = verdicts.get(ref)
  if (asking.has(ref) || (have && Date.now() - have.at < FRESH_MS)) return
  queue.add(ref)
  timer ??= setTimeout(flush, 30)
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useVerdicts(refs: string[]): (EvidenceLite | undefined)[] {
  const key = refs.join(',')
  useEffect(() => refs.forEach(want), [key])
  const snap = useSyncExternalStore(subscribe, () => refs.map((r) => verdicts.get(r)?.at ?? 0).join(','))
  void snap
  return refs.map((r) => verdicts.get(r)?.v)
}

export function combined(list: (EvidenceLite | undefined)[]): Verdict | null {
  const got = list.filter((v): v is EvidenceLite => !!v)
  if (!got.length) return null
  if (got.some((v) => v.verdict === 'denied')) return 'denied'
  if (got.every((v) => v.verdict === 'confirmed')) return 'confirmed'
  return 'open'
}

export const VERDICT_LABEL: Record<Verdict, string> = { confirmed: 'Confirmed', denied: 'Denied', open: 'Open' }

export const EvidenceOpen = createContext<((refs: string[], label: string) => void) | null>(null)
export const useEvidenceOpen = () => useContext(EvidenceOpen)
