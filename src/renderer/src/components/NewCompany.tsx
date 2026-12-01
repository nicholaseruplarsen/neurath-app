import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui'

interface Plan {
  summary: string
  clashes: string[]
  lead: { id: string; name: string } | null
}

const clean = (e: unknown) => (e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e))

export function NewCompany({ onClose, onMade }: { onClose: () => void; onMade: (made: { id: string; name: string }) => void }) {
  const [name, setName] = useState('')
  const [about, setAbout] = useState('')
  const [folder, setFolder] = useState('')
  const [plan, setPlan] = useState<Plan | null>(null)
  const [planError, setPlanError] = useState<string | null>(null)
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
  const input = { name: name.trim(), about: about.trim() || undefined, folder: folder.trim() || undefined }
  const key = JSON.stringify(input)
  useEffect(() => {
    if (!input.name) {
      setPlan(null)
      setPlanError(null)
      return
    }
    let live = true
    const t = setTimeout(() => {
      window.neurath
        .call<Plan>('company.plan', input)
        .then((p) => live && (setPlan(p), setPlanError(null)))
        .catch((e) => live && (setPlan(null), setPlanError(clean(e))))
    }, 250)
    return () => {
      live = false
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const ready = !!plan && !plan.clashes.length && !busy
  const why = !name.trim() ? 'Give the company a name' : planError ? planError : !plan ? 'Working out what it would create…' : plan.clashes.length ? `${plan.clashes.join(', ')} already exist; pick another name` : '⌘↩'
  const create = async () => {
    setBusy(true)
    setError(null)
    try {
      const made = await window.neurath.call<Plan>('company.create', input)
      if (made.lead) onMade(made.lead)
      else onClose()
    } catch (e) {
      setError(clean(e))
      setBusy(false)
    }
  }
  return (
    <div className="scrim" onMouseDown={onClose}>
      <form
        className="dialog new-orch"
        role="dialog"
        aria-modal="true"
        aria-label="New company"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          if (ready) void create()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.metaKey && ready) {
            e.preventDefault()
            void create()
          }
        }}
      >
        <h2 className="dialog-title">New company</h2>
        <p className="dialog-lead">A spinout with its own C-suite on devbox, like ours: a COO who reports to Jarvis weekly, a CTO with two judges, and a CRO. Spend starts at $0.</p>
        <label className="new-orch-field">
          <span>Name</span>
          <input className="input" autoFocus value={name} maxLength={28} placeholder="Gridex" data-action="local" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="new-orch-field">
          <span>What it does</span>
          <textarea className="input" rows={3} value={about} placeholder="One or two lines: the product and its first milestone" data-action="local" onChange={(e) => setAbout(e.target.value)} />
        </label>
        <label className="new-orch-field">
          <span>Folder on devbox (optional)</span>
          <input className="input" value={folder} placeholder="~/Desktop/<name>" spellCheck={false} data-action="local" onChange={(e) => setFolder(e.target.value)} />
        </label>
        {plan && (
          <pre className="small new-company-plan" aria-live="polite">
            {plan.summary}
          </pre>
        )}
        {planError && <p className="small context-rename-error" role="alert">{planError}</p>}
        {error && <p className="small context-rename-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <Button onClick={onClose}>Cancel</Button>
          <button type="submit" className="btn btn-primary" disabled={!ready} title={why}>
            {busy ? 'Creating…' : 'Create company'}
          </button>
        </div>
      </form>
    </div>
  )
}
