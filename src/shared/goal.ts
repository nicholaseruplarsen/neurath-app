export const GOAL_CONDITION_MAX = 560

export const GOAL_WAITING = ' Or, for now: the last message waits on an answer the assistant asked for (a question for the user, or a message it sent to Jarvis or another agent), or is a handoff after a merged ship ending in a "Roll over:" line.'

export const DONE_MAX = GOAL_CONDITION_MAX - GOAL_WAITING.length - 10

export function goalCondition(done: string): string {
  const d = done.trim()
  return `${d}${/[.!?]$/.test(d) ? '' : '.'}${GOAL_WAITING}`
}

const MARK = `${GOAL_WAITING.trim()}]: `

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

export function goalNotMet(feedback: string): string | null {
  if (!feedback.startsWith('Stop hook feedback:')) return null
  const at = feedback.indexOf(MARK)
  if (at < 0) return null
  const reason = oneLine(feedback.slice(at + MARK.length).split(/\n\[/)[0])
  return `Goal not met${reason ? `: ${reason}` : ''}`
}

interface StopSummary {
  hookInfos?: { promptText?: string }[]
  hookErrors?: unknown[]
}

export const isGoalCheck = (s: StopSummary): boolean => !!s.hookInfos?.some((h) => typeof h.promptText === 'string' && h.promptText.endsWith(GOAL_WAITING.trim()))

export function goalCheckEnd(s: StopSummary, reported: boolean): string | null {
  if (reported) return null
  const error = s.hookErrors?.[0]
  return error ? `Goal check failed${typeof error === 'string' ? `: ${oneLine(error)}` : ''}` : 'Goal met'
}

export function goalOf(s: StopSummary): string | undefined {
  const p = s.hookInfos?.find((h) => typeof h.promptText === 'string' && h.promptText.endsWith(GOAL_WAITING.trim()))?.promptText
  return p ? p.slice(0, p.length - GOAL_WAITING.length).trim() || undefined : undefined
}

export function goalOfFeedback(feedback: string): string | undefined {
  const at = feedback.indexOf(MARK)
  if (at < 0) return undefined
  const head = feedback.slice(0, at)
  const open = head.lastIndexOf('[')
  const g = head.slice(open + 1).trim()
  return g ? g.replace(/\s*Or, for now:\s*$/, '').trim() || undefined : undefined
}
