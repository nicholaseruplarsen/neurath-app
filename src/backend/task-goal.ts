import { join } from 'node:path'
import { notesFile, writeNote } from './notes'
import { readTasks, tasksFile } from './tickets'
import { goalCondition } from '../shared/goal'

export const GOAL_CHECK_MODEL = process.env.HARNESS_GOAL_CHECK_MODEL || 'claude-opus-5-5'

export function taskDone(dir: string, chat: string): string | null {
  try {
    const t = readTasks(dir).find((x) => x.id === chat)
    return t && t.state !== 'closed' && t.done?.trim() ? t.done.trim() : null
  } catch {
    return null
  }
}

export function goalChangedSince(dir: string, chat: string, since: string): boolean {
  try {
    const at = readTasks(dir).find((x) => x.id === chat)?.doneAt
    return !!at && at > since
  } catch {
    return false
  }
}

const GOAL_CHECK_TIMEOUT_S = 120

export function goalCheckHook(done: string) {
  return { hooks: [{ type: 'prompt', model: GOAL_CHECK_MODEL, prompt: goalCondition(done), timeout: GOAL_CHECK_TIMEOUT_S }] }
}

export const WAKE_LOG = 30
const INLINE_MAX = 9000

export const goalFile = (dir: string, chat: string) => join(dir, 'goals', `${chat}.md`)

export const WORK_LOG_TOOL = {
  name: 'log_work',
  description: `Append one line to your task's work log. After your context is compacted, your task's goal (brief and every later message from your coordinator) comes back word for word with your newest ${WAKE_LOG} entries. One line: what is done, what is open, or how the latest message from your coordinator changes the goal. The state of the work, not a diary of attempts.`,
  inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }
}

export const logWork = (dir: string, chat: string, text: string) => writeNote(dir, chat, text)

export const TASK_GOAL_PROMPT = `Your goal (the brief and every later coordinator message) is kept outside this chat; after a compaction it comes back word for word in <task-goal>, with your newest ${WAKE_LOG} log_work entries in <work-log>, and they win over the summary. log_work one line when you finish a piece, find something still open, or a coordinator message adds, changes or drops an ask: the state of the work, not a diary. Before ending a turn as done, check every ask in the goal: met, or named in your last message as not done.`

const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

const SCRIPT = `
const fs = require('fs'), path = require('path');
const [tasksPath, id, logPath, goalPath, wake, max] = process.argv.slice(1);
let t = null;
try { t = (JSON.parse(fs.readFileSync(tasksPath, 'utf8')).tasks || []).find((x) => x.id === id) || null } catch {}
const out = [];
if (t && t.brief) {
  const day = (s) => (s || '').slice(0, 16).replace('T', ' ');
  const parts = ['## Brief (' + day(t.createdAt) + ')\\n' + t.brief];
  (t.steers || []).forEach((s, i) => parts.push('## Message ' + (i + 1) + ' from your coordinator (' + day(s.at) + ')\\n' + s.text));
  const goal = parts.join('\\n\\n');
  let body = goal;
  if (goal.length > +max) {
    try { fs.mkdirSync(path.dirname(goalPath), { recursive: true }); fs.writeFileSync(goalPath, goal) } catch {}
    body = goal.slice(0, +max) + '\\n[…cut here. The whole goal is in ' + goalPath + ': read it now, before anything else.]';
  }
  out.push('<task-goal>\\nYour context was just compacted. This is your task\\'s goal, word for word: the brief you were started with, then every later message from your coordinator, oldest first. Every ask in it stands unless a later message changes or drops it.\\n\\n' + body + '\\n</task-goal>');
}
let log = [];
try { log = fs.readFileSync(logPath, 'utf8').split('\\n').filter(Boolean).slice(-wake) } catch {}
if (log.length) out.push('<work-log>\\nYour newest work-log entries (at most ' + wake + ', oldest first), word for word.\\n' + log.join('\\n') + '\\n</work-log>');
if (out.length) process.stdout.write(out.join('\\n\\n') + '\\n');
`

export function taskGoalHookSettings(dir: string, chat: string, node: string = process.env.HARNESS_ELECTRON_BIN || process.execPath): string {
  const argv = [tasksFile(dir), chat, notesFile(dir, chat), goalFile(dir, chat), String(WAKE_LOG), String(INLINE_MAX)].map(sq).join(' ')
  const command = `ELECTRON_RUN_AS_NODE=1 ${sq(node)} -e ${sq(SCRIPT)} ${argv}; true`
  const done = taskDone(dir, chat)
  return JSON.stringify({ hooks: { SessionStart: [{ matcher: 'compact', hooks: [{ type: 'command', command }] }], ...(done ? { Stop: [goalCheckHook(done)] } : {}) } })
}
