import { useEffect, useState } from 'react'
import { loadPersistent, updatePersistent } from '@/data/persist'
import { openInFiles } from '@/data/open-file'
import type { DirListing, FileContent, FileRef, FileRefs, GitInfo } from '../../../shared/files'

export type { FileRef }

export function looksLikeFileRef(text: string): boolean {
  const t = text.trim()
  if (t.length < 3 || t.length > 300 || /\s/.test(t) || /^[a-z][a-z\d+.-]*:\/?\//i.test(t) || /^[-#@$]/.test(t)) return false
  if (!/^(?:~\/|\/|\.{1,2}\/)?[\w@.+()-]+(?:\/[\w@.+()-]*)*(?::\d+(?::\d+)?|#L\d+(?:-L\d+)?)?$/.test(t)) return false
  const name = t.replace(/(?::\d+(?::\d+)?|#L\d+(?:-L\d+)?)$/, '').split('/').filter(Boolean).pop() ?? ''
  return t.includes('/') ? /[A-Za-z]/.test(t) : /^[\w@.+-]+\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(name) && !/^\d/.test(name)
}

type Answer = FileRef | null
const answers = new Map<string, Answer>()
const pending = new Map<string, { bases: string[]; post?: string; refs: Set<string> }>()
const waiters = new Map<string, Set<() => void>>()
let timer: ReturnType<typeof setTimeout> | null = null

const scopeKey = (bases: string[], post?: string) => `${post ?? ''}\u0001${bases.join('\u0001')}`

function flush() {
  timer = null
  const batch = [...pending.entries()]
  pending.clear()
  for (const [scope, { bases, post, refs }] of batch) {
    const list = [...refs]
    window.neurath.call<FileRefs>('files.locate', bases, list, post).then(
      (r) => list.forEach((ref) => settle(`${scope}\u0000${ref}`, r?.hits?.[ref] ?? null)),
      () => list.forEach((ref) => settle(`${scope}\u0000${ref}`, null))
    )
  }
}

function settle(key: string, hit: Answer) {
  answers.set(key, hit)
  waiters.get(key)?.forEach((f) => f())
  waiters.delete(key)
}

export function useFileRef(ref: string | null, bases: string[], post?: string): Answer | undefined {
  const scope = scopeKey(bases, post)
  const key = ref ? `${scope}\u0000${ref}` : null
  const [, bump] = useState(0)
  useEffect(() => {
    if (!key || !ref || answers.has(key)) return
    const wake = () => bump((n) => n + 1)
    let set = waiters.get(key)
    if (!set) {
      waiters.set(key, (set = new Set()))
      const p = pending.get(scope) ?? { bases, post, refs: new Set<string>() }
      p.refs.add(ref)
      pending.set(scope, p)
      timer ??= setTimeout(flush, 40)
    }
    set.add(wake)
    return () => void set.delete(wake)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return key ? answers.get(key) : null
}

export interface FilePane {
  ref: FileRef
  expanded: string[]
  open: string | null
}

export const FILE_PANE_KEY = 'notes.filePane'
export const FILE_PANE_WIDTH_KEY = 'notes.filePaneWidth'
export const FILE_PANE_SPLIT_KEY = 'notes.filePaneSplit'

const relOf = (ref: FileRef) => (ref.path === ref.root ? '' : ref.path.slice(ref.root.replace(/\/$/, '').length + 1))
const parentsOf = (rel: string) => {
  const dirs = rel.split('/').slice(0, -1)
  return dirs.map((_, i) => dirs.slice(0, i + 1).join('/'))
}

export function openFilePane(ref: FileRef): void {
  const rel = relOf(ref)
  updatePersistent<FilePane | null>(FILE_PANE_KEY, null, {
    ref,
    expanded: ref.dir ? [...parentsOf(rel), ...(rel ? [rel] : [])] : parentsOf(rel),
    open: ref.dir ? null : rel
  })
}

export const closeFilePane = (): void => void updatePersistent<FilePane | null>(FILE_PANE_KEY, null, null)
export const filePaneOpen = (): FilePane | null => loadPersistent<FilePane | null>(FILE_PANE_KEY, null)

export function openFileRef(ref: FileRef, where: 'pane' | 'files'): void {
  if (where === 'files' && !ref.remote) return openInFiles(ref.path, ref.root)
  openFilePane(ref)
  if (!window.location.hash.startsWith('#/notes')) window.location.hash = '/notes'
}

export function fileSource(ref: Pick<FileRef, 'remote'>) {
  const away = <T>(m: string, args: unknown[]) => window.neurath.call<T>('files.away', m, args)
  return {
    list: (root: string, path: string): Promise<DirListing> => (ref.remote ? away('list', [root, path]) : window.neurath.files.list(root, path)),
    read: (root: string, path: string): Promise<FileContent> => (ref.remote ? away('read', [root, path]) : window.neurath.files.read(root, path)),
    git: (root: string): Promise<GitInfo | null> => (ref.remote ? away('git', [root]) : window.neurath.files.git(root)),
    image: (path: string): Promise<{ mediaType: string; data: string; width?: number; height?: number }> => (ref.remote ? away('image', [path]) : window.neurath.files.image(path)),
    document: (path: string): Promise<{ mediaType: string; data: string; size: number }> => (ref.remote ? away('document', [path]) : window.neurath.call('files.document', path))
  }
}
