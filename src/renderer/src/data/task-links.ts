import { createContext, useContext } from 'react'
import type { Task, TaskState } from '../../../shared/coordinator'
import type { SessionItem, ToolItem } from '../../../shared/sessions'
import type { Attachment } from '../../../shared/attachments'
import type { AgentView } from '../../../shared/agent'
import { loadPersistent, updatePersistent } from './persist'
import { requestOpenChat } from './requests'
import { goHome } from './home'

export interface TaskLinks {
  tasks: Task[]
  open: (task: Task) => void
}

export const TaskLinksContext = createContext<TaskLinks | null>(null)

export const useTaskLinks = () => useContext(TaskLinksContext)

export const TASK_STATUS: Record<TaskState, string> = {
  running: 'Working',
  needs_you: 'Waiting on you',
  waiting: 'Done',
  paused: 'Paused until the Mac wakes',
  failed: 'Failed',
  closed: 'Closed'
}

export function findTask(tasks: Task[], ref: string | null | undefined): Task | null {
  const r = ref?.trim().toLowerCase()
  if (!r || r.length < 8) return null
  return tasks.find((t) => t.id === r) ?? tasks.find((t) => t.id.startsWith(r)) ?? null
}

const TOOL = /^mcp__neurath__(start_task|send_to_task|close_task)$/

export type TaskCallKind = 'start' | 'send' | 'close'

export function callImages(item: SessionItem): Attachment[] {
  if (item.kind !== 'tool' || (item as ToolItem).status !== 'ok') return []
  try {
    const images = (JSON.parse((item as ToolItem).output) as { images?: Attachment[] }).images
    return Array.isArray(images) ? images.filter((a) => a && typeof a.id === 'string' && a.kind === 'image') : []
  } catch {
    return []
  }
}

export function taskCall(item: SessionItem, tasks: Task[]): { kind: TaskCallKind; task: Task } | null {
  if (item.kind !== 'tool') return null
  const m = TOOL.exec(item.name)
  if (!m) return null
  const tool = item as ToolItem
  if (m[1] === 'start_task') {
    if (tool.status !== 'ok') return null
    const task = findTask(tasks, field(tool.output, 'id'))
    return task && { kind: 'start', task }
  }
  const send = m[1] === 'send_to_task'
  const task = (send && tool.status === 'ok' ? findTask(tasks, field(tool.output, 'id')) : null) ?? findTask(tasks, field(tool.args, 'task'))
  return task && { kind: send ? 'send' : 'close', task }
}

export function refusalReason(output: string): string {
  const text = output.replace(/<\/?tool_use_error>/g, '').replace(/^(Error: )+/, '').trim()
  const limit = /(\d+) tasks are already running \(the limit is (\d+)\)/.exec(text)
  if (limit) return `task limit (${limit[1]} running)`
  const line = text.split('\n')[0] ?? ''
  return line.length > 120 ? `${line.slice(0, 119)}…` : line || 'refused'
}

export function retriedTask(tasks: Task[], title: string | null, time: string | null): Task | null {
  const t = title?.trim().toLowerCase()
  if (!t) return null
  const at = time ? Date.parse(time) : NaN
  const same = tasks.filter((x) => x.title.trim().toLowerCase() === t && (Number.isNaN(at) || Date.parse(x.createdAt) >= at - 1000))
  return same.sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0] ?? null
}

function field(json: string, key: string): string | null {
  try {
    const v = (JSON.parse(json) as Record<string, unknown>)[key]
    if (typeof v === 'string') return v
  } catch {
  }
  return new RegExp(`"${key}"\\s*:\\s*"([^"]+)"`).exec(json)?.[1] ?? null
}

export interface PickedTask {
  id: string
  title: string
  cwd: string
  home?: { kind: 'jarvis' | 'orchestrator'; scope: string | null }
}

export type Pane = 'harness' | 'venture' | 'jarvis' | 'research' | 'compute' | EmbedPane

export type EmbedPane = 'learn' | 'life'
export const EMBED_PANES: EmbedPane[] = ['learn', 'life']

export const gridKeys = (pane: Pane) => ({ open: `${pane}.grid`, selected: `${pane}.grid.selected`, task: `${pane}.grid.task` })

