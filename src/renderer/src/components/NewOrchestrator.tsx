import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui'

export function NewOrchestrator({ parents, onClose, onMade }: { parents: { id: string; name: string }[]; onClose: () => void; onMade: (made: { id: string; name: string }) => void }) {
  const [name, setName] = useState('')
  const [folders, setFolders] = useState('')
  const [parent, setParent] = useState('')
  const [brief, setBrief] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const back = useRef<Element | null>(document.activeElement)
  useEffect(() => () => (back.current as HTMLElement | null)?.focus?.(), [])
  useEffect(() => {
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])
  const cwds = folders.split('\n').map((l) => l.trim()).filter(Boolean)
  const create = async () => {
    setBusy(true)
    setError(null)
    try {
      const made = await window.neurath.call<{ id: string; name: string }>('orchestrator.create', { name, cwds, parent: parent || null, brief })
      onMade(made)
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e))
      setBusy(false)
    }
  }
  return (
    <div className="scrim" onMouseDown={onClose}>
      <form
        className="dialog new-orch"
        role="dialog"
        aria-modal="true"
        aria-label="New orchestrator"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy && name.trim() && cwds.length) void create()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.metaKey && !busy && name.trim() && cwds.length) {
            e.preventDefault()
            void create()
          }
        }}
      >
        <h2 className="dialog-title">New orchestrator</h2>
        <p className="dialog-lead">A chat that keeps its name, works in its folders and starts on its brief at once.</p>
        <label className="new-orch-field">
          <span>Name</span>
          <input className="input" autoFocus value={name} maxLength={40} placeholder="Lab" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="new-orch-field">
          <span>Folders, one per line</span>
          <textarea className="input" rows={2} value={folders} placeholder="~/Desktop/Course" spellCheck={false} onChange={(e) => setFolders(e.target.value)} />
        </label>
        <label className="new-orch-field">
          <span>Under</span>
          <select className="input" value={parent} onChange={(e) => setParent(e.target.value)}>
            <option value="">No one: it leads a group of its own</option>
            {parents.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </label>
        <label className="new-orch-field">
          <span>Standing brief</span>
          <textarea className="input" rows={5} value={brief} placeholder="What it is for, and what it does on its own" onChange={(e) => setBrief(e.target.value)} />
        </label>
        {error && <p className="small context-rename-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <Button onClick={onClose}>Cancel</Button>
          <button type="submit" className="btn btn-primary" disabled={busy || !name.trim() || !cwds.length} title={!name.trim() ? 'Give it a name' : !cwds.length ? 'Give it at least one folder' : '⌘↩'}>
            {busy ? 'Creating…' : 'Create'}
          </button>
        </div>
      </form>
    </div>
  )
}
