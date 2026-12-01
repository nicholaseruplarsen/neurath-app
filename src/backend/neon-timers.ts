import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { enqueue, type AgentConfig } from './agent'
import { agentMessageText } from './inbox'

export interface NeonTimer {
  id: string
  chat: string
  prompt: string
  due: string
  setAt: string
  firedAt: string | null
}

const MAX_S = 7 * 24 * 3600
const file = (dir: string) => join(dir, 'neon-timers.json')

export function readNeonTimers(dir: string): NeonTimer[] {
  try {
    const list = JSON.parse(readFileSync(file(dir), 'utf8'))
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

function write(dir: string, list: NeonTimer[]): void {
  const keep = list.filter((t) => !t.firedAt || Date.now() - Date.parse(t.firedAt) < 7 * 24 * 3600_000)
  writeFileSync(`${file(dir)}.tmp`, JSON.stringify(keep, null, 2))
  renameSync(`${file(dir)}.tmp`, file(dir))
}

export function scheduleSeconds(input: Record<string, unknown> | undefined): number {
  const s = Number(input?.DurationSeconds ?? input?.durationSeconds ?? 0)
  return Number.isFinite(s) && s > 0 ? Math.min(s, MAX_S) : 60
}

export function addNeonTimer(dir: string, chat: string, input: Record<string, unknown> | undefined, now = Date.now()): NeonTimer {
  const prompt = String(input?.Prompt ?? input?.prompt ?? '').trim() || 'Your timer fired.'
  const t: NeonTimer = { id: randomUUID().slice(0, 8), chat, prompt, due: new Date(now + scheduleSeconds(input) * 1000).toISOString(), setAt: new Date(now).toISOString(), firedAt: null }
  write(dir, [...readNeonTimers(dir), t])
  return t
}

export function dropNeonTimer(dir: string, id: string): void {
  const list = readNeonTimers(dir)
  const t = list.find((x) => x.id === id && !x.firedAt)
  if (!t) return
  t.firedAt = new Date().toISOString()
  write(dir, list)
}

export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export function scheduledNote(due: string): string {
  return `Scheduled: Neurath wakes this chat at ${hhmm(due)} with this prompt. The turn ended here instead of waiting for the timer.`
}

export function neonTimersTick(dir: string, fire: (t: NeonTimer) => void, now = Date.now()): string[] {
  const list = readNeonTimers(dir)
  const due = list.filter((t) => !t.firedAt && Date.parse(t.due) <= now)
  if (!due.length) return []
  for (const t of due) t.firedAt = new Date(now).toISOString()
  write(dir, list)
  for (const t of due) fire(t)
  return due.map((t) => t.id)
}

export function startNeonTimers(config: AgentConfig): () => void {
  const tick = () => {
    try {
      neonTimersTick(config.dir, (t) =>
        enqueue(config, t.chat, agentMessageText('Timer', 'Neurath (the timer you set with your schedule tool)', 'timer', null, `Your timer set at ${hhmm(t.setAt)} fired:\n\n${t.prompt}`), [], undefined, undefined, { hold: 'debounce' })
      )
    } catch (e) {
      console.error(`neon timers: ${(e as Error).message}`)
    }
  }
  const t = setInterval(tick, 15_000)
  t.unref()
  setTimeout(tick, 5000).unref()
  return () => clearInterval(t)
}
