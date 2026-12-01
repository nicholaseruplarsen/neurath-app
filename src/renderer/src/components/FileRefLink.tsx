import type { ReactNode } from 'react'
import { looksLikeFileRef, openFileRef, useFileRef } from '@/data/file-refs'
import { FileRefScopeContext, usePostScope, type FileRefScope } from '@/data/file-ref-scope'
import '@/styles/notes-files.css'

export function FileRefScopeProvider({ scope, children }: { scope: FileRefScope; children: ReactNode }) {
  return <FileRefScopeContext.Provider value={scope}>{children}</FileRefScopeContext.Provider>
}

export function PostRefScope({ id, children }: { id: string; children: ReactNode }) {
  return <FileRefScopeProvider scope={usePostScope(id)}>{children}</FileRefScopeProvider>
}

export function FileRefCode({ text, scope, link, children }: { text: string; scope: FileRefScope | null; link?: boolean; children: ReactNode }) {
  const candidate = scope && looksLikeFileRef(text) ? text.trim() : null
  const hit = useFileRef(candidate, scope?.bases ?? [], scope?.post)
  const body = link ? children : <code>{children}</code>
  if (!hit || !scope) return link ? <span>{children}</span> : body
  const where = hit.machine === 'mac' ? 'on this Mac' : 'on devbox only (not synced to this Mac)'
  return (
    <a
      href={scope.where === 'files' && !hit.remote ? '#/files' : '#/notes'}
      className={`file-ref${link ? ' is-text' : ''}`}
      title={`${hit.path}\n${where} · open ${scope.where === 'pane' || hit.remote ? 'beside' : 'in File explorer'}`}
      onClick={(e) => {
        e.preventDefault()
        openFileRef(hit, scope.where)
      }}
    >
      {body}
    </a>
  )
}
