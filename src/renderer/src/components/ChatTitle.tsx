import { useEffect, useState } from 'react'
import { plainError } from '@/data/floating-chat'
import { Icon } from '@/components/icons'

export function ChatTitle({ title, className, rename, blocked, shown = (t) => t, button = false }: { title: string; className: string; rename?: (title: string) => Promise<unknown>; blocked?: string; shown?: (title: string) => string; button?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    if (saved !== null && title === saved) setSaved(null)
  }, [title, saved])
  useEffect(() => {
    if (!note) return
    const t = setTimeout(() => setNote(null), 4000)
    return () => clearTimeout(t)
  }, [note])
  const name = saved ?? title
  const save = () => {
    if (draft === null) return
    const next = draft.trim()
    setDraft(null)
    if (!next || next === name || !rename) return
    setSaved(next)
    rename(next).catch((e: Error) => {
      setSaved(null)
      setNote(`Couldn’t rename it: ${plainError(e)}`)
    })
  }
  if (draft !== null)
    return (
      <input
        className={`${className} input chat-title-input`}
        autoFocus
        aria-label="Chat name"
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
  const start = () => {
    window.getSelection()?.removeAllRanges()
    if (rename) setDraft(name)
    else setNote(blocked ?? 'This chat can’t be renamed')
  }
  return (
    <>
      <span
        className={`${className} chat-title${rename ? ' is-renamable' : ''}`}
        title={note ?? (rename ? `${name}\nDouble-click to rename` : blocked ? `${name}\n${blocked}` : name)}
        onMouseDown={(e) => {
          if (e.detail !== 2 || e.button !== 0) return
          e.preventDefault()
          e.stopPropagation()
          start()
        }}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        {note ? <span className="chat-title-note">{note}</span> : shown(name)}
      </span>
      {button && (
        <button
          type="button"
          className="icon-btn chat-title-edit"
          aria-label="Rename this chat"
          title={rename ? 'Rename this chat' : blocked ?? 'This chat can’t be renamed'}
          onClick={(e) => {
            e.stopPropagation()
            start()
          }}
        >
          <Icon name="edit" size={13} />
        </button>
      )}
    </>
  )
}
