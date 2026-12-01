import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui'
import { LiveMarkdown } from '@/components/LiveMarkdown'
import type { EditorView } from '@codemirror/view'
import { PaneResizer } from '@/components/PaneResizer'
import { usePersistentState } from '@/data/persist'
import { askConfirm, askName, menuError, type MenuItem } from '@/data/menu'
import { CONTEXT_ITEMS_EVENT } from '@/data/closed-cards'
import { clockTime } from '@/data/sessions'
import { NOTES_LIST_HIDDEN_KEY, NOTES_FOLDER_KEY, NOTES_QUERY_KEY, NOTES_SELECTED_KEY, TITLE_FOCUS_EVENT, focusNoteTitle, newNote, notesCall, openSource, refreshNotes, takeTitleFocus, useNotes } from '@/data/learn-notes'
import { setNotesFloat } from '@/data/notes-float'
import { newIds } from '@/data/live-md'
import { DELETED, folderCounts, groupNotes, matches, previewOf, type LearnNote } from '../../../shared/learn-notes'

const fail = (e: unknown) => menuError(e)

const listTime = (iso: string, now: Date) => {
  const d = new Date(iso)
  const today = d.toDateString() === now.toDateString()
  return today ? clockTime(iso) : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'numeric', year: 'numeric' })
}

const fullTime = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })

function Editor({ note, highlight }: { note: LearnNote; highlight: string }) {
  const [title, setTitle] = useState(note.title)
  const [body, setBody] = useState(note.body)
  const [state, setState] = useState<'saved' | 'saving' | string>('saved')
  const editor = useRef<EditorView | null>(null)
  const titleRef = useRef<HTMLTextAreaElement | null>(null)
  const timer = useRef(0)
  const pending = useRef(false)
  const sent = useRef(note.body)
  const titleFocused = useRef(false)
  useEffect(() => {
    if (pending.current || note.body === sent.current) return
    sent.current = note.body
    setBody(note.body)
  }, [note.body])
  useEffect(() => {
    if (!titleFocused.current) setTitle(note.title)
  }, [note.title])
  useEffect(() => {
    const focus = () => {
      if (!takeTitleFocus(note.id)) return
      requestAnimationFrame(() => (titleRef.current?.focus(), titleRef.current?.select()))
    }
    focus()
    window.addEventListener(TITLE_FOCUS_EVENT, focus)
    return () => window.removeEventListener(TITLE_FOCUS_EVENT, focus)
  }, [note.id])
  const save = (change: { title?: string; body?: string }) => {
    setState('saving')
    if (change.body !== undefined) sent.current = change.body
    notesCall('learnNotes.update', { id: note.id, ...change }).then(
      () => setState('saved'),
      (e: unknown) => setState(e instanceof Error ? e.message : String(e))
    )
  }
  const latest = useRef(body)
  const changeBody = (v: string) => {
    latest.current = v
    setBody(v)
    pending.current = true
    clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, 600)
  }
  const flush = () => {
    clearTimeout(timer.current)
    if (!pending.current) return
    pending.current = false
    if (latest.current !== sent.current) save({ body: latest.current })
  }
  const flushRef = useRef(flush)
  flushRef.current = flush
  useEffect(() => () => flushRef.current(), [])
  const deleted = note.folder === DELETED
  const s = note.source
  return (
    <article className="ln-editor" aria-label={note.title}>
      <div className="ln-editor-bar">
        <span className="muted small">{fullTime(note.updated)}</span>
        <span className="muted small ln-save" title={state !== 'saved' && state !== 'saving' ? state : undefined}>
          {state === 'saving' ? 'Saving…' : state === 'saved' ? '' : `Couldn’t save: ${state}`}
        </span>
        {deleted && (
          <Button small onClick={() => notesCall('learnNotes.restore', note.id).catch(fail)}>
            Restore to {note.deletedFrom ?? 'its folder'}
          </Button>
        )}
      </div>
      <textarea
        ref={titleRef}
        className="input-bare ln-title"
        data-action="local"
        aria-label="Title"
        placeholder="Title"
        rows={1}
        title={deleted ? undefined : 'Click to rename'}
        value={title}
        readOnly={deleted}
        onFocus={() => (titleFocused.current = true)}
        onChange={(e) => setTitle(e.target.value.replace(/\s*\n\s*/g, ' '))}
        onBlur={() => {
          titleFocused.current = false
          if (title.trim() && title.trim() !== note.title) save({ title })
          else setTitle(note.title)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            editor.current?.focus()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            setTitle(note.title)
            requestAnimationFrame(() => titleRef.current?.blur())
          }
        }}
      />
      <div className="ln-body" data-action="local">
        <LiveMarkdown
          label="Note text: markdown, $…$ for math. The part under the cursor shows its source."
          value={body}
          onChange={changeBody}
          onBlur={flush}
          readOnly={deleted}
          placeholder={deleted ? '' : 'Write here. **bold**, - lists, $…$ for math'}
          viewRef={editor}
          highlight={highlight}
        />
      </div>
      {s && (
        <footer className="ln-source">
          <Icon name="chat" size={13} />
          <span className="muted small">
            From {s.from ?? 'a chat'}
            {s.at ? ` · ${fullTime(s.at)}` : ''}
          </span>
          <Button small onClick={() => openSource(s)}>
            Open message
          </Button>
        </footer>
      )}
    </article>
  )
}

