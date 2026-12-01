import { findingDate } from '@/data/notes'
import type { KbPostInfo } from '../../../shared/kb'
import '@/styles/notes-posts.css'

export function FindingBadge({ p, dated = true }: { p: KbPostInfo; dated?: boolean }) {
  const v = p.verdict ?? 'open'
  const d = dated ? findingDate(p) : null
  return (
    <>
      {d && <span className="notes-row-date muted">{d}</span>}
      <span className={`notes-verdict is-${v}`} title={p.verdict ? `Finding: ${v}` : 'Finding without a verdict key yet, shown as open'}>
        {v}
      </span>
    </>
  )
}
