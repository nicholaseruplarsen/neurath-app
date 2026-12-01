import { appendFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export function logEvent(kind, fields = {}) {
  try {
    const f = process.env.HARNESS_EVENTS_FILE || join(homedir(), '.neurath', 'events.jsonl')
    mkdirSync(dirname(f), { recursive: true })
    appendFileSync(f, JSON.stringify({ ts: Date.now(), kind, ...fields }) + '\n')
  } catch {
  }
}
