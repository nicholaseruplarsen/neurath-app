import type { SessionItem, ToolItem } from '../../../shared/sessions'
import { foldsIntoRun } from '@/data/thread-messages'

export const PLAN_TOOL = 'mcp__ccd_turn__update_plan'
export const WRAP_UP_TOOL = 'mcp__ccd_turn__wrap_up'

export type StepStatus = 'pending' | 'in_progress' | 'completed'

export interface PlanStep<T> {
  content: string
  status: StepStatus
  rows: T[]
}

export interface Plan<T> {
  key: string
  steps: PlanStep<T>[]
}

export type Laid<T> = { kind: 'row'; row: T } | { kind: 'plan'; plan: Plan<T> }

interface NextAction {
  label: string
  action?: string
}

export interface NextStep {
  key: string
  recap: string
  ask: string
  actions: NextAction[]
}

interface PlanInput {
  items?: unknown
  advance?: unknown
  done?: unknown
  start?: unknown
}

const STATUSES = new Set(['pending', 'in_progress', 'completed'])

function planInput(args: string): PlanInput | null {
  try {
    const o = JSON.parse(args) as unknown
    return o && typeof o === 'object' ? (o as PlanInput) : null
  } catch {
    if (!/^\{"items":\[/.test(args)) return null
    const items = [...args.matchAll(/\{"content":"((?:[^"\\]|\\.)*)","status":"(\w+)"\}/g)].map((m) => ({ content: JSON.parse(`"${m[1]}"`) as string, status: m[2] }))
    return items.length ? { items } : null
  }
}

interface Step {
  content: string
  status: StepStatus
}

function applyPlan(steps: Step[] | null, input: PlanInput): Step[] | null {
  let next = steps
  if (Array.isArray(input.items)) {
    const old = [...(steps ?? [])]
    next = input.items.flatMap((raw) => {
      const it = raw as { content?: unknown; status?: unknown } | null
      if (!it || typeof it.content !== 'string') return []
      const status = (typeof it.status === 'string' && STATUSES.has(it.status) ? it.status : 'pending') as StepStatus
      const at = old.findIndex((s) => s.content === it.content)
      const kept = at >= 0 ? old.splice(at, 1)[0] : { content: it.content, status }
      kept.status = status
      return [kept]
    })
  }
  if (!next) return null
  const list = next
  const mark = (n: unknown, status: StepStatus) => {
    const step = typeof n === 'number' ? list[n - 1] : undefined
    if (step) step.status = status
  }
  if (Array.isArray(input.done)) for (const n of input.done) mark(n, 'completed')
  mark(input.start, 'in_progress')
  if (input.advance === true) {
    const current = next.find((s) => s.status === 'in_progress')
    if (current) current.status = 'completed'
    const pending = next.find((s) => s.status === 'pending')
    if (pending) pending.status = 'in_progress'
  }
  return next
}

function nextStepOf(tool: ToolItem, key: string): NextStep | null {
  try {
    const o = JSON.parse(tool.args) as { recap?: unknown; ask?: unknown; actions?: unknown }
    if (typeof o.ask !== 'string' || !o.ask.trim() || !Array.isArray(o.actions)) return null
    const actions = o.actions.flatMap((raw): NextAction[] => {
      const a = raw as { label?: unknown; action?: unknown } | null
      if (!a) return []
      if (typeof a.action === 'string' && a.action) return [{ label: typeof a.label === 'string' && a.label ? a.label : actionLabel(a.action), action: a.action }]
      return typeof a.label === 'string' && a.label.trim() ? [{ label: a.label.trim() }] : []
    })
    return actions.length ? { key, recap: typeof o.recap === 'string' ? o.recap : '', ask: o.ask.trim(), actions } : null
  } catch {
    return null
  }
}

const ACTION_LABELS: Record<string, string> = {
  commit: 'Commit',
  create_pr: 'Create PR',
  merge: 'Merge',
  fix_ci: 'Fix CI',
  address_comments: 'Address comments',
  resolve_conflicts: 'Resolve conflicts',
  verify: 'Verify',
  archive: 'Archive',
  new_session: 'New session'
}

function actionLabel(action: string): string {
  const words = action.replace(/_/g, ' ')
  return ACTION_LABELS[action] ?? words.charAt(0).toUpperCase() + words.slice(1)
}

export function layTranscript<T>(rows: T[], itemOf: (row: T) => SessionItem, keyOf: (row: T) => string): { laid: Laid<T>[]; nextStep: NextStep | null } {
  const laid: Laid<T>[] = []
  let nextStep: NextStep | null = null
  let turn: { row: T; step: Step | null }[] = []
  let steps: Step[] | null = null
  let key = ''
  let stale = false
  const endTurn = () => {
    const final = steps
    for (const slot of turn) if (!slot.step || !final?.includes(slot.step)) laid.push({ kind: 'row', row: slot.row })
    if (final?.length) laid.push({ kind: 'plan', plan: { key, steps: final.map((s) => ({ ...s, rows: turn.filter((slot) => slot.step === s).map((slot) => slot.row) })) } })
    turn = []
    steps = null
    stale = false
  }
  for (const row of rows) {
    const item = itemOf(row)
    if (item.kind === 'message' && item.role === 'user') {
      nextStep = null
      if ((steps as Step[] | null)?.some((s) => s.status === 'in_progress')) {
        stale = true
        turn.push({ row, step: null })
        continue
      }
      endTurn()
      laid.push({ kind: 'row', row })
      continue
    }
    if (item.kind === 'tool' && item.name === PLAN_TOOL && item.status !== 'error') {
      const input = planInput(item.args)
      if (input && Array.isArray(input.items) && stale) endTurn()
      const next: Step[] | null = input && applyPlan(steps, input)
      if (next) {
        stale = false
        if (!steps) key = keyOf(row)
        steps = next
        continue
      }
      if (item.status === 'pending' && !input) continue
    }
    if (item.kind === 'tool' && item.name === WRAP_UP_TOOL && item.status !== 'error') {
      if (isJson(item.args)) {
        nextStep = nextStepOf(item, keyOf(row))
        for (const s of (steps as Step[] | null) ?? []) s.status = 'completed'
        endTurn()
        continue
      }
      if (item.status === 'pending') continue
    }
    const current: Step | undefined = foldsIntoRun(item) ? (steps as Step[] | null)?.find((s) => s.status === 'in_progress') : undefined
    turn.push({ row, step: current ?? null })
  }
  endTurn()
  return { laid, nextStep }
}

function isJson(s: string): boolean {
  try {
    JSON.parse(s)
    return true
  } catch {
    return false
  }
}
