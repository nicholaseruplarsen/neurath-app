import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'

export interface IterationState {
  all: boolean
  chats: Record<string, true>
  told?: Record<string, boolean>
}

const file = (dir: string) => join(dir, 'iteration.json')

export function readIteration(dir: string): IterationState {
  try {
    if (!existsSync(file(dir))) return { all: false, chats: {} }
    const s = JSON.parse(readFileSync(file(dir), 'utf8')) as Partial<IterationState>
    return { all: !!s.all, chats: s.chats ?? {}, told: s.told ?? {} }
  } catch {
    return { all: false, chats: {} }
  }
}

function write(dir: string, s: IterationState): void {
  const tmp = `${file(dir)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(s))
  renameSync(tmp, file(dir))
}

export const iterationOn = (dir: string, chat: string): boolean => {
  const s = readIteration(dir)
  return s.all || !!s.chats[chat]
}

export function setIteration(dir: string, chat: string, on: boolean): { all: boolean; chats: string[] } {
  if (!chat) throw new Error('iteration.set needs a chat id, or "*" for every chat')
  const s = readIteration(dir)
  if (chat === '*') s.all = !!on
  else if (on) s.chats[chat] = true
  else delete s.chats[chat]
  write(dir, s)
  return { all: s.all, chats: Object.keys(s.chats) }
}

export const ITERATION_ON_NOTE =
  'Iteration mode is ON for this chat (Owner turned it on with the Iterate button). He watches each change live in his window and checks it himself, so: save small working edits under src/ and stop. Do NOT run `npm run smoke`, `npm run shot`, `npm run screen`, headless browsers, or long verification loops (they exit with "skipped: iteration mode" anyway). `npm run lint` is fine. Do NOT ship or open a PR until he says to ship.'
const ITERATION_OFF_NOTE = 'Iteration mode is now OFF for this chat: verify and ship as the usual rules say.'

export function iterationNote(dir: string, chat: string): string | undefined {
  const s = readIteration(dir)
  const on = s.all || !!s.chats[chat]
  const told = !!s.told?.[chat]
  if (on || told) {
    s.told = { ...s.told }
    if (on) s.told[chat] = true
    else delete s.told[chat]
    if (on !== told) write(dir, s)
  }
  const note = on ? (told ? undefined : ITERATION_ON_NOTE) : told ? ITERATION_OFF_NOTE : undefined
  return note && `<system-reminder>${note}</system-reminder>`
}

export function withIterationNote(dir: string, chat: string, extra: string | undefined): string | undefined {
  const note = iterationNote(dir, chat)
  return note ? (extra ? `${note}\n\n${extra}` : note) : extra
}
