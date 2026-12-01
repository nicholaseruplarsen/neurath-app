import { useEffect, useState } from 'react'
import { setNotes, notesKey, loadNotes } from '@/data/agent-notes'
import { polledAnswer } from '@/data/polled'
import { clean } from '@/data/clean-line'

export function PurposeLine({ id, purpose, text }: { id: string; purpose: string; text: string }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    if (saved !== null && purpose === saved) setSaved(null)
  }, [purpose, saved])
  useEffect(() => {
    if (!note) return
    const t = setTimeout(() => setNote(null), 4000)
    return () => clearTimeout(t)
  }, [note])
  const current = saved ?? purpose
  const save = () => {
    if (draft === null) return
    const next = draft.trim()
    setDraft(null)
    if (next === current) return
    setSaved(next)
    setNotes(id, 'purpose', next).then(
      () => void polledAnswer(notesKey(id), loadNotes(id), true).catch(() => {}).finally(() => setSaved(null)),
      (e: Error) => {
        setSaved(null)
        setNote(`Purpose not saved: ${e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`)
      }
    )
  }
  if (draft !== null)
    return (
      <input
        className="input hxl-chat-subtitle hxl-purpose-input no-drag"
        autoFocus
        aria-label="Purpose"
        data-action="agents.setNotes"
        placeholder="What this agent is for"
        value={draft}
        maxLength={200}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') {
            e.preventDefault()
            save()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            setDraft(null)
          }
        }}
      />
    )
  const shown = saved !== null ? (saved ? clean(saved, 400) : text) : text
  return (
    <span
      className={`hxl-chat-subtitle is-editable no-drag${shown ? '' : ' is-empty'}`}
      title={note ?? `${current ? 'Its purpose, from its profile' : 'No purpose set yet'}\nDouble-click to edit`}
      onMouseDown={(e) => {
        if (e.detail !== 2 || e.button !== 0) return
        e.preventDefault()
        e.stopPropagation()
        window.getSelection()?.removeAllRanges()
        setDraft(current)
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {note ?? (shown || 'Add a purpose')}
    </span>
  )
}
