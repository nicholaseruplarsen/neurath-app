import { updatePersistent } from '@/data/persist'

export function resolvePath(path: string, cwd?: string | null): string | null {
  if (!path || path.startsWith('~')) return null
  if (!path.startsWith('/') && !cwd) return null
  const parts: string[] = []
  for (const part of (path.startsWith('/') ? path : `${cwd}/${path}`).split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return parts.length ? `/${parts.join('/')}` : null
}

export function openInFiles(file: string, base?: string | null): void {
  const root = base && file.startsWith(`${base.replace(/\/$/, '')}/`) ? base.replace(/\/$/, '') : file.slice(0, file.lastIndexOf('/')) || '/'
  const rel = file.slice(root === '/' ? 1 : root.length + 1)
  const dirs = rel.split('/').slice(0, -1)
  const expanded = dirs.map((_, i) => dirs.slice(0, i + 1).join('/'))
  updatePersistent('files.place', null, { root, expanded, open: rel })
  window.location.hash = '/files'
}

export function openFolderInFiles(root: string, expanded: string[] = []): void {
  updatePersistent('files.place', null, { root: root.replace(/\/$/, '') || '/', expanded, open: null })
  window.location.hash = '/files'
}
