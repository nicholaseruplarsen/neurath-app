import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const WAKE_NOTES = 50
const MAX_NOTE = 280
const MAX_HITS = 40

export const notesFile = (dir: string, chat: string) => join(dir, 'notes', `${chat}.txt`)

function lines(dir: string, chat: string): string[] {
  try {
    return readFileSync(notesFile(dir, chat), 'utf8').split('\n').filter(Boolean)
  } catch {
    return []
  }
}

const stamp = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export function writeNote(dir: string, chat: string, text: string): { noted: string; count: number } {
  const t = text.replace(/\s+/g, ' ').trim()
  if (!t) throw new Error('Nothing to note')
  if (t.length > MAX_NOTE) throw new Error(`A note is one line of at most ${MAX_NOTE} characters; this one has ${t.length}. Shorten it, or split it into two notes.`)
  const line = `${stamp(new Date())} ${t}`
  mkdirSync(join(dir, 'notes'), { recursive: true })
  appendFileSync(notesFile(dir, chat), `${line}\n`)
  return { noted: line, count: lines(dir, chat).length }
}

export function searchNotes(dir: string, chat: string, query: string): { total: number; matches: number; notes: string[] } {
  const all = lines(dir, chat)
  const q = query.trim()
  if (!q) throw new Error('Search for something: a word, a few words, or a regular expression')
  let test: (s: string) => boolean
  try {
    const re = new RegExp(q, 'i')
    test = (s) => re.test(s)
  } catch {
    const words = q.toLowerCase().split(/\s+/)
    test = (s) => words.every((w) => s.toLowerCase().includes(w))
  }
  const hits = all.map((s, i) => `#${i + 1} ${s}`).filter((_, i) => test(all[i])).reverse()
  return { total: all.length, matches: hits.length, notes: hits.slice(0, MAX_HITS) }
}

const NOTE_TOOL = {
  name: 'note',
  description: `Append one line to your own notes log, kept forever and never edited. After your context is compacted, your newest ${WAKE_NOTES} notes are put back word for word; search_notes finds any older one. One fact a line, at most ${MAX_NOTE} characters, with the ids, names, numbers and paths that make it usable later.`,
  inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }
}
const SEARCH_TOOL = {
  name: 'search_notes',
  description: 'Search every note you have written, newest first (at most 40 shown): a regular expression, case-insensitive, or a few words that must all appear.',
  inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }
}
export const NOTE_TOOLS = [NOTE_TOOL, SEARCH_TOOL]

export function callNoteTool(dir: string, chat: string, name: string, a: Record<string, unknown>): unknown {
  if (name === 'note') return writeNote(dir, chat, String(a.text ?? ''))
  if (name === 'search_notes') return searchNotes(dir, chat, String(a.query ?? ''))
  return undefined
}

export const NOTES_PROMPT = `Your notes: compaction loses details, so call note as you go for what you'd need later and couldn't look up: a decision or preference of the user's, an approval, who does what (names with chat or task ids), where something lives, a number, a promise, a mistake not to repeat. One line each; no progress chatter or what a board or file keeps. After a compaction your newest ${WAKE_NOTES} come back in <your-notes>; for anything older, search_notes before answering from memory.`

const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

export function notesHookSettings(dir: string, chat: string): string {
  const file = sq(notesFile(dir, chat))
  const head = sq(`<your-notes>\nYour context was just compacted. These are your own newest notes (at most ${WAKE_NOTES}, oldest first), word for word from your notes log; search_notes finds older ones.`)
  const command = `[ -s ${file} ] && { printf '%s\\n' ${head}; tail -n ${WAKE_NOTES} ${file}; printf '%s\\n' '</your-notes>'; }; true`
  return JSON.stringify({ hooks: { SessionStart: [{ matcher: 'compact', hooks: [{ type: 'command', command }] }] } })
}
