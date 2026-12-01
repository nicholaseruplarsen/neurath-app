import { useEffect, useState } from 'react'
import { pendingLabel, pendingTitle, restartNow, usePending } from '@/data/restart-now'

const SHOW_AFTER_MS = 4000

export function UpdateReady() {
  const p = usePending()
  const label = pendingLabel(p)
  const [since, setSince] = useState<number | null>(null)
  const [, tick] = useState(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => setSince((s) => (label ? (s ?? Date.now()) : null)), [label])
  const wait = since ? SHOW_AFTER_MS - (Date.now() - since) : 0
  useEffect(() => {
    if (wait <= 0) return
    const t = setTimeout(() => tick((n) => n + 1), wait + 50)
    return () => clearTimeout(t)
  }, [wait, since])
  if (!label || !since || wait > 0) return null
  return (
    <div className="restart-ready" role="status" aria-live="polite" title={pendingTitle(p)}>
      <span className="restart-ready-what">{label}</span>
      <button
        type="button"
        className="restart-ready-go"
        data-action="ui.restartNow"
        disabled={busy}
        aria-busy={busy}
        title="Fast-forward dev, restart the backend if needed and reload this window (same as ⌘R). Drafts are kept; sends on their way finish first."
        onClick={() => {
          setBusy(true)
          restartNow()
        }}
      >
        {busy ? 'Restarting…' : 'Restart now'}
      </button>
    </div>
  )
}
