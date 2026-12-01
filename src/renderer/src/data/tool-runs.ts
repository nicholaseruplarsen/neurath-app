import type { ToolItem } from '../../../shared/sessions'

export type Execution = 'running' | 'idle' | 'unknown'

export type ToolState = 'running' | 'awaiting' | 'ok' | 'error' | 'stopped'

export function toolState(item: ToolItem, execution: Execution): ToolState {
  if (item.status === 'pending') return execution === 'running' ? 'running' : execution === 'unknown' ? 'awaiting' : 'stopped'
  return item.status
}

export function runningAtTail<T>(rows: T[], stateOf: (row: T) => ToolState | null): boolean {
  for (let i = rows.length - 1; i >= 0; i--) {
    const state = stateOf(rows[i])
    if (state === null) return false
    if (state === 'running') return true
  }
  return false
}

export type Segment<T> = { kind: 'one'; row: T } | { kind: 'run'; rows: T[] }

export function segments<T>(rows: T[], isTool: (row: T) => boolean): Segment<T>[] {
  const out: Segment<T>[] = []
  let run: T[] = []
  const flush = () => {
    if (run.length) out.push({ kind: 'run', rows: run })
    run = []
  }
  for (const row of rows) {
    if (isTool(row)) run.push(row)
    else {
      flush()
      out.push({ kind: 'one', row })
    }
  }
  flush()
  return out
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function runSummary(items: ToolItem[]): string {
  let commands = 0
  let searches = 0
  let web = 0
  let agents = 0
  let other = 0
  let todos = 0
  const edited = new Set<string>()
  const read = new Set<string>()
  for (const t of items) {
    const v = t.view
    switch (v?.kind) {
      case 'shell':
        commands++
        break
      case 'edit':
        for (const f of v.files ?? []) edited.add(f.path)
        break
      case 'read':
        for (const f of v.files ?? []) read.add(f.path)
        break
      case 'search':
        searches++
        break
      case 'web':
        web++
        break
      case 'agent':
        agents++
        break
      case 'todo':
        todos++
        break
      default:
        other++
    }
  }
  const parts = [
    commands && `ran ${plural(commands, 'command')}`,
    edited.size && `edited ${plural(edited.size, 'file')}`,
    read.size && `read ${plural(read.size, 'file')}`,
    searches && `searched ${plural(searches, 'time')}`,
    web && `looked up ${plural(web, 'page')}`,
    agents && `delegated to ${plural(agents, 'agent')}`,
    todos && 'updated the to-do list',
    other && `made ${plural(other, 'other call')}`
  ].filter(Boolean) as string[]
  const text = parts.join(', ')
  return text ? text[0].toUpperCase() + text.slice(1) : plural(items.length, 'tool call')
}

export function runSpanMs(items: ToolItem[]): number | null {
  const starts = items.map((t) => (t.time ? Date.parse(t.time) : NaN)).filter(Number.isFinite)
  const ends = items.map((t) => (t.ended ? Date.parse(t.ended) : NaN)).filter(Number.isFinite)
  if (!starts.length || !ends.length) return null
  return Math.max(...ends) - Math.min(...starts)
}

export const STRIP_MAX = 32
