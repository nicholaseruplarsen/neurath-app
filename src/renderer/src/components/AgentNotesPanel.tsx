import { useEffect, useRef, useState } from 'react'
import { MessageContent } from '@/components/MessageContent'
import { restoreNotes, setNotes, useAgentNotes } from '@/data/agent-notes'
import { ago } from '@/data/inbox'
import { JarvisMemoryList } from '@/components/JarvisMemoryList'
import { NOTE_SECTIONS, SECTION_ABOUT, SECTION_LABEL, type NoteEdit, type NoteSection } from '../../../shared/agent-notes'

export function AgentNotesPanel({ id, cwd, jarvis }: { id: string; cwd?: string; jarvis?: boolean }) {
  const { value: notes, error, reload } = useAgentNotes(id)
  const [editing, setEditing] = useState<NoteSection | null>(null)
  const [history, setHistory] = useState<NoteSection | null>(null)
  if (!notes)
    return (
      <p className="muted">
        {error ? (
          <>
            Can’t read this agent’s notes: {error}{' '}
            <button type="button" className="btn btn-sm" onClick={() => void reload()}>
              Retry
            </button>
          </>
        ) : (
          'Reading its notes…'
        )}
      </p>
    )
  return (
    <div className="an-notes">
      {NOTE_SECTIONS.map((s) => {
        const cur = notes.sections[s]
        const edits = notes.history.filter((e) => e.section === s)
        return (
          <section key={s} className={`ap-section an-section${s === 'goal' ? ' is-goal' : ''}`}>
            <header className="an-head">
              <h2>{SECTION_LABEL[s]}</h2>
              {cur && (
                <span className="an-by muted" title={cur.at}>
                  {cur.by}, {ago(cur.at)} ago
                </span>
              )}
              <span className="an-tools">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHistory(history === s ? null : s)} disabled={!edits.length} title={edits.length ? `${edits.length} edit${edits.length === 1 ? '' : 's'}: who and when, and restore` : 'No edits yet'} aria-expanded={history === s}>
                  History{edits.length ? ` (${edits.length})` : ''}
                </button>
                {editing !== s && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(s)}>
                    Edit
                  </button>
                )}
              </span>
            </header>
            {editing === s ? (
              <Editor
                initial={cur?.text ?? ''}
                placeholder={SECTION_ABOUT[s]}
                onCancel={() => setEditing(null)}
                onSave={async (text) => {
                  await setNotes(id, s, text)
                  setEditing(null)
                  await reload()
                }}
              />
            ) : cur ? (
              <div className="an-body" onDoubleClick={() => setEditing(s)} title="Double-click to edit">
                <MessageContent text={cur.text} cwd={cwd} />
              </div>
            ) : (
              <button type="button" className="an-empty muted" onClick={() => setEditing(s)}>
                {SECTION_ABOUT[s]} Click to write it.
              </button>
            )}
            {jarvis && s === 'memory' && <JarvisMemoryList />}
            {history === s && <History edits={edits} current={cur?.text ?? ''} onRestore={async (e) => {
              await restoreNotes(id, s, e.at)
              await reload()
            }} />}
          </section>
        )
      })}
    </div>
  )
}

function Editor({ initial, placeholder, onSave, onCancel }: { initial: string; placeholder: string; onSave: (text: string) => Promise<void>; onCancel: () => void }) {
  const [text, setText] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])
  const save = () => {
    setSaving(true)
    setError(null)
    onSave(text).catch((e: Error) => {
      setError(e.message)
      setSaving(false)
    })
  }
  return (
    <div className="an-editor">
      <textarea
        ref={ref}
        className="input an-text"
        value={text}
        placeholder={`${placeholder} Markdown: prose or bullets.`}
        rows={Math.min(18, Math.max(4, text.split('\n').length + 1))}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            onCancel()
          } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            save()
          }
        }}
      />
      <div className="an-editor-row">
        {error && <span className="an-error">{error}</span>}
        <span className="muted an-hint">⌘Enter saves · Esc cancels</span>
        <button type="button" className="btn btn-sm" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={saving || text === initial} title={text === initial ? 'Nothing changed' : 'Save; the old text stays in History'}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  )
}

function History({ edits, current, onRestore }: { edits: NoteEdit[]; current: string; onRestore: (e: NoteEdit) => Promise<void> }) {
  const [open, setOpen] = useState<string | null>(null)
  return (
    <ol className="an-history">
      {edits.map((e) => (
        <li key={e.at}>
          <div className="an-history-row">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(open === e.at ? null : e.at)} aria-expanded={open === e.at}>
              {e.by} · <span title={e.at}>{ago(e.at)} ago</span>
              {e.restored && <span className="muted"> · restored</span>}
              {!e.text.trim() && <span className="muted"> · cleared</span>}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={e.text === current} title={e.text === current ? 'This is the text now' : 'Put this version back (recorded as a new edit)'} onClick={() => void onRestore(e)}>
              Restore
            </button>
          </div>
          {open === e.at && <pre className="an-history-text">{e.text || '(empty)'}</pre>}
        </li>
      ))}
    </ol>
  )
}
