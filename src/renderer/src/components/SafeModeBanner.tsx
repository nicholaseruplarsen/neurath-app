import { useState } from 'react'
import { keepSafeLayout, restoreLayout, safeBackup } from '@/safe-mode'

export function SafeModeBanner() {
  const [backup, setBackup] = useState(safeBackup)
  if (!backup) return null
  const n = Object.keys(backup.keys).length
  return (
    <div className="safe-mode-banner" role="status">
      <span>
        Safe mode: the window opened with the default layout. {n ? `${n} layout ${n === 1 ? 'setting is' : 'settings are'} set aside (pop-outs, chat tabs, side panes).` : 'Nothing was set aside.'}
      </span>
      <button type="button" className="btn" onClick={restoreLayout} disabled={!n} title={n ? 'Bring back the pop-outs, tabs and panes, then reload' : 'Nothing was set aside'}>
        Restore layout
      </button>
      <button
        type="button"
        className="btn"
        onClick={() => {
          keepSafeLayout()
          setBackup(null)
        }}
      >
        Keep this layout
      </button>
    </div>
  )
}