export const PANE_ROUTE: Record<Pane, string> = { harness: '/harness', venture: '/harness', jarvis: '/harness', research: '/graph', compute: '/compute', learn: '/learn', life: '/life' }

export const paneOf = (pane: Pane): Pane => (pane === 'jarvis' || pane === 'venture' ? 'harness' : pane)

export const GRID_KEY = gridKeys('harness').open

export function openTaskInPane(task: Pick<Task, 'id' | 'title' | 'cwd'> & Pick<PickedTask, 'home'>, navigate = false, asked: Pane = 'harness'): void {
  const pane = paneOf(asked)
  const keys = gridKeys(pane)
  updatePersistent<PickedTask | null>(keys.task, null, { id: task.id, title: task.title, cwd: task.cwd, ...(task.home ? { home: task.home } : {}) })
  updatePersistent<string | null>(keys.selected, null, task.id)
  if (pane === 'harness') updatePersistent<boolean | null>(keys.open, null, true)
  if (navigate) window.location.hash = PANE_ROUTE[pane]
}

export function toggleChatInPane(task: Pick<Task, 'id' | 'title' | 'cwd'> & Pick<PickedTask, 'home'>, pane: Pane): void {
  if (loadPersistent<string | null>(gridKeys(paneOf(pane)).selected, null) === task.id) closeChatInPane(pane)
  else openTaskInPane(task, false, pane)
}

export const belowKey = (pane: EmbedPane) => `${pane}.grid.below`

export function openBelowInPane(id: string | null, pane: EmbedPane): void {
  updatePersistent<string | null>(belowKey(pane), null, id)
}

export function closeChatInPane(pane: Pane): void {
  updatePersistent<string | null>(gridKeys(paneOf(pane)).selected, null, null)
}

export async function openInCentre(id: string, cwd: string): Promise<void> {
  const adopt = () => window.neurath.call<AgentView['status']>('agent.adopt', id, cwd, false, 'claude-code')
  const status = await adopt().catch(async (e: Error) => {
    if (!/is archived/.test(e.message)) throw e
    await window.neurath.call('agent.archiveChat', id, false)
    return adopt()
  })
  requestOpenChat(status.sessionId ?? id)
  goHome()
}

export const ipcMessage = (e: unknown): string => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

const TASK_HREF = /^#task:([\w-]+)(:li)?$/

export function taskHref(href: string | undefined): { id: string; item: boolean } | null {
  const m = TASK_HREF.exec(href ?? '')
  return m ? { id: m[1], item: !!m[2] } : null
}

const FENCE = /(^ {0,3}(?:```|~~~)[^\n]*\n[\s\S]*?(?:^ {0,3}(?:```|~~~)[ \t]*$|(?![\s\S])))/m
const REF = /(?:"([^"\n]{1,160})"|“([^”\n]{1,160})”|\*\*([^*\n]{1,160})\*\*)?(\s*)\(`?([0-9a-f]{8})[0-9a-f-]*`?\)/g
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(?:\*\*)?$/

const escapeLabel = (s: string) => s.replace(/([[\]\\])/g, '\\$1')

export function linkTasks(text: string, tasks: Task[]): string {
  if (!tasks.length || !/\([`]?[0-9a-f]{8}/.test(text)) return text
  return text
    .split(FENCE)
    .map((part, i) => (i % 2 === 1 ? part : linkPart(part, tasks)))
    .join('')
}

function linkPart(text: string, tasks: Task[]): string {
  let out = ''
  let at = 0
  REF.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = REF.exec(text))) {
    const task = findTask(tasks, m[5])
    if (!task) continue
    const quoted = m[1] ?? m[2] ?? m[3]
    let start = m.index
    let label: string
    if (quoted) label = quoted
    else {
      const before = text.slice(at, m.index)
      const plain = before.toLowerCase().endsWith(task.title.toLowerCase()) ? task.title.length : 0
      start = m.index - plain
      label = plain ? text.slice(start, m.index) : ''
    }
    const lineStart = text.lastIndexOf('\n', start - 1) + 1
    const item = LIST_ITEM.test(text.slice(lineStart, start))
    const href = `#task:${task.id}${item ? ':li' : ''}`
    out += text.slice(at, start)
    out += label ? `[${escapeLabel(label)}](${href})` : `${m[4]}([${m[5]}](${href}))`
    at = m.index + m[0].length
  }
  return out + text.slice(at)
}
