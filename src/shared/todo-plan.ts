import type { SessionItem } from './sessions'

export type TodoStatus = 'pending' | 'in_progress' | 'completed'
export interface TodoStep { id: string; text: string; active?: string; status: TodoStatus }
export interface TodoPlan { steps: TodoStep[]; at: number; stale: boolean }

const STATUSES: TodoStatus[] = ['pending', 'in_progress', 'completed']
const status = (v: unknown): TodoStatus => (STATUSES.includes(v as TodoStatus) ? (v as TodoStatus) : 'pending')
const parse = (s: string): any => {
  try {
    return JSON.parse(s)
  } catch {
    return {}
  }
}

export const isPlanTool = (name: string) => name === 'TodoWrite' || name === 'TaskCreate' || name === 'TaskUpdate'

export function latestPlan(items: SessionItem[]): TodoPlan | null {
  let steps: TodoStep[] = []
  let at = -1
  let lastUser = -1
  items.forEach((it, i) => {
    if (it.kind === 'message' && it.role === 'user' && !it.via) lastUser = i
    if (it.kind !== 'tool' || !isPlanTool(it.name) || it.status === 'error') return
    const a = parse(it.args)
    if (it.name === 'TodoWrite') {
      if (!Array.isArray(a.todos)) return
      steps = a.todos.map((t: any, n: number) => ({ id: String(t?.id ?? n), text: String(t?.content ?? ''), active: t?.activeForm, status: status(t?.status) }))
    } else if (it.name === 'TaskCreate') {
      if (it.status !== 'ok') return
      const id = it.output.match(/Task #(\w+)/)?.[1] ?? String(steps.length + 1)
      steps = [...steps, { id, text: String(a.subject ?? ''), active: a.activeForm, status: 'pending' }]
    } else {
      const id = String(a.taskId ?? '')
      if (a.status === 'deleted') steps = steps.filter((s) => s.id !== id)
      else steps = steps.map((s) => (s.id !== id ? s : { ...s, text: typeof a.subject === 'string' && a.subject ? a.subject : s.text, active: a.activeForm ?? s.active, status: a.status ? status(a.status) : s.status }))
    }
    at = i
  })
  steps = steps.filter((s) => s.text.trim())
  return steps.length ? { steps, at, stale: lastUser > at } : null
}
