import type { DragEvent } from 'react'
import { Icon } from '@/components/icons'
import { SetiIcon } from '@/components/SetiIcon'
import type { DirListing, GitInfo } from '../../../shared/files'

export function Entries({
  listing,
  depth,
  dirs,
  expanded,
  open,
  git,
  onToggle,
  onOpen,
  onDragFile,
  onPrefetch
}: {
  onPrefetch?: (path: string) => void
  listing: DirListing & { ok: true }
  depth: number
  dirs: Record<string, DirListing>
  expanded: string[]
  open: string | null
  git: GitInfo | null
  onToggle: (path: string) => void
  onOpen: (path: string) => void
  onDragFile?: (path: string, e: DragEvent) => void
}) {
  return (
    <>
      {listing.entries.map((f) => {
        const isOpen = f.dir && expanded.includes(f.path)
        const child = isOpen ? dirs[f.path] : undefined
        const status = git && gitStatus(git, f.path, f.dir)
        return (
          <li key={f.path} role="treeitem" aria-expanded={f.dir ? isOpen : undefined} aria-selected={open === f.path}>
            <button
              type="button"
              className={`tree-row${open === f.path ? ' is-selected' : ''}`}
              style={{ paddingLeft: 10 + depth * 16 }}
              data-path={f.path}
              data-file={f.dir ? undefined : true}
              title={!f.dir && onDragFile ? `${f.path}\nDrag onto the editor: an edge opens it in a split, the middle opens it there` : f.path}
              draggable={!f.dir && !!onDragFile}
              onDragStart={!f.dir && onDragFile ? (e) => onDragFile(f.path, e) : undefined}
              onPointerEnter={!f.dir && onPrefetch ? () => onPrefetch(f.path) : undefined}
              onPointerDown={!f.dir && onPrefetch ? () => onPrefetch(f.path) : undefined}
              onClick={() => (f.dir ? onToggle(f.path) : onOpen(f.path))}
            >
              {f.dir ? <Icon name="chevronRight" size={12} className={`tree-chev${isOpen ? ' is-open' : ''}`} /> : <span className="tree-chev" />}
              {f.dir ? <Icon name="folder" size={14} className="tree-icon" /> : <SetiIcon path={f.name} className="tree-icon" />}
              <span className={`tree-name${status === 'modified' ? ' git-mod' : status === 'untracked' ? ' git-new' : ''}`}>{f.name}</span>
              {status === 'modified' && <span className="git-dot" title="Changed since the last commit" />}
              {status === 'untracked' && (
                <span className="git-q" title="Not tracked by git">
                  ?
                </span>
              )}
            </button>
            {isOpen && (
              <ul role="group">
                {!child && <li className="tree-note muted small" style={{ paddingLeft: 26 + (depth + 1) * 16 }}>Reading…</li>}
                {child && !child.ok && (
                  <li className="tree-note small lf-error" style={{ paddingLeft: 26 + (depth + 1) * 16 }}>
                    {child.error}
                  </li>
                )}
                {child?.ok && child.entries.length === 0 && (
                  <li className="tree-note muted small" style={{ paddingLeft: 26 + (depth + 1) * 16 }}>
                    Empty
                  </li>
                )}
                {child?.ok && <Entries listing={child} depth={depth + 1} dirs={dirs} expanded={expanded} open={open} git={git} onToggle={onToggle} onOpen={onOpen} onDragFile={onDragFile} onPrefetch={onPrefetch} />}
              </ul>
            )}
          </li>
        )
      })}
    </>
  )
}

function gitStatus(git: GitInfo, path: string, dir: boolean): 'modified' | 'untracked' | null {
  const own = git.changes[path]
  if (own) return own
  if (!dir) return null
  const prefix = `${path}/`
  let found: 'modified' | 'untracked' | null = null
  for (const [p, s] of Object.entries(git.changes)) {
    if (!p.startsWith(prefix)) continue
    if (s === 'modified') return 'modified'
    found = 'untracked'
  }
  return found
}
