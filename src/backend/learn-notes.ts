import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { changeNote, folderOp, normalise, pinNote, removeNote, restoreNote, type FolderOp, type LearnNote, type NoteChange, type NotesStore, type PinNoteRequest } from '../shared/learn-notes'

const file = (dir: string) => join(dir, 'learn-notes.json')

function read(dir: string): NotesStore {
  if (!existsSync(file(dir))) return normalise(null)
  return normalise(JSON.parse(readFileSync(file(dir), 'utf8')))
}

function write(dir: string, s: NotesStore): void {
  const tmp = `${file(dir)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(s, null, 1))
  renameSync(tmp, file(dir))
}

const now = () => new Date().toISOString()

export const learnNotes = {
  list: (dir: string): NotesStore => read(dir),
  rev: (dir: string): number => (existsSync(file(dir)) ? statSync(file(dir)).mtimeMs : 0),
  pin(dir: string, r: PinNoteRequest): LearnNote {
    const { store, note } = pinNote(read(dir), r, randomUUID(), now())
    write(dir, store)
    return note
  },
  update(dir: string, c: NoteChange): LearnNote {
    const { store, note } = changeNote(read(dir), c, now())
    write(dir, store)
    return note
  },
  remove(dir: string, id: string): { gone: boolean } {
    const { store, gone } = removeNote(read(dir), String(id ?? ''), now())
    write(dir, store)
    return { gone }
  },
  restore(dir: string, id: string): LearnNote {
    const { store, note } = restoreNote(read(dir), String(id ?? ''), now())
    write(dir, store)
    return note
  },
  folder(dir: string, f: FolderOp): NotesStore {
    const store = folderOp(read(dir), f)
    write(dir, store)
    return store
  }
}