export function LearnNotes({ compact = false }: { compact?: boolean }) {
  const { store, loaded, error } = useNotes()
  const [folder, setFolder] = usePersistentState<string | null>(NOTES_FOLDER_KEY, null)
  const [selected, setSelected] = usePersistentState<string | null>(NOTES_SELECTED_KEY, null)
  const [query, setQuery] = usePersistentState<string>(NOTES_QUERY_KEY, '')
  const [foldersW, setFoldersW] = usePersistentState<number | null>('learn.notes.foldersWidth', null)
  const [listW, setListW] = usePersistentState<number | null>('learn.notes.listWidth', null)
  const [listHidden, setListHidden] = usePersistentState<boolean>(NOTES_LIST_HIDDEN_KEY, false)
  const listToggle = (
    <button type="button" className="btn btn-ghost btn-sm ln-list-toggle" title={listHidden ? 'Show note list' : 'Hide note list'} aria-label={listHidden ? 'Show note list' : 'Hide note list'} aria-pressed={!listHidden} onClick={() => setListHidden(!listHidden)}>
      <Icon name="sidebar" size={14} />
    </button>
  )
  const root = useRef<HTMLDivElement | null>(null)
  const search = useRef<HTMLInputElement | null>(null)
  const now = new Date()
  const counts = folderCounts(store)
  const current = folder && (store.folders.includes(folder) || folder === DELETED) ? folder : store.folders[0]
  const shown = useMemo(() => store.notes.filter((n) => (query.trim() ? n.folder !== DELETED || current === DELETED : n.folder === current) && matches(n, query)), [store, current, query])
  const groups = groupNotes(shown, now)
  const flat = groups.flatMap((g) => g.notes)
  const note = flat.find((n) => n.id === selected) ?? flat[0] ?? null
  const [opened, setOpened] = useState<string | null>(note?.id ?? null)
  const lag = useRef(false)
  useEffect(() => {
    const id = note?.id ?? null
    const keyed = lag.current
    lag.current = false
    if (!keyed) return setOpened(id)
    const t = window.setTimeout(() => setOpened(id), 120)
    return () => clearTimeout(t)
  }, [note?.id])
  const openNote = flat.find((n) => n.id === opened) ?? note
  const folders = [...store.folders, ...(counts[DELETED] ? [DELETED] : [])]
  const seen = useRef<Set<string> | null>(null)
  const fresh = useRef(new Map<string, number>())
  const ids = store.notes.map((n) => n.id)
  for (const id of newIds(seen.current, ids)) fresh.current.set(id, Date.now())
  useEffect(() => {
    if (loaded) seen.current = new Set(ids)
  })
  const isFresh = (id: string) => (fresh.current.get(id) ?? 0) > Date.now() - 600

  const newFolder = () =>
    askName({
      title: 'New folder',
      value: '',
      save: async (name) => {
        await notesCall('learnNotes.folder', { op: 'add', name })
        setFolder(name)
      }
    })
  const renameFolder = (name: string) =>
    askName({
      title: 'Rename folder',
      value: name,
      save: async (to) => {
        await notesCall('learnNotes.folder', { op: 'rename', name, to })
        if (current === name) setFolder(to)
      }
    })
  const deleteFolder = (name: string) =>
    askConfirm({
      title: `Delete “${name}”?`,
      note: `Its ${counts[name] ?? 0} notes move to ${DELETED}, where you can restore them.`,
      action: 'Delete folder',
      run: async () => {
        await notesCall('learnNotes.folder', { op: 'remove', name })
        if (current === name) setFolder(null)
      }
    })
  const canAdd = current !== DELETED
  const addNote = () => void newNote(canAdd ? current : null).catch(fail)
  const addRef = useRef(addNote)
  addRef.current = addNote
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'n') return
      const inside = document.activeElement?.closest('.ln')
      if (inside ? inside !== root.current : compact) return
      e.preventDefault()
      e.stopPropagation()
      addRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [compact])
  const deleteNote = (n: LearnNote) => {
    const go = () => notesCall('learnNotes.remove', n.id).catch(fail)
    if (n.folder !== DELETED) return void go()
    askConfirm({ title: `Delete “${n.title}” for good?`, note: 'This can’t be undone.', action: 'Delete', run: async () => void (await go()) })
  }

  useEffect(() => {
    const el = root.current
    if (!el) return
    const add = (e: Event) => {
      const t = e.target as HTMLElement
      const items: MenuItem[] = []
      const f = t.closest<HTMLElement>('[data-folder]')?.dataset.folder
      const id = t.closest<HTMLElement>('[data-note]')?.dataset.note
      const n = id ? store.notes.find((x) => x.id === id) : null
      if (f && f !== DELETED) items.push({ label: 'Rename folder…', key: 'r', run: () => renameFolder(f) }, { label: 'Delete folder…', key: 'd', danger: true, run: () => deleteFolder(f) })
      if (n) {
        items.push({ label: 'Open', key: 'o', run: () => setSelected(n.id) })
        if (n.folder !== DELETED) items.push({ label: 'Rename', key: 'r', run: () => focusNoteTitle(n.id) })
        if (n.source) items.push({ label: 'Open message', key: 'm', run: () => openSource(n.source!) })
        items.push({ label: 'Copy as Markdown', key: 'c', run: () => navigator.clipboard.writeText(n.body) })
        if (n.folder === DELETED) items.push({ label: 'Restore', key: 'e', run: () => notesCall('learnNotes.restore', n.id).catch(fail) })
        else
          items.push({
            label: 'Move to',
            items: store.folders.filter((x) => x !== n.folder).map((x) => ({ label: x, run: () => notesCall('learnNotes.update', { id: n.id, folder: x }).catch(fail) }))
          })
        items.push({ label: n.folder === DELETED ? 'Delete for good…' : 'Delete', key: 'd', danger: true, separator: true, run: () => deleteNote(n) })
      }
      if (!f && !n) items.push({ label: 'New note', key: 'n', run: addNote }, { label: 'New folder…', key: 'f', run: newFolder })
      ;(e as CustomEvent<{ items: MenuItem[] }>).detail.items.push(...items)
    }
    el.addEventListener(CONTEXT_ITEMS_EVENT, add)
    return () => el.removeEventListener(CONTEXT_ITEMS_EVENT, add)
  })

  const listKeys = (e: KeyboardEvent<HTMLElement>, ids: string[], at: string | null, pick: (id: string) => void) => {
    const i = at ? ids.indexOf(at) : -1
    const to = e.key === 'ArrowDown' ? Math.min(ids.length - 1, i + 1) : e.key === 'ArrowUp' ? Math.max(0, i - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : -2
    if (to === -2 || !ids.length) return
    e.preventDefault()
    pick(ids[to])
    requestAnimationFrame(() => e.currentTarget?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus())
  }

  return (
    <div className={`ln${compact ? ' is-compact' : ''}`} ref={root} onKeyDown={(e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'f') {
        e.preventDefault()
        search.current?.focus()
      }
    }}>
      <nav className="ln-folders" aria-label="Folders" style={foldersW ? { width: foldersW } : undefined}>
        <div className="ln-col-head">
          <span>Folders</span>
          <button type="button" className="btn btn-ghost btn-sm" title="New folder" aria-label="New folder" onClick={newFolder}>
            <Icon name="plus" size={14} />
          </button>
        </div>
        <ul role="listbox" aria-label="Folders" onKeyDown={(e) => listKeys(e, folders, current, setFolder)}>
          {folders.map((f) => (
            <li key={f} role="option" aria-selected={f === current} tabIndex={f === current ? 0 : -1} data-folder={f} className="ln-folder" onClick={() => (setFolder(f), setQuery(''))}>
              <Icon name={f === DELETED ? 'trash' : 'folder'} size={14} />
              <span className="ln-folder-name" title={f}>{f}</span>
              <span className="ln-count">{counts[f] ?? 0}</span>
            </li>
          ))}
        </ul>
        <PaneResizer setWidth={setFoldersW} label="Resize folders" flip min={150} />
      </nav>
      {!listHidden && <section className="ln-list" aria-label="Notes" style={listW ? { width: listW } : undefined}>
        <div className="ln-col-head ln-list-head">
          {listToggle}
          <div className="ln-list-title">
            <h2 title={current}>{query.trim() ? 'Search' : current}</h2>
            <span className="muted small">{flat.length} {flat.length === 1 ? 'note' : 'notes'}</span>
          </div>
          <select className="input ln-folder-select" aria-label="Folder" value={current} onChange={(e) => (setFolder(e.target.value), setQuery(''))}>
            {folders.map((f) => (
              <option key={f} value={f}>
                {f} ({counts[f] ?? 0})
              </option>
            ))}
          </select>
          <button type="button" className="btn btn-ghost btn-sm" title={`New note in ${current} (⌘N)`} aria-label="New note" onClick={addNote}>
            <Icon name="edit" size={14} />
          </button>
          {!compact && (
            <button type="button" className="btn btn-ghost btn-sm" title="Pop out: Notes in a small floating window over any screen" aria-label="Pop out Notes" onClick={() => setNotesFloat(true)}>
              <Icon name="external" size={14} />
            </button>
          )}
        </div>
        <label className="ln-search">
          <Icon name="search" size={13} />
          <input
            ref={search}
            className="input"
            placeholder="Search all notes"
            aria-label="Search notes"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.preventDefault()
                setQuery('')
              }
            }}
          />
        </label>
        <div className="ln-list-scroll" role="listbox" aria-label="Notes" onKeyDown={(e) => listKeys(e, flat.map((n) => n.id), note?.id ?? null, (id) => ((lag.current = true), setSelected(id)))}>
          {error && !store.notes.length && (
            <div className="ln-empty">
              <p>Couldn’t load notes: {error}</p>
              <Button small onClick={() => void refreshNotes()}>Retry</Button>
            </div>
          )}
          {!error && loaded && !flat.length && (
            <p className="ln-empty muted">
              {query.trim() ? `No notes match “${query.trim()}”.` : 'No notes here yet. Select text in any chat message and choose Pin to notes (⌥⌘P), or right-click a message.'}
            </p>
          )}
          {groups.map((g) => (
            <div key={g.label} className="ln-group">
              <h3>{g.label}</h3>
              {g.notes.map((n) => (
                <div
                  key={n.id}
                  role="option"
                  aria-selected={n.id === note?.id}
                  tabIndex={n.id === note?.id ? 0 : -1}
                  data-note={n.id}
                  className={isFresh(n.id) ? 'ln-row is-new' : 'ln-row'}
                  onClick={() => setSelected(n.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Delete' || e.key === 'Backspace') {
                      e.preventDefault()
                      deleteNote(n)
                    }
                  }}
                >
                  <b className="ln-row-title" title={n.title}>{n.title}</b>
                  <span className="ln-row-sub">
                    <span className="ln-row-time">{listTime(n.updated, now)}</span>
                    <span className="muted" title={previewOf(n)}>{previewOf(n)}</span>
                  </span>
                  {query.trim() && <span className="muted small ln-row-folder"><Icon name="folder" size={11} /> {n.folder}</span>}
                </div>
              ))}
            </div>
          ))}
        </div>
        <PaneResizer setWidth={setListW} label="Resize note list (drag past the edge to hide)" flip min={260} onSnap={() => setListHidden(true)} />
      </section>}
      <div className={`ln-detail${listHidden ? ' is-list-hidden' : ''}`}>
        {listHidden && <div className="ln-detail-toggle">{listToggle}</div>}
        {openNote ? <Editor key={openNote.id} note={openNote} highlight={query} /> : <p className="ln-empty muted">{loaded ? 'Pick a note.' : 'Loading notes…'}</p>}
      </div>
    </div>
  )
}
