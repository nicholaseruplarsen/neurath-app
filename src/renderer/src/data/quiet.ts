import type { AgentStatus } from '../../../shared/agent'
import type { ToolItem } from '../../../shared/sessions'

export const QUIET_S = 30
const LONG_QUIET_S = 120

export interface Quiet {
  seconds: number
  notice: string | null
}

export interface QuietContext {
  agent?: string
  tools?: ToolItem[]
}

export function quietState(s: AgentStatus | undefined, now = Date.now(), ctx: QuietContext = {}): Quiet | null {
  if (!s?.running || s.processAlive === false) return null
  const since = s.lastOutputAt ?? (s.lastOutputSource === 'stream' ? s.runningSince : null)
  if (!since) return null
  const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / 1000))
  if (seconds < LONG_QUIET_S) return { seconds, notice: null }
  const agent = ctx.agent ?? 'Claude Code'
  const what = s.lastOutputSource === 'stream' ? `No output from ${agent}` : `No new text or tool activity from ${agent}`
  const when = s.lastOutputAt ? ` (last at ${new Date(s.lastOutputAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})` : ', since it started'
  const call = ctx.tools?.filter((t) => t.status === 'pending').at(-1)
  const callFor = call?.time ? Math.max(0, Math.floor((now - Date.parse(call.time)) / 1000)) : null
  const process = call
    ? `The turn is waiting on its ${call.name} call${callFor !== null ? `, running for ${duration(callFor)}` : ''}; nothing else happens until it returns.`
    : s.processAlive === true
      ? 'Its process is still running: it may be thinking or waiting on a long command.'
      : 'Neurath can’t see whether its process is still running.'
  const waiting = s.queued.some((q) => q.handed)
    ? ' Your message is handed over and goes in when its current command ends; Interrupt and send stops it and sends yours now.'
    : s.queued.length
      ? ' Your message goes in when this reply ends; Interrupt and send stops it and sends yours now.'
      : ''
  return { seconds, notice: `${what} for ${duration(seconds)}${when}. ${process} Nothing is retried automatically; Stop interrupts it.${waiting}` }
}

export const duration = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`)
