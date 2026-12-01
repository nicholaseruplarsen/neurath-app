import type { ReleasePr, ReleasesView, SnapshotMeta } from '../../../shared/releases'
import { updatePersistent } from './persist'
import { useEffect, useState } from 'react'
import { usePolled, type Polled } from './polled'

export type { ReleasePr, ReleasesView, SnapshotMeta }

export const RELEASES_OPEN_KEY = 'releases.open'
export const RELEASES_MODE_KEY = 'releases.mode'
export const RELEASES_LIST_WIDTH_KEY = 'releases.listWidth'
export const RELEASES_ONLY_KEY = 'releases.onlySnapshots'
export const RELEASES_FOLDED_KEY = 'releases.folded'

export const SNAPSHOT_MODES = ['side', 'slider', 'before', 'after'] as const
export type SnapshotMode = (typeof SNAPSHOT_MODES)[number]

export interface ReleasesAnswer {
  view: ReleasesView | null
  missing?: boolean
}

const missing = (e: unknown, method: string) => new RegExp(`unknown backend method ${method.replace('.', '\\.')}`, 'i').test(String((e as Error)?.message ?? e))

const load = (fresh = false) => () =>
  window.neurath.call<ReleasesView>('releases.view', fresh, 0, 1000, true).then(
    (view): ReleasesAnswer => ({ view }),
    (e: Error): ReleasesAnswer => {
      if (missing(e, 'releases.view')) return { view: null, missing: true }
      throw e
    }
  )

export function useReleases(): Polled<ReleasesAnswer> {
  return usePolled('releases.headers', load(), (v) => (v?.missing ? 15_000 : 60_000))
}

export const refreshReleases = () => {
  prsByTag.forEach((v, k) => (v.prs ? prsByTag.set(k, { prs: v.prs, kept: true }) : prsByTag.delete(k)))
  return load(true)()
}

type PrsState = { prs?: ReleasePr[]; loading?: boolean; error?: string; kept?: boolean }
export const RELEASES_PRS_KEPT_KEY = 'releases.prsKept'
const keptPrs = (): [string, PrsState][] => {
  try {
    return Object.entries(JSON.parse(localStorage.getItem(RELEASES_PRS_KEPT_KEY) ?? '{}') as Record<string, ReleasePr[]>).map(([tag, prs]) => [tag, { prs, kept: true }])
  } catch {
    return []
  }
}
const prsByTag = new Map<string, PrsState>(keptPrs())
const keep = () => {
  try {
    localStorage.setItem(RELEASES_PRS_KEPT_KEY, JSON.stringify(Object.fromEntries([...prsByTag].flatMap(([tag, s]) => (s.prs ? [[tag, s.prs]] : [])))))
  } catch {
    return
  }
}
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((f) => f())

export function loadReleasePrs(tag: string): void {
  const s = prsByTag.get(tag)
  if ((s?.prs && !s.kept) || s?.loading) return
  prsByTag.set(tag, s?.prs ? { prs: s.prs, loading: true } : { loading: true })
  changed()
  window.neurath.call<ReleasePr[]>('releases.prs', tag).then(
    (prs) => {
      prsByTag.set(tag, { prs })
      keep()
    },
    (e: Error) => prsByTag.set(tag, s?.prs ? { prs: s.prs, kept: true } : { error: e?.message ?? String(e) })
  ).finally(changed)
}

export function retryReleasePrs(tag: string): void {
  prsByTag.delete(tag)
  loadReleasePrs(tag)
}

export function useReleasePrs(): Map<string, PrsState> {
  const [, tick] = useState(0)
  useEffect(() => {
    const f = () => tick((n) => n + 1)
    listeners.add(f)
    return () => void listeners.delete(f)
  }, [])
  return prsByTag
}

export function useSnapshots(pr: number | null): Polled<SnapshotMeta | null> {
  return usePolled(`snapshots.list:${pr}`, () => (pr ? window.neurath.call<SnapshotMeta | null>('snapshots.list', pr) : Promise.resolve(null)), 5 * 60_000)
}

const htmlCache = new Map<string, Promise<string>>()
export function snapshotHtml(pr: number, file: string): Promise<string> {
  const key = `${pr}/${file}`
  let p = htmlCache.get(key)
  if (!p) {
    p = window.neurath.call<string>('snapshots.read', pr, file)
    p.catch(() => htmlCache.delete(key))
    htmlCache.set(key, p)
  }
  return p
}

export function openRelease(pr?: number | null, mode?: SnapshotMode): void {
  if (pr) updatePersistent<number | null>(RELEASES_OPEN_KEY, null, pr)
  if (mode) updatePersistent<SnapshotMode>(RELEASES_MODE_KEY, 'side', mode)
  window.location.hash = '/releases'
}

export const prUrl = (repo: string | null, n: number) => (repo ? `https://github.com/${repo}/pull/${n}` : null)

export function day(iso: string | null): string {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: new Date(iso).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}

export function openReleaseLink(url: string): boolean {
  const n = /^neurath:\/\/releases\/#?(\d+)/i.exec(url)?.[1]
  if (!n && !/^neurath:\/\/releases\/?$/i.test(url)) return false
  openRelease(n ? Number(n) : null)
  return true
}

const onOpenUrl = (e: Event) => void openReleaseLink(String((e as CustomEvent<string>).detail ?? ''))
if (typeof window !== 'undefined') {
  window.removeEventListener('neurath:open-url', (window as unknown as { __neurathOpenUrl?: EventListener }).__neurathOpenUrl ?? onOpenUrl)
  ;(window as unknown as { __neurathOpenUrl?: EventListener }).__neurathOpenUrl = onOpenUrl
  window.addEventListener('neurath:open-url', onOpenUrl)
}
