import { useEffect } from 'react'
import type { KbPostInfo } from '../../../shared/kb'
import { loadPersistent, updatePersistent } from './persist'
import { NOTES_OPEN_KEY, NOTES_VIEW_KEY, type NotesView } from './notes'

export const FIND_POST_EVENT = 'neurath:find-post'
export const NOTES_RECENT_KEY = 'notes.recent'
const RECENT_MAX = 20

export const isFindPostKey = (e: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'key'>): boolean =>
  (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'l'

export function openFindPost(query?: string): void {
  window.dispatchEvent(new CustomEvent(FIND_POST_EVENT, { detail: { query } }))
}

export const recentPosts = (): string[] => loadPersistent<string[]>(NOTES_RECENT_KEY, [])

export function rememberPost(id: string): void {
  updatePersistent<string[]>(NOTES_RECENT_KEY, [], (prev) => (prev[0] === id ? prev : [id, ...prev.filter((x) => x !== id)].slice(0, RECENT_MAX)))
}

export function usePostFromHash(hashPost: () => string | null, setOpen: (id: string) => void, setFolded: (f: (v: string[]) => string[]) => void): void {
  useEffect(() => {
    const on = () => {
      const id = hashPost()
      if (!id) return
      setOpen(id)
      setFolded((f) => (f.some((x) => id.startsWith(`${x}/`)) ? f.filter((x) => !id.startsWith(`${x}/`)) : f))
    }
    on()
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [hashPost, setOpen, setFolded])
}

export function useRememberPost(current: string | null): void {
  useEffect(() => {
    if (!current) return
    const t = setTimeout(() => rememberPost(current), 1500)
    return () => clearTimeout(t)
  }, [current])
}

export function showPost(id: string): void {
  rememberPost(id)
  updatePersistent<string | null>(NOTES_OPEN_KEY, null, id)
  updatePersistent<NotesView>(NOTES_VIEW_KEY, 'read', (v) => (v === 'edit' || v === 'history' ? 'read' : v))
  window.location.hash = `/notes/${id}`
}

export interface Prepared {
  post: KbPostInfo
  title: string
  id: string
  summary: string
}

export const preparePosts = (posts: KbPostInfo[]): Prepared[] => posts.map((p) => ({ post: p, title: p.title.toLowerCase(), id: p.id.toLowerCase(), summary: (p.summary ?? '').toLowerCase() }))

const BOUNDARY = /[\s/_\-.:(]/

function substring(hay: string, w: string, base: number): number {
  const at = hay.indexOf(w)
  if (at < 0) return 0
  let s = base
  if (at === 0) s += 30
  else if (BOUNDARY.test(hay[at - 1])) s += 20
  if (at + w.length === hay.length) s += 30
  if (hay.length === w.length) s += 40
  return s
}

function subsequence(hay: string, w: string): number {
  let i = 0
  let first = -1
  for (let j = 0; j < hay.length && i < w.length; j++) {
    if (hay[j] === w[i]) {
      if (first < 0) first = j
      i++
    }
  }
  if (i < w.length) return 0
  return Math.max(1, 12 - Math.floor(first / 8))
}

function wordScore(p: Prepared, w: string): number {
  const exact = Math.max(substring(p.title, w, 100), substring(p.id, w, 95), substring(p.summary, w, 25))
  if (exact) return exact
  if (w.length < 2) return 0
  return Math.max(subsequence(p.title, w), subsequence(p.id, w))
}

export function rankPosts(list: Prepared[], query: string, recent: string[], limit = 60): KbPostInfo[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const recentAt = new Map(recent.map((id, i) => [id, i]))
  const scored: { post: KbPostInfo; score: number }[] = []
  for (const p of list) {
    let score = 0
    for (const w of words) {
      const s = wordScore(p, w)
      if (!s) {
        score = 0
        break
      }
      score += s
    }
    if (!score) continue
    const r = recentAt.get(p.post.id)
    if (r !== undefined) score += 15 - Math.min(14, r)
    scored.push({ post: p.post, score })
  }
  scored.sort((a, b) => b.score - a.score || a.post.id.length - b.post.id.length)
  return scored.slice(0, limit).map((s) => s.post)
}

export function startingPosts(posts: KbPostInfo[], recent: string[], limit = 40): { recent: KbPostInfo[]; updated: KbPostInfo[] } {
  const byId = new Map(posts.map((p) => [p.id, p]))
  const rec = recent.map((id) => byId.get(id)).filter((p): p is KbPostInfo => !!p)
  const seen = new Set(rec.map((p) => p.id))
  const rest = posts
    .filter((p) => !seen.has(p.id))
    .sort((a, b) => (b.updated ?? '').localeCompare(a.updated ?? ''))
    .slice(0, Math.max(0, limit - rec.length))
  return { recent: rec, updated: rest }
}
