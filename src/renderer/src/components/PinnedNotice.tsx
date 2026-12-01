import { useEffect, useState } from 'react'
import { Icon } from '@/components/icons'
import { NOTE_PINNED_EVENT, openNote } from '@/data/learn-notes'
import { usePresence } from '@/data/motion'
import type { LearnNote } from '../../../shared/learn-notes'
import '../styles/learn-notes.css'

export function PinnedNotice() {
  const [note, setNote] = useState<LearnNote | null>(null)
  const shown = usePresence(note)
  useEffect(() => {
    let timer = 0
    const on = (e: Event) => {
      setNote((e as CustomEvent<LearnNote>).detail)
      clearTimeout(timer)
      timer = window.setTimeout(() => setNote(null), 5000)
    }
    window.addEventListener(NOTE_PINNED_EVENT, on)
    return () => {
      window.removeEventListener(NOTE_PINNED_EVENT, on)
      clearTimeout(timer)
    }
  }, [])
  const n = shown.shown
  if (!n) return null
  return (
    <div className={`pinned-notice${shown.leaving ? ' is-leaving' : ''}`} role="status">
      <Icon name="check" size={13} />
      <span className="pinned-notice-text" title={n.title}>
        Pinned to <b>{n.folder}</b>
      </span>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => {
          openNote(n.id)
          setNote(null)
        }}
      >
        Open note
      </button>
    </div>
  )
}
