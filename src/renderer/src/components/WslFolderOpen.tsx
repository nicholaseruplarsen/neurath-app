import { useState } from 'react'
import { usePersistentState } from '@/data/persist'

export function WslFolderOpen({ current, onOpen, onError }: { current: string | null; onOpen: (dir: string) => void; onError: (e: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [last, setLast] = usePersistentState<string>('files.devboxRoot', '~/Desktop')
  if (draft === null)
    return (
      <button type="button" className="btn btn-ghost btn-sm no-drag" onClick={() => setDraft(current ?? last)} data-action="local" title="Open a folder on devbox by its path; files are read and saved there">
        Open devbox folder…
      </button>
    )
  return (
    <form
      className="lf-wsl-form no-drag"
      onSubmit={(e) => {
        e.preventDefault()
        const dir = draft.trim().replace(/\/+$/, '') || '/'
        if (!dir.startsWith('/')) return onError('A devbox folder is an absolute path, starting with /')
        setLast(dir)
        setDraft(null)
        onOpen(dir)
      }}
    >
      <input
        className="input input-sm lf-wsl-input"
        autoFocus
        aria-label="Folder on devbox"
        placeholder="~/…"
        value={draft}
        data-action="local"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return
          e.preventDefault()
          e.stopPropagation()
          setDraft(null)
        }}
      />
      <button type="submit" className="btn btn-secondary btn-sm" disabled={!draft.trim()} title={draft.trim() ? 'Open this folder on devbox' : 'Type a folder’s path first'}>
        Open
      </button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft(null)} data-action="local">
        Cancel
      </button>
    </form>
  )
}
