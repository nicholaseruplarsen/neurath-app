import { updatePersistent } from './persist'

export interface NotesFloatState {
  open: boolean
  at: { x: number; y: number } | null
  size: { w: number; h: number } | null
}

export const NOTES_FLOAT_KEY = 'learn.notes.float'
export const NOTES_WINDOW_ID = 'learn-notes'
export const OPEN_SOURCE_KEY = 'learn.notes.openSource'
export const NOTES_FLOAT_INITIAL: NotesFloatState = { open: false, at: null, size: null }
export const NOTES_FLOAT_W = 720
export const NOTES_FLOAT_H = 460

export function setNotesFloat(open: boolean | 'toggle'): boolean {
  let now = false
  updatePersistent<NotesFloatState>(NOTES_FLOAT_KEY, NOTES_FLOAT_INITIAL, (s) => {
    now = open === 'toggle' ? !s.open : open
    return { ...s, open: now }
  })
  return now
}
