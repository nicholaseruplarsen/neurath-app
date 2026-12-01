import { useEffect, useState } from 'react'
import { loadPersistent, updatePersistent } from './persist'
import { requestFocus } from './requests'
import { everyVisible } from './visible'
import { belowKey, openBelowInPane, openTaskInPane } from './task-links'
import { normalise, type LearnNote, type NoteSource, type NotesStore } from '../../../shared/learn-notes'

export const NOTES_VIEW_KEY = 'learn.view'
export const NOTES_FOLDER_KEY = 'learn.notes.folder'
export const NOTES_SELECTED_KEY = 'learn.notes.selected'
export const NOTE_PINNED_EVENT = 'neurath:note-pinned'

let store: NotesStore = normalise(null)
let loaded = false
let error: string | null = null
const listeners = new Set<() => void>()
const tell = () => { for (const l of listeners) l() }

export async function refreshNotes(onlyIfChanged = false): Promise<void> {
  const before = onlyIfChanged ? JSON.stringify(store) : null
  try {
    store = await window.neurath.call<NotesStore>('learnNotes.list')
    error = null
  } catch (e) {
    if (onlyIfChanged) return
    error = e instanceof Error ? e.message : String(e)
  }
  loaded = true
  if (before === null || before !== JSON.stringify(store)) tell()
}

const WATCH_MS = 1500
let rev: number | null = null
let stopWatch: (() => void) | null = null
async function look(): Promise<void> {
  const r = await window.neurath.call<number>('learnNotes.rev').catch(() => null)
  if (r === null) return refreshNotes(true)
  if (r === rev) return
  const first = rev === null
  rev = r
  if (!first) await refreshNotes()
}

export function useNotes(): { store: NotesStore; loaded: boolean; error: string | null } {
  const [, bump] = useState(0)
  useEffect(() => {
    const l = () => bump((n) => n + 1)
    listeners.add(l)
    void refreshNotes()
    if (!stopWatch) {
      void look()
      stopWatch = everyVisible(() => void look(), WATCH_MS, false, true)
    }
    return () => {
      listeners.delete(l)
      if (!listeners.size && stopWatch) {
        stopWatch()
        stopWatch = null
        rev = null
      }
    }
  }, [])
  return { store, loaded, error }
}

export async function notesCall<T>(method: string, ...args: unknown[]): Promise<T> {
  const out = await window.neurath.call<T>(method, ...args)
  await refreshNotes()
  return out
}

export function sourceOf(node: Node | null | undefined): NoteSource | null {
  const el = node instanceof Element ? node : node?.parentElement
  const msg = el?.closest<HTMLElement>('.t-msg, .pc-msg')
  const index = Number(msg?.closest<HTMLElement>('[data-index]')?.dataset.index)
  const d = msg?.dataset
  if (!d?.chat || !Number.isInteger(index)) return null
  return { chat: d.chat, index, provider: d.provider || undefined, from: d.sender || d.from || undefined, at: d.at || undefined }
}

export const TITLE_FOCUS_EVENT = 'neurath:note-title-focus'
let titleFocusFor: string | null = null

export function focusNoteTitle(id: string): void {
  titleFocusFor = id
  updatePersistent<string | null>(NOTES_SELECTED_KEY, null, id)
  window.dispatchEvent(new CustomEvent(TITLE_FOCUS_EVENT, { detail: id }))
}

export function takeTitleFocus(id: string): boolean {
  if (titleFocusFor !== id) return false
  titleFocusFor = null
  return true
}

export async function newNote(folder?: string | null): Promise<LearnNote> {
  const at = folder ?? loadPersistent<string | null>(NOTES_FOLDER_KEY, null)
  const note = await notesCall<LearnNote>('learnNotes.pin', { text: '', blank: true, folder: at && at !== 'Recently Deleted' ? at : undefined })
  updatePersistent<string | null>(NOTES_FOLDER_KEY, null, note.folder)
  updatePersistent(NOTES_QUERY_KEY, '', '')
  focusNoteTitle(note.id)
  return note
}

export const NOTES_QUERY_KEY = 'learn.notes.query'
export const NOTES_LIST_HIDDEN_KEY = 'learn.notes.listHidden'

export async function pinToNotes(text: string, source: NoteSource | null): Promise<LearnNote> {
  const folder = loadPersistent<string | null>(NOTES_FOLDER_KEY, null) ?? undefined
  const note = await notesCall<LearnNote>('learnNotes.pin', { text, source, folder: folder === 'Recently Deleted' ? undefined : folder })
  window.dispatchEvent(new CustomEvent(NOTE_PINNED_EVENT, { detail: note }))
  return note
}

export function openNote(id: string | null): void {
  updatePersistent(NOTES_VIEW_KEY, 'app', 'notes')
  if (id) {
    const n = store.notes.find((x) => x.id === id)
    if (n) updatePersistent<string | null>(NOTES_FOLDER_KEY, null, n.folder)
    updatePersistent<string | null>(NOTES_SELECTED_KEY, null, id)
  }
  if (!window.location.hash.startsWith('#/learn')) window.location.hash = '/learn'
}

export function openSource(s: NoteSource): void {
  if (/^#\/float\//.test(window.location.hash)) {
    updatePersistent<{ source: NoteSource; at: number } | null>('learn.notes.openSource', null, { source: s, at: Date.now() })
    void window.neurath.float?.focusMain()
    return
  }
  const docked = loadPersistent<string | null>('learn.grid.selected', null)
  const below = loadPersistent<string | null>(belowKey('learn'), null)
  if (docked !== s.chat && below !== s.chat) {
    if (docked) openBelowInPane(s.chat, 'learn')
    else openTaskInPane({ id: s.chat, title: s.from ?? '', cwd: '' }, false, 'learn')
  }
  if (!window.location.hash.startsWith('#/learn')) window.location.hash = '/learn'
  setTimeout(() => requestFocus(s.chat, s.index), 300)
}
