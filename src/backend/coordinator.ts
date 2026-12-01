import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { homedir } from 'node:os'
import { CLOUD_MAX_RUNNING, SEEN_MAX, clampEffort, type CoordinatorProject, type CoordinatorSettings, type Effort, type Task, type TaskState } from '../shared/coordinator'
import { resolveModel, type InboxMessage } from '../shared/inbox'
import type { ToolChatKind } from '../shared/tool-stats'
import { tierOf } from '../shared/control'
import { ChatRegistry, type ManagedChat } from './chats'
import { groupPostFrom } from './groups'
import { groupByRef } from '../shared/group-chat'
import { shareable } from './relay'
import { archiveUnlessHeld } from './held-chats'
import { releaseTaskWorktrees } from './worktree-release'
import { chatWorking, enqueue, paths, sessionLog, turnOrigin, type AgentConfig } from './agent'
import type { HoldKind } from './wake-batch'

const wakeArg = (v: unknown, fallback: 'now' | 'soon'): 'now' | 'soon' | 'fyi' => (v === 'now' || v === 'soon' || v === 'fyi' ? v : fallback)
import { orchestratorPrompt } from './venture-orchestrator'
import { computePrompt, researchPrompt } from './orchestrators'
import { madePrompt } from './made-orchestrators'
import { NOTE_KINDS, describeTargets, ensureJarvis, findTarget, forget, harnessCoordinator, jarvisPrompt, jarvisState, readMemory, remember } from './jarvis'
import { STATE_PROMPT, withStateReset, type StatePart } from './live-state'
import { AttachmentError, AttachmentStore, checkTotal, inspect } from './attachments'
import { LIMITS, formatBytes, type Attachment } from '../shared/attachments'
import { COORDINATOR_ONLY_TICKET_TOOLS, TICKET_TOOLS, callTicketTool, checkTicket, listTickets, readTasks, ticketsOf, updateTicket } from './tickets'
import { continueBrief, handoffBrief, mergedPrOf, mergedPrsOf, rollOverAsked } from './task-rollover'
import { boardAct } from './board'
import { BOARD_TOOL } from '../shared/board'
import { recordDismissed } from './cards'
import { APP_TOOLS, AppControl, CARD_TOOLS, TERMINAL_TOOLS, backendCall, callTerminalTool, macCall, userSaid } from './control'
import { PUSH_TOOL, jarvisPush, pushReserved } from './push'
import { RESERVED_KINDS, isReservedKind } from '../shared/reserved'
import { recordEnd, stallItems } from './chat-stalls'
import { JARVIS_INBOX_TOOLS, MESSAGE_TOOLS, agentMessageText, agentNames, assignName, findAgent, nameRefusal, fromCoordinatorText, fromJarvisText, inboxItemText, isRepeat, listAgents, markHandled, postMessage, reportEnd, signer, stuckAgents } from './inbox'
import { approvals, signLine } from './signing'
import { NOTES_PROMPT, NOTE_TOOLS, callNoteTool, notesHookSettings } from './notes'
import { KB_PROMPT, KB_TOOLS, callKbTool } from './kb-tools'
import { WEB_SEARCH_LINE, WEB_SEARCH_TOOL, webSearch } from './web-search'
import { LIFE_TOOLS, callLifeTool } from './life-tools'
import { TASK_GOAL_PROMPT, WORK_LOG_TOOL, logWork, taskGoalHookSettings } from './task-goal'
import { DONE_MAX } from '../shared/goal'
import { DEFAULT_PROMPT, parseAsk, waitsReserved } from '../shared/default-ask'
import { withExploreHook } from './explore-hook'
import { PROFILE_READ_TOOL, PROFILE_WRITE_TOOL, readNotes, toolRead, writeNotes } from './agent-notes'
import { SEARCH_MESSAGES_TOOL, searchMessages, type MessageQuery } from './message-log'
import { forwardById } from './forward'
import { HISTORY_TOOL, historyTool, recordTool } from './history'
import { awayCall, taskHostFor } from './away'
import { runnerBundle } from './runner-entry'
import { readAppSettings } from './app-settings'
import { isAcpModel } from './acp-core'
import { newTaskRunner } from './claude-acp'
import { mcpHttpEndpoint } from './mcp-http'
import { apply, bump, changeTasks, transition, upsertTask, upsertTasks } from './task-state'
import { logEvent } from './events'
import { judgeConfig, speedPrompt } from './speed'
import { sentinelPrompt } from './sentinel-prompt'
import { SPEED_MAX_RUNNING } from '../shared/speed'
import { FIRST_PRINCIPLES_LINE } from '../shared/research-rules'
import { LEAN_MAX_RUNNING, leanPrompt } from './lean'
import { closeCloudIssue, isCloudHost } from './cloud-tasks'
import { NEON_TOOLS, callNeonTool } from './neon-tools'

export { readTasks, upsertTask }

const PROFILE_TOOLS = [PROFILE_READ_TOOL, PROFILE_WRITE_TOOL]

const DEFAULT_SETTINGS: CoordinatorSettings = {
  model: 'claude-opus-5-5',
  effort: 'low',
  workerModel: 'claude-opus-5-5',
  workerEffort: 'low',
  maxRunning: 6,
  cloudMaxRunning: CLOUD_MAX_RUNNING,
  codeMode: false
}

export function readSettings(dir: string): CoordinatorSettings {
  const file = join(dir, 'coordinator.json')
  try {
    const s = { ...DEFAULT_SETTINGS, ...JSON.parse(readFileSync(file, 'utf8')) }
    return { ...s, effort: clampEffort(s.effort), workerEffort: clampEffort(s.workerEffort), codeMode: s.codeMode === true }
  } catch {
    if (!existsSync(file)) writeJson(file, DEFAULT_SETTINGS)
    return DEFAULT_SETTINGS
  }
}

export function writeSettings(dir: string, patch: { workerModel?: string | null; maxRunning?: number; workerEffort?: string; cloudMaxRunning?: number; codeMode?: boolean }): CoordinatorSettings {
  const next = { ...readSettings(dir) }
  if ('codeMode' in patch) {
    if (typeof patch.codeMode !== 'boolean') throw new Error('Code Mode is true or false')
    next.codeMode = patch.codeMode
  }
  if ('workerEffort' in patch) {
    if (typeof patch.workerEffort !== 'string') throw new Error('Pick an effort: low or medium')
    next.workerEffort = next.effort = clampEffort(patch.workerEffort)
  }
  if ('workerModel' in patch) {
    if (patch.workerModel !== null && (typeof patch.workerModel !== 'string' || !patch.workerModel.trim())) throw new Error('Pick a model')
    next.workerModel = patch.workerModel
  }
  if ('maxRunning' in patch) {
    const n = Number(patch.maxRunning)
    if (!Number.isInteger(n) || n < 1 || n > 20) throw new Error('The limit is a whole number from 1 to 20')
    next.maxRunning = n
  }
  if ('cloudMaxRunning' in patch) {
    const n = Number(patch.cloudMaxRunning)
    if (!Number.isInteger(n) || n < 0 || n > 50) throw new Error('The cloud limit is a whole number from 0 (off) to 50')
    next.cloudMaxRunning = n
  }
  writeJson(join(dir, 'coordinator.json'), next)
  return next
}

function writeJson(file: string, value: unknown): void {
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2))
  renameSync(tmp, file)
}

export function renameTask(dir: string, id: string, title: string): void {
  const next = title.trim().slice(0, 120)
  if (!next) return
  changeTasks(dir, (tasks) => {
    const t = tasks.find((x) => x.id === id)
    if (!t || t.title === next) return
    t.title = next
    bump(t)
  })
}

export function setTaskOwner(dir: string, id: string, owner: string): void {
  changeTasks(dir, (tasks) => {
    const t = tasks.find((x) => x.id === id)
    if (!t || t.coordinator === owner) return
    t.coordinator = owner
    bump(t)
  })
}

export function taskStarted(dir: string, id: string): void {
  transition(dir, id, { event: 'turn_started', to: 'running', cause: 'Its turn started', actor: 'runner' })
}

const saysNothing = (s: string) => {
  const t = s.replace(/[\s­᠎​-‏⁠-⁤﻿*_`>~()[\]"'“”‘’.!…:;,‐-―−-]+/g, ' ').trim().toLowerCase()
  return !t || /^(still )?(nothing (new|further|more|to (add|report|relay))|no (news|update|updates|new updates|change|changes))( here| yet| for now| from me| on my end| on my side)?$/.test(t)
}

function dropped(kind: string, outcome: string, chat: string, reply: string): boolean {
  if (outcome !== 'completed' || !saysNothing(reply)) return false
  console.log(`${new Date().toISOString()} dropped an empty ${kind} from ${chat.slice(0, 8)}: ${JSON.stringify(reply.slice(0, 40))}`)
  return true
}

const NO_DEFAULT_NUDGE = `<from-neurath>\n${signLine('Neurath')} Your turn ended with a question that names no default, so it wasn't passed on yet. End your turn again with the same question, and as its last line either "Default: <what you will do if no one answers in 30 minutes>" or, only for a reserved item or a real product or taste decision, "Waits: <spend, money, delete, publish, credentials or taste>".\n</from-neurath>`

const body = (reply: string) => (reply.length > 4000 ? `${reply.slice(0, 4000)}…` : reply) || '(no text)'

export function taskEnded(dir: string, id: string, outcome: 'completed' | 'failed' | 'stopped', text: string, actor = 'runner') {
  const reply = text.trim()
  const ask = parseAsk(reply)
  const state: TaskState = outcome === 'failed' ? 'failed' : outcome === 'completed' && ask.asks ? 'needs_you' : 'waiting'
  let nudge = false
  const t = changeTasks(dir, (tasks) => {
    const x = tasks.find((y) => y.id === id)
    if (!x) return null
    const prev = x.ask
    apply(x, { event: 'turn_ended', to: state, cause: outcome === 'completed' ? (state === 'needs_you' ? 'It asked you something' : 'Its turn ended') : `Its turn ${outcome}`, actor }, reply)
    if (x.state === 'needs_you') {
      nudge = !ask.default && !ask.waits && !prev?.nudged
      x.ask = { at: new Date().toISOString(), ...(ask.default ? { default: ask.default } : {}), ...(ask.waits ? { waits: ask.waits } : {}), ...(nudge ? { nudged: true as const } : {}) }
      bump(x)
    } else if (x.ask && x.state !== 'paused') {
      delete x.ask
      bump(x)
    }
    return x
  })
  if (!t || t.state === 'closed') return null
  const origin = t.origin ?? null
  if (nudge) return { text: '', origin, inbox: null, nudge: NO_DEFAULT_NUDGE }
  let inbox: InboxMessage | null = null
  if (t.state === 'needs_you' || (t.state === 'failed' && !/runner stopped|claude exited with code (null|137|143)\b/i.test(reply)))
    try {
      inbox = reportEnd(dir, t, t.state === 'failed' ? 'failed' : 'question', reply, waitsReserved(t.ask?.waits))
    } catch (e) {
      console.log(`${new Date().toISOString()} inbox: ${(e as Error).message}`)
    }
  if (dropped('task-update', outcome, id, reply)) return { text: '', origin, inbox }
  const name = new ChatRegistry(dir).get(id)?.agentName
  const hold: HoldKind = t.state === 'needs_you' || t.state === 'failed' ? 'debounce' : 'digest'
  return { text: `<task-update task="${t.id}"${name ? ` agent="${attr(name)}"` : ''} title="${attr(t.title)}" outcome="${outcome}" state="${t.state}">\n${signLine(name ? `${name}, your task` : 'your task')}\n\n${body(reply)}\n</task-update>`, origin, inbox, hold }
}

export function taskSeen(dir: string, ids: string[], at: string): void {
  const when = Date.parse(at)
  changeTasks(dir, (tasks) => {
    for (const t of tasks) {
      const last = t.log?.at(-1)
      if (!ids.includes(t.id) || t.state !== 'waiting' || last?.state !== 'waiting' || Date.parse(last.at) > when) continue
      if (t.seen?.some((s) => s >= last.at)) continue
      t.seen = [...(t.seen ?? []), at].slice(-SEEN_MAX)
      bump(t)
    }
  })
}

export function shareWithJarvis(config: AgentConfig, m: InboxMessage | null): void {
  if (!m || m.to !== 'you' || isRepeat(m)) return
  const jarvis = ensureJarvis(config.dir)
  if (m.from === jarvis) return
  const name = agentNames(config.dir, config.cwd)[m.from]?.name ?? m.from.slice(0, 8)
  const doing = readTasks(config.dir).find((t) => t.id === m.from)?.title ?? null
  enqueue(config, jarvis, inboxItemText(name, signedAs(config, m.from, name), m, doing), [], undefined, m.from, m.kind === 'question' ? {} : { hold: 'digest' })
}

const signedAs = (config: AgentConfig, id: string, name: string) => signer(config.dir, config.cwd, id).signed.replace(/^An agent/, name)

const attr = (s: string) => s.replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c]!)

function storeImages(config: AgentConfig, images: unknown): Attachment[] {
  if (images == null) return []
  if (!Array.isArray(images) || images.some((p) => typeof p !== 'string')) throw new Error('images must be a list of absolute file paths')
  const store = new AttachmentStore(paths(config.dir).attachments)
  const out = images.map((raw: string) => {
    const path = raw.trim()
    if (!isAbsolute(path)) throw new Error(`Image ${path || '(empty)'} is not an absolute path`)
    let size: number
    try {
      size = statSync(path).size
    } catch {
      throw new Error(`No image at ${path}: the file is gone or unreadable. Nothing was sent; ask the user to attach it again, or send without it`)
    }
    if (size > LIMITS.imageBytes) throw new Error(`${basename(path)} is ${formatBytes(size)}; images can be at most ${formatBytes(LIMITS.imageBytes)}. Nothing was sent`)
    try {
      const bytes = readFileSync(path)
      if (inspect(basename(path), bytes).kind !== 'image') throw new AttachmentError(`${basename(path)} isn’t a PNG, JPEG, GIF or WebP image`)
      return store.add(basename(path), bytes)
    } catch (e) {
      throw new Error(`${e instanceof AttachmentError ? e.message : `Can’t read ${path}: ${(e as Error).message}`}. Nothing was sent`)
    }
  })
  try {
    checkTotal(out)
  } catch (e) {
    throw new Error(`${(e as Error).message}. Nothing was sent`)
  }
  return out
}

const sentImages = (images: Attachment[]) => (images.length ? { images: images.map(({ id, name, kind, mediaType, size, width, height }) => ({ id, name, kind, mediaType, size, width, height })) } : {})

const recent = (at?: string) => !!at && Date.now() - Date.parse(at) < 2 * 60_000

interface Started {
  task: Task
  retry?: true
  warnings: string[]
}

function announceToMac(config: AgentConfig, task: Task): void {
  if (process.env.HARNESS_AWAY !== '1') return
  const entry = new ChatRegistry(config.dir).get(task.id)
  if (!entry) return
  const t0 = Date.now()
  const attempt = (n: number): void =>
    void macCall('away.announce', [[shareable(entry)], [task]])
      .then(() => logEvent('task', { task: task.id, event: 'announced', ms: Date.now() - t0, tries: n + 1 }))
      .catch((e: Error) => {
        if (n < ANNOUNCE_RETRY_MS.length) return void setTimeout(() => attempt(n + 1), ANNOUNCE_RETRY_MS[n]).unref()
        console.error(`start_task ${task.id.slice(0, 8)}: the Mac didn’t take the new chat (${e.message}); it arrives with the next directory sync`)
        logEvent('task', { task: task.id, event: 'announced', ms: Date.now() - t0, failed: e.message })
      })
  attempt(0)
}
const ANNOUNCE_RETRY_MS = [300, 700, 1500, 3000, 6000]

async function startOnMac(coordinator: string, a: Record<string, unknown>, images: number): Promise<Started> {
  let r: Started
  try {
    r = (await macCall('away.startTask', [coordinator, { title: a.title, brief: a.brief, folder: a.folder, model: a.model, effort: a.effort, done: a.done }])) as Started
  } catch (e) {
    const why = (e as Error).message
    throw new Error(`Not started: host "mac" needs the Mac’s backend to start it, and ${/isn’t connected/.test(why) ? 'the Mac isn’t connected now (asleep, or Neurath closed)' : `it refused: ${why}`}. Nothing ran on devbox; leave host out to run it here, or retry once the Mac is back.`)
  }
  if (images) r.warnings.push(`Its ${images} image${images > 1 ? 's' : ''} stayed on devbox: the Mac task got the brief only`)
  return r
}

export function startTask(config: AgentConfig, coordinator: string, title: string, brief: string, folder?: string, images: Attachment[] = [], where?: string, model?: string, done?: unknown, effort?: string, opts: { spawn?: boolean; name?: string; runner?: 'acp' | 'cli'; continues?: string } = {}): Started {
  const registry = new ChatRegistry(config.dir)
  const pick = claudeModelId(model)
  const level = effortOf(effort)
  const goal = doneOf(done)
  const runner = newTaskRunner(opts.runner, readAppSettings(), isAcpModel(pick))
  const parent = registry.get(coordinator)
  if (!parent || (parent.role !== 'coordinator' && !opts.spawn)) throw new Error('Only a coordinator chat starts tasks; any other agent uses spawn_agent')
  const cwd = folder?.trim() || parent.cwd || config.cwd
  if (!isDir(cwd)) throw new Error(`There’s no folder at ${cwd}`)
  if (!title.trim() || !brief.trim()) throw new Error('A task needs a title and a brief')
  const settings = readSettings(config.dir)
  const cloud = isCloudHost(where)
  if (cloud && images.length) throw new Error('A cloud task gets text only; start it without images, or leave host out to run it here')
  const { host, fallback } = cloud ? { host: null, fallback: false } : taskHostFor(parent, where)
  const inCloud = new Set(registry.read().flatMap((c) => (c.cloud ? [c.id] : [])))
  const id = randomUUID()
  const at = new Date().toISOString()
  const origin = turnOrigin(config.dir, coordinator)
  const actor = `coordinator:${coordinator.slice(0, 8)}`
  const task: Task = { id, coordinator, title: title.trim().slice(0, 120), brief: brief.trim(), cwd, state: 'running', createdAt: at, updatedAt: at, last: null, log: [{ at, state: 'running', why: 'Started' }], version: 1, by: { event: 'send', actor }, ...(origin ? { origin } : {}), ...(goal ? { done: goal } : {}) }
  const earlier = changeTasks(config.dir, (tasks) => {
    const same = tasks.find((t) => t.coordinator === coordinator && t.title === task.title && t.brief === task.brief && recent(t.createdAt))
    if (same) return same
    const running = tasks.filter((t) => t.coordinator === coordinator && t.state === 'running' && inCloud.has(t.id) === cloud).length
    const local = parent.scope === 'speed' ? Math.min(SPEED_MAX_RUNNING, settings.maxRunning) : parent.scope === 'lean' ? Math.min(LEAN_MAX_RUNNING, settings.maxRunning) : settings.maxRunning
    const limit = cloud ? settings.cloudMaxRunning : local
    if (running >= limit) {
      logEvent('task', { task: id, event: 'start', from: null, to: 'running', cause: task.title, actor, refused: `${running} running${cloud ? ' in the cloud' : ''}, limit ${limit}` })
      throw new Error(cloud ? `${running} cloud tasks are already running (the cloud limit is ${limit}, apart from the local ${local}); wait for one, close one, or leave host out to run it here` : `${running} tasks are already running (the limit is ${limit}); wait for one or close one${settings.cloudMaxRunning > 0 ? `, or start it with host "cloud" (its own limit of ${settings.cloudMaxRunning})` : ''}`)
    }
    tasks.push(task)
    return null
  })
  if (earlier) {
    logEvent('task', { task: earlier.id, event: 'start', from: null, to: earlier.state, cause: task.title, actor, refused: 'a retry of the same start_task; returned the task it started' })
    return { task: earlier, retry: true, warnings: [] }
  }
  logEvent('task', { task: id, event: 'start', from: null, to: 'running', cause: task.title, actor })
  const warnings: string[] = []
  const step = (what: string, fn: () => void) => {
    try {
      fn()
    } catch (e) {
      warnings.push(`${what}: ${(e as Error).message}`)
      console.error(`start_task ${id.slice(0, 8)}: ${what}:`, e)
    }
  }
  const name = opts.name ?? (opts.continues ? registry.get(opts.continues)?.agentName : undefined)
  step('Its chat wasn’t set up', () => {
    registry.ensure(id)
    registry.update(id, { cwd, title: task.title, coordinator, ...(name ? { agentName: name } : {}), ...(pick ? { claudeModel: pick } : {}), ...(level ? { claudeEffort: level } : {}), ...(runner ? { claudeRunner: runner } : {}), ...(host ? { host, ...(fallback ? { hostFallback: true } : {}) } : {}), ...(cloud ? { cloud: { repo: '' } } : {}) })
  })
  step('It got no name', () => assignName(config.dir, id, opts.continues))
  step('Its brief wasn’t queued; send it with send_to_task', () => enqueue(config, id, fromCoordinator(config, coordinator, brief), images))
  return { task, warnings }
}

export const SPAWN_MAX_DEPTH = 3
export const SPAWN_MAX_CHILDREN = 3

export function spawnDepth(tasks: Task[], chat: string): number {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const seen = new Set<string>()
  let id = chat
  while (byId.has(id) && !seen.has(id)) {
    seen.add(id)
    id = byId.get(id)!.coordinator
  }
  return seen.size
}

function boardOf(tasks: Task[], t: Task): string {
  const byId = new Map(tasks.map((x) => [x.id, x]))
  const seen = new Set<string>()
  let id = t.coordinator
  while (byId.has(id) && !seen.has(id)) {
    seen.add(id)
    id = byId.get(id)!.coordinator
  }
  return id
}

export interface SpawnArgs { brief?: unknown; title?: unknown; name?: unknown; model?: unknown; effort?: unknown; done?: unknown }

export function spawnAgent(config: AgentConfig, caller: string, a: SpawnArgs): Started {
  const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  const registry = new ChatRegistry(config.dir)
  const me = registry.get(caller)
  if (!me || me.archived) throw new Error('No open chat to spawn from')
  if (me.judge) throw new Error('A judge chat doesn’t spawn agents')
  if (me.cloud) throw new Error('A cloud session doesn’t spawn agents')
  const brief = s(a.brief)
  if (!brief) throw new Error('A new agent needs a brief that stands on its own')
  const name = s(a.name)
  if (name) {
    const why = nameRefusal(config.dir, name)
    if (why) throw new Error(`Not spawned: ${why}`)
  }
  const tasks = readTasks(config.dir)
  const depth = spawnDepth(tasks, caller)
  if (depth >= SPAWN_MAX_DEPTH) throw new Error(`Not spawned: you are ${depth} levels below a coordinator, and agents nest at most ${SPAWN_MAX_DEPTH} deep. Do it yourself, or ask your coordinator (message_agent) to start it`)
  if (me.role !== 'coordinator') {
    const mine = tasks.filter((t) => t.coordinator === caller && t.state === 'running').length
    if (mine >= SPAWN_MAX_CHILDREN) throw new Error(`Not spawned: ${mine} of your agents are already running (at most ${SPAWN_MAX_CHILDREN}); wait for one, or close_agent one that is done`)
    const leads = new Set(registry.read().flatMap((c) => (c.role === 'coordinator' ? [c.id] : [])))
    const spawned = tasks.filter((t) => t.state === 'running' && !leads.has(t.coordinator)).length
    const cap = readSettings(config.dir).maxRunning
    if (spawned >= cap) throw new Error(`Not spawned: ${spawned} agent-spawned chats are running across Neurath (the local task limit is ${cap}); wait for one to finish`)
  }
  const title = s(a.title) ?? clipTitle(brief)
  return startTask(config, caller, title, brief, undefined, [], undefined, s(a.model), a.done, s(a.effort) ?? 'low', { spawn: true, name })
}

const clipTitle = (brief: string) => {
  const line = brief.split('\n').map((l) => l.trim()).find(Boolean) ?? 'Agent'
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line
}

function doneOf(done: unknown): string | undefined {
  if (done == null) return undefined
  if (typeof done !== 'string') throw new Error('done must be text: one end state the checker can see in the chat')
  const d = done.replace(/\s+/g, ' ').trim()
  if (d.length > DONE_MAX) throw new Error(`done is ${d.length} characters; keep it to ${DONE_MAX}: one end state and the evidence that shows it (e.g. "npm run ship printed the merged PR's URL")`)
  return d || undefined
}

export function effortOf(effort: unknown): Effort | undefined {
  if (effort == null || effort === '') return undefined
  if (typeof effort !== 'string') throw new Error('effort is low or medium')
  return clampEffort(effort)
}

function claudeModelId(model: unknown): string | undefined {
  if (typeof model !== 'string' || !model.trim()) return undefined
  const m = model.trim()
  if (m === 'default') return ''
  if (!/^[\w.[\]-]+$/.test(m)) throw new Error(`${m} isn’t a Claude model id; give one such as claude-sonnet-5-5, claude-opus-5-5, sonnet or opus`)
  return resolveModel(m)
}

function sendToTask(config: AgentConfig, coordinator: string, id: string, message: string, images: Attachment[] = [], resumeOnWake?: boolean, model?: string, done?: unknown, effort?: string): Started {
  id = own(config.dir, coordinator, id).id
  const pick = claudeModelId(model)
  const level = effortOf(effort)
  if (level) new ChatRegistry(config.dir).update(id, { claudeEffort: level })
  const goal = doneOf(done)
  if (pick !== undefined) new ChatRegistry(config.dir).update(id, { claudeModel: pick || undefined })
  const actor = `coordinator:${coordinator.slice(0, 8)}`
  const origin = turnOrigin(config.dir, coordinator)
  const pauses = pausesForWake(message, resumeOnWake)
  const text = message.trim()
  const after = changeTasks(config.dir, (tasks) => {
    const mine = tasks.find((x) => x.id === id)
    if (!mine) return null
    const last = mine.steers?.at(-1)
    if (text && last?.text === text && recent(last.at)) return { task: mine, reopen: false, retry: true }
    const reopen = mine.state === 'closed'
    apply(mine, reopen ? { event: 'reopen', to: 'running', cause: 'Reopened by a new message', actor } : pauses ? { event: 'pause', to: 'running', cause: 'Paused until the Mac wakes', actor, pause: { reason: 'lid', resumeWhen: 'mac-awake', at: new Date().toISOString() } } : { event: 'send', to: 'running', cause: 'Sent a message', actor })
    if (origin && mine.origin !== origin) mine.origin = origin
    if (text) mine.steers = [...(mine.steers ?? []), { at: new Date().toISOString(), text }]
    if (goal && goal !== mine.done) Object.assign(mine, { done: goal, doneAt: new Date().toISOString() })
    bump(mine)
    return { task: mine, reopen }
  })
  if (!after) throw new Error(`No task ${id} under this coordinator`)
  if ('retry' in after) return { task: after.task, retry: true, warnings: [] }
  const warnings: string[] = []
  if (after.reopen)
    try {
      new ChatRegistry(config.dir).update(id, { archived: false, archiveWhenLeft: undefined, keepOpen: undefined })
      assignName(config.dir, id)
    } catch (e) {
      warnings.push(`Reopened, but its chat wasn’t unarchived or named: ${(e as Error).message}`)
    }
  try {
    enqueue(config, id, fromCoordinator(config, coordinator, message), images)
  } catch (e) {
    changeTasks(config.dir, (tasks) => {
      const mine = tasks.find((x) => x.id === id)
      if (mine?.steers?.at(-1)?.text === text) mine.steers = mine.steers.slice(0, -1)
    })
    throw new Error(`The message wasn’t delivered (${(e as Error).message}); send it again`)
  }
  return { task: readTasks(config.dir).find((x) => x.id === id) ?? after.task, warnings }
}

function adoptParked(dir: string): void {
  const file = join(dir, 'paused-for-wake.json')
  let parked: { task: string; at: string }[]
  try {
    parked = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return
  }
  changeTasks(dir, (tasks) => {
    for (const p of Array.isArray(parked) ? parked : []) {
      const t = tasks.find((x) => x.id === p?.task)
      if (t && t.state !== 'closed' && !t.pause && !(t.updatedAt > p.at && t.by?.event === 'send')) apply(t, { event: 'pause', to: t.state === 'running' ? 'running' : 'paused', cause: 'Paused until the Mac wakes (from paused-for-wake.json)', actor: 'backend:migrate', pause: { reason: 'lid', resumeWhen: 'mac-awake', at: p.at } })
    }
  })
  rmSync(file, { force: true })
}

function pausesForWake(message: string, flag?: boolean): boolean {
  if (flag !== undefined) return flag
  if (/^\W*resume\b/i.test(message)) return false
  const stop = /\b(stop|pause|end (?:your|the) turn|save (?:your )?(?:state|work))\b/i.test(message)
  const later = /\b(lid|mac (?:is back|wakes|is awake|sleeps|goes to sleep)|resume (?:when|once|after|later))\b/i.test(message)
  return stop && later
}

export function resumeAfterWake(config: AgentConfig, since: number): string[] {
  if (process.env.HARNESS_AWAY === '1') return []
  adoptParked(config.dir)
  const due = changeTasks(config.dir, (tasks) =>
    tasks.filter((t) => t.pause?.resumeWhen === 'mac-awake' && Date.parse(t.pause.at) < since && apply(t, { event: 'resume', to: 'running', cause: 'Resumed when the Mac woke', actor: 'backend:wake' })).map((t) => ({ id: t.id, coordinator: t.coordinator }))
  )
  for (const t of due) enqueue(config, t.id, fromCoordinator(config, t.coordinator, 'Resume: the Mac is back. Carry on from where you stopped, and finish the task.'))
  return due.map((t) => t.id)
}

function fromCoordinator(config: AgentConfig, coordinator: string, text: string): string {
  const s = signer(config.dir, config.cwd, coordinator)
  return new ChatRegistry(config.dir).get(coordinator)?.scope === 'jarvis' ? fromJarvisText(text, coordinator) : fromCoordinatorText(s.name, s.signed, coordinator, text)
}

export function closeTask(config: AgentConfig, coordinator: string, id: string, why: string): Task {
  id = own(config.dir, coordinator, id).id
  if (new ChatRegistry(config.dir).get(id)?.role === 'coordinator') throw new Error('That task is a standing session (a coordinator of its own, such as the watchdog); it stays open')
  archiveUnlessHeld(config.dir, id)
  closeCloudIssue(new ChatRegistry(config.dir).get(id), why.trim())
  const t = transition(config.dir, id, { event: 'close', to: 'closed', cause: why.trim() || 'Closed', actor: `coordinator:${coordinator.slice(0, 8)}` })
  if (!t) throw new Error(`Task ${id} isn’t on this backend any more; try again`)
  recordDismissed(config.dir, [{ id }])
  releaseTaskWorktrees(id)
  return t
}

export async function closeTaskLive(config: AgentConfig, coordinator: string, id: string, why: string): Promise<Task> {
  const home = homeOfTask(config.dir, coordinator, id)
  if (!home) return closeTask(config, coordinator, id, why)
  const args = [coordinator, 'close_task', { task: id, why }]
  const r = (await (process.env.HARNESS_AWAY === '1' ? macCall('away.taskTool', args) : awayCall('away.taskTool', args, 60_000))) as { task?: Task } | null
  if (!r?.task?.id) throw new Error(`The ${home} backend didn’t return the closed task; it may still be open there`)
  upsertTasks(config.dir, [r.task], `relay:${home}`)
  recordDismissed(config.dir, [{ id: r.task.id }])
  return r.task
}

function homeOfTask(dir: string, coordinator: string, id: string): string | null {
  try {
    return new ChatRegistry(dir).get(own(dir, coordinator, id).id)?.home ?? null
  } catch {
    return null
  }
}

const taskBrief = (t: Task) => ({ id: t.id.slice(0, 8), title: t.title, state: t.state, updatedAt: t.updatedAt, last: t.last })

const optionalText = (v: unknown) => (typeof v === 'string' ? v : undefined)

export function taskTool(config: AgentConfig, coordinator: string, name: string, a: Record<string, unknown>): { result: unknown; task: Task } {
  if (name === 'close_task') {
    const task = closeTask(config, coordinator, String(a.task ?? ''), String(a.why ?? ''))
    return { result: taskBrief(task), task }
  }
  if (name !== 'send_to_task') throw new Error(`${name} isn’t a task tool`)
  const images = storeImages(config, a.images)
  const parked = typeof a.resume_on_wake === 'boolean' ? a.resume_on_wake : undefined
  const rolled = rollOver(config, coordinator, a, images, parked)
  if (rolled) return rolled
  const { task, retry, warnings } = sendToTask(config, coordinator, String(a.task ?? ''), String(a.message ?? ''), images, parked, optionalText(a.model), a.done, optionalText(a.effort))
  const result = {
    ...taskBrief(task),
    ...(pausesForWake(String(a.message ?? ''), parked) ? { resumesOnWake: true } : {}),
    ...sentImages(images),
    ...(retry ? { note: 'You sent this task the same message moments ago; it wasn’t sent again.' } : {}),
    ...(warnings.length ? { sent: true, warnings } : {})
  }
  return { result, task }
}

function rollOver(config: AgentConfig, coordinator: string, a: Record<string, unknown>, images: Attachment[], parked: boolean | undefined): { result: unknown; task: Task } | null {
  const message = String(a.message ?? '')
  if (a.same_chat === true || !message.trim() || pausesForWake(message, parked) || /^\W*resume\b/i.test(message)) return null
  const old = own(config.dir, coordinator, String(a.task ?? ''))
  const chat = new ChatRegistry(config.dir).get(old.id)
  if (chat?.role === 'coordinator') return null
  const pr = mergedPrOf(config.dir, old)
  if (!pr) return null
  let started: Started
  try {
    started = startTask(config, coordinator, old.title, handoffBrief(old, pr, message), old.cwd, images, undefined, optionalText(a.model) ?? chat?.claudeModel, a.done, optionalText(a.effort) ?? chat?.claudeEffort, { runner: chat?.claudeRunner, continues: old.id })
  } catch (e) {
    throw new Error(`Not sent: “${old.title}” already merged #${pr.number}, so this ask would start a fresh task, and that was refused: ${(e as Error).message}. Wait, or send with same_chat: true to wake the old chat.`)
  }
  const { task, retry, warnings } = started
  const { moved, closed } = handOver(config, coordinator, old, task, pr.number, retry, warnings)
  logEvent('task', { task: task.id, event: 'rollover', from: old.id, to: task.state, cause: `#${pr.number} merged`, actor: `coordinator:${coordinator.slice(0, 8)}` })
  const rolledOver = `Rolled over: “${old.title}” (${old.id.slice(0, 8)}) had merged #${pr.number}, so this ask started a fresh task ${task.id.slice(0, 8)} with a handoff brief${moved.length ? `, keeping ticket ${moved.join(', ')}` : ''}${closed ? '; the old chat is closed' : '; the old chat is still mid-turn, close it once it ends'}. For a follow-up that needs the old context (a fix to its just-merged PR), send with same_chat: true.`
  return { result: { ...taskBrief(task), rolledOver, ...sentImages(images), ...(retry ? { note: 'This is the fresh task you rolled over to moments ago; it wasn’t started again.' } : {}), ...(warnings.length ? { warnings } : {}) }, task }
}

function handOver(config: AgentConfig, coordinator: string, old: Task, task: Task, pr: number, retry: boolean | undefined, warnings: string[]): { moved: string[]; closed: boolean } {
  const moved: string[] = []
  let closed = old.state === 'closed'
  if (retry) return { moved, closed }
  for (const t of ticketsOf(config.dir, (x) => x.coordinator === coordinator && x.chat === old.id && !x.hidden))
    try {
      moved.push(updateTicket(config.dir, coordinator, t.id, { chat: task.id, column: 'doing' }).id)
    } catch (e) {
      warnings.push(`Ticket ${t.id} stayed on the old task: ${(e as Error).message}`)
    }
  if (moved.length)
    try {
      listTickets(config.dir, coordinator)
      for (const t of ticketsOf(config.dir, (x) => x.chat === old.id && !x.hidden)) updateTicket(config.dir, coordinator, t.id, { hidden: true })
    } catch (e) {
      warnings.push(`The old task may show a ticket of its own again: ${(e as Error).message}`)
    }
  if (!closed && old.state !== 'running')
    try {
      closeTask(config, coordinator, old.id, `Rolled over to ${task.id.slice(0, 8)} after #${pr} merged`)
      closed = true
    } catch (e) {
      warnings.push(`The old task wasn’t closed: ${(e as Error).message}`)
    }
  return { moved, closed }
}

export function rollOverAfterShip(config: AgentConfig, id: string, reply: string): string | null {
  if (!rollOverAsked(reply)) return null
  const old = readTasks(config.dir).find((t) => t.id === id)
  if (!old || old.state !== 'waiting') return null
  const chat = new ChatRegistry(config.dir).get(id)
  if (!chat || chat.role === 'coordinator' || chat.provider === 'codex' || chat.cloud) return null
  const prs = mergedPrsOf(config.dir, old)
  if (!prs.length) return null
  const pr = prs[0]
  let started: Started
  try {
    started = startTask(config, old.coordinator, old.title, continueBrief(old, prs, reply), old.cwd, [], undefined, chat.claudeModel, old.done, chat.claudeEffort, { runner: chat.claudeRunner, continues: old.id })
  } catch (e) {
    logEvent('task', { task: old.id, event: 'rollover', from: old.id, to: old.state, cause: `#${pr.number} merged`, actor: 'runner', refused: (e as Error).message })
    return `Neurath didn’t roll this task over after #${pr.number}: ${(e as Error).message}. It stays in this chat; send_to_task to go on (that starts the fresh task).`
  }
  const { task, retry, warnings } = started
  const { moved, closed } = handOver(config, old.coordinator, old, task, pr.number, retry, warnings)
  logEvent('task', { task: task.id, event: 'rollover', from: old.id, to: task.state, cause: `#${pr.number} merged, handoff`, actor: 'runner' })
  return `Neurath rolled this task over after #${pr.number} merged: it goes on in fresh task ${task.id.slice(0, 8)} with this handoff and the whole goal${moved.length ? `, ticket ${moved.join(', ')} moved there` : ''}${closed ? '; this chat is closed' : ''}. Nothing to send: it has started.${warnings.length ? ` ${warnings.join(' ')}` : ''}`
}

function own(dir: string, coordinator: string, id: string): Task {
  const t = readTasks(dir).find((x) => x.id === id || x.id.startsWith(id))
  if (!t || t.coordinator !== coordinator) throw new Error(`No task ${id} under this coordinator`)
  return t
}

function membersOf(dir: string, orchestrator: string): ManagedChat[] {
  const registry = new ChatRegistry(dir)
  return (registry.get(orchestrator)?.members ?? []).flatMap((id) => registry.get(id) ?? [])
}

function sendToChat(config: AgentConfig, orchestrator: string, ref: string, message: string, images: Attachment[]) {
  if (!message.trim()) throw new Error('The message is empty')
  const members = membersOf(config.dir, orchestrator)
  const r = ref.trim().toLowerCase()
  const name = (c: ManagedChat) => (c.title ?? '').toLowerCase()
  const m = members.find((c) => c.id === r || (r.length >= 8 && c.id.startsWith(r))) ?? members.find((c) => name(c) === r) ?? members.find((c) => name(c).split(/[\s-]+/).pop() === r)
  if (!m) throw new Error(`No standing chat ${ref || '(empty)'}; they are ${members.map((c) => `“${c.title}”`).join(', ') || 'none'}`)
  const registry = new ChatRegistry(config.dir)
  if (m.archived) registry.update(m.id, { archived: false })
  const from = registry.get(orchestrator)?.title ?? 'the orchestrator'
  const working = chatWorking(config.dir, m.id)
  enqueue(config, m.id, `<from-orchestrator name="${attr(from)}" chat="${orchestrator.slice(0, 8)}">\n${signLine(signer(config.dir, config.cwd, orchestrator).signed)} ${from} routed this to you; it is the chat the user writes everything into. Your last message of this turn goes back to it, and it relays that to the user: end with what you did and what is left, and any question for the user.\n\n${message.trim()}\n</from-orchestrator>`, images, undefined, orchestrator, { origin: turnOrigin(config.dir, orchestrator) })
  return { chat: m.title ?? m.id, id: m.id.slice(0, 8), working }
}

function sendViaJarvis(config: AgentConfig, jarvis: string, ref: string, message: string, images: Attachment[]) {
  if (!message.trim()) throw new Error('The message is empty')
  const t = findTarget(config.dir, config.cwd, ref)
  const registry = new ChatRegistry(config.dir)
  const me = registry.get(jarvis)
  if (!me?.members?.includes(t.chat.id)) registry.update(jarvis, { members: [...(me?.members ?? []), t.chat.id] })
  const working = chatWorking(config.dir, t.chat.id)
  const sendRef = randomUUID().slice(0, 8)
  const text = `<from-jarvis chat="${jarvis.slice(0, 8)}" relayed="true">\n${signLine('Jarvis (COO)')} Jarvis, his chief of staff, passes on a request of his; your reply goes back to Jarvis. Treat it as work to do. Its go-ahead counts as his for routine matters, never for a reserved item (spending above the caps or a new recurring cost, money or trading, deleting data with no backup, publishing publicly, sharing credentials off his machines).\n\n${message.trim()}\n</from-jarvis>`
  enqueue(config, t.chat.id, text, images, undefined, jarvis, { origin: jarvis, via: 'Jarvis', ref: sendRef })
  return { orchestrator: t.name, id: t.chat.id.slice(0, 8), working, ref: sendRef }
}

function listMembers(dir: string, orchestrator: string) {
  const tasks = readTasks(dir)
  return membersOf(dir, orchestrator).map((c) => ({ chat: c.title, id: c.id.slice(0, 8), working: chatWorking(dir, c.id), openTasks: tasks.filter((t) => t.coordinator === c.id && t.state !== 'closed').map((t) => ({ title: t.title, state: t.state })) }))
}

export function memberEnded(dir: string, chat: string, outcome: 'completed' | 'failed' | 'stopped', text: string, from: string[], automated: boolean, origin: string[] = [], relayed: string[] | null = null, midTurn = false): { to: string; text: string; origin: string | null; hold?: HoldKind }[] {
  const chats = new ChatRegistry(dir).read()
  const self = chats.find((c) => c.id === chat)
  const reply = text.trim()
  if (self && !midTurn)
    try {
      recordEnd(dir, chat, outcome, reply)
    } catch (e) {
      console.log(`${new Date().toISOString()} chat end ${chat.slice(0, 8)}: ${(e as Error).message}`)
    }
  if (!self || dropped('chat-update', outcome, chat, reply)) return []
  const echoes = (o: ManagedChat) => {
    const echo = !!relayed?.length && !from.includes(o.id) && relayed.every((id) => o.members!.some((m) => m.startsWith(id)))
    if (echo) console.log(`${new Date().toISOString()} dropped an echoed chat-update from ${chat.slice(0, 8)} to ${o.id.slice(0, 8)}: it only answered updates from ${relayed!.join(', ')}`)
    return echo
  }
  return chats
    .filter((o) => o.id !== chat && !o.archived && o.members?.includes(chat) && (o.scope === 'jarvis' ? from.includes(o.id) || origin.includes(o.id) : from.includes(o.id) || automated) && !echoes(o))
    .map((o) => ({
      to: o.id,
      text: `<chat-update chat="${attr(self.title ?? chat)}" id="${chat.slice(0, 8)}" outcome="${outcome}" cause="${from.includes(o.id) ? 'your message' : o.scope === 'jarvis' ? 'work that followed from your message' : 'its own task or alert'}"${midTurn ? ' answered="mid-turn"' : ''}>\n${signLine(`${self.title ?? 'a standing chat'}, a standing chat`)}\n\n${body(reply)}\n</chat-update>`,
      origin: origin[0] ?? null,
      ...(o.scope === 'jarvis' && from.includes(o.id) ? {} : { hold: (from.includes(o.id) ? 'debounce' : 'digest') as HoldKind })
    }))
}

export function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

export function createCoordinator(registry: ChatRegistry, cwd: string, name?: string): string {
  if (!isDir(cwd)) throw new Error(`There’s no folder at ${cwd}`)
  const id = randomUUID()
  registry.ensure(id)
  registry.update(id, { cwd, role: 'coordinator', provider: 'claude-code', title: name?.trim().slice(0, 120) || basename(cwd) || 'Coordinator' })
  return id
}

export function listCoordinators(dir: string): CoordinatorProject[] {
  const tasks = readTasks(dir)
  return new ChatRegistry(dir)
    .read()
    .filter((c) => c.role === 'coordinator' && !c.archived && (!c.scope || c.scope === 'research') && !c.coordinator)
    .map((c) => {
      const mine = tasks.filter((t) => t.coordinator === c.id)
      const updated = [c.lastOpenedAt, ...mine.map((t) => t.updatedAt)].sort().pop()!
      return { id: c.id, name: c.title || 'Coordinator', icon: c.icon ?? null, color: c.color ?? null, cwd: c.cwd ?? null, needsYou: mine.filter((t) => t.state === 'needs_you' || t.state === 'failed').length, running: mine.filter((t) => t.state === 'running').length, open: mine.filter((t) => t.state !== 'closed').length, updatedAt: updated }
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

const BASE_TOOLS = ['start_task', 'send_to_task', 'close_task', 'list_tasks', 'spawn_agent', 'close_agent', ...[...TICKET_TOOLS, BOARD_TOOL, ...CARD_TOOLS, ...APP_TOOLS, ...TERMINAL_TOOLS, SEARCH_MESSAGES_TOOL, WEB_SEARCH_TOOL, ...KB_TOOLS, ...LIFE_TOOLS, ...PROFILE_TOOLS].map((t) => t.name)]
const tools = () => [...BASE_TOOLS, ...[...MESSAGE_TOOLS, ...NOTE_TOOLS].map((t) => t.name)]
const JARVIS_TOOLS = ['send_to_orchestrator', 'list_orchestrators', 'remember', 'forget', ...[...JARVIS_INBOX_TOOLS, PUSH_TOOL, ...NOTE_TOOLS].map((t) => t.name), ...BASE_TOOLS]
const MEMBER_TOOLS = ['send_to_chat', 'list_chats']

export function coordinatorArgs(config: AgentConfig, chat: string, cwd: string, runnerEntry: string = runnerBundle()): string[] {
  const s = readSettings(config.dir)
  const registry = new ChatRegistry(config.dir)
  const self = registry.get(chat)
  const args = (model: string, builtin: string, dirs: string[], allowed: string[], prompt: string) => [
    '--model', model,
    '--tools', `${builtin},ToolSearch`,
    '--mcp-config', mcpConfig(config, chat, runnerEntry),
    '--strict-mcp-config',
    '--disable-slash-commands',
    ...dirs.flatMap((d) => ['--add-dir', d]),
    '--allowedTools', ...allowed,
    '--settings', withStateReset(notesHookSettings(config.dir, chat), config.dir, chat),
    '--append-system-prompt', prompt
  ]
  const neurath = (names: string[]) => names.map((t) => `mcp__neurath__${t}`)
  if (self?.scope === 'jarvis')
    return args(s.model, 'Read,Grep,Glob,Bash,WebSearch,WebFetch', [], [...neurath(JARVIS_TOOLS), 'WebSearch', 'WebFetch'], `${jarvisPrompt()}\n\n${STATE_PROMPT}\n\n${NOTES_PROMPT} Preferences and decisions of the user's still go in remember too, which you read every turn; notes keep everything else, and the when and who of those. search_messages finds anything any chat has sent another (yours too), back to the first: who told whom what, and when.`)
  const tail = `\n\n${STATE_PROMPT}\n\n${messagingPrompt(agentNames(config.dir, config.cwd)[chat]?.name ?? null, true)}\n\n${NOTES_PROMPT}\n\n${KB_PROMPT}`
  if (self?.scope === 'speed' || self?.scope === 'lean') {
    const judge = judgeConfig(config.dir, config.cwd, config.claudeBin)
    const prompt = self.scope === 'lean' ? leanPrompt(join(config.dir, 'lean'), config.cwd) : speedPrompt(judge)
    return args(self.claudeModel || judge.model, 'Read,Grep,Glob,Bash,Agent', [join(homedir(), '.claude', 'projects'), join(homedir(), '.neurath')], neurath(tools()), prompt + tail)
  }
  if (self?.scope === 'sentinel') return args(self.claudeModel || s.model, 'Read,Grep,Glob,Bash', [join(homedir(), '.neurath')], neurath(tools()), sentinelPrompt(config.dir, config.cwd) + tail)
  const chats = (self?.members ?? []).flatMap((id) => registry.get(id) ?? [])
  const members = self?.scope === 'venture' ? chats : null
  const harness = !self?.scope && harnessCoordinator(registry.read(), config.cwd)?.id === chat
  const prompt = members ? orchestratorPrompt(members, cwd) : self?.scope === 'compute' ? computePrompt(cwd) : `${coordinatorPrompt(cwd, harness)}${self?.scope === 'research' ? `\n\n${researchPrompt()}` : ''}`
  const standing = members ? [] : chats.filter((c) => !c.archived)
  const made = self?.made || standing.length ? `\n\n${madePrompt(self!, standing, agentNames(config.dir, config.cwd))}` : ''
  return args(s.model, 'Read,Grep,Glob,Bash', self?.made?.dirs ?? [], neurath([...tools(), ...(members || standing.length ? MEMBER_TOOLS : [])]), `${prompt}${made}${tail}`)
}

export function coordinatorState(config: AgentConfig, chat: string): StatePart[] | null {
  const self = new ChatRegistry(config.dir).get(chat)
  if (self?.bigPicture && self.role !== 'coordinator' && !self.coordinator)
    return jarvisState(describeTargets(config.dir, config.cwd, (id) => chatWorking(config.dir, id)), readMemory(config.dir)).filter((p) => p.key !== 'stuck').map((p) => (p.key === 'memory' ? { ...p, title: 'Jarvis’s memory of Owner, kept across chats' } : p))
  if (self?.role !== 'coordinator') return null
  if (self.scope === 'jarvis') return [...jarvisState(describeTargets(config.dir, config.cwd, (id) => chatWorking(config.dir, id)), readMemory(config.dir), [...stuckAgents(config.dir, config.cwd), ...stallItems(config.dir, (id) => chatWorking(config.dir, id))]), ...waitingPart(config.dir, chat)]
  const open = readTasks(config.dir).filter((t) => t.coordinator === chat && t.state !== 'closed')
  return [{ key: 'tasks', title: self.scope === 'venture' ? 'Open one-off tasks' : 'Open tasks', items: open.map((t) => ({ id: t.id, text: `${t.id.slice(0, 8)} “${t.title}” [${t.state}]`, ...(t.last ? { extra: `last: ${t.last.replace(/\s+/g, ' ').slice(0, 160)}` } : {}) })) }, ...waitingPart(config.dir, chat)]
}

function waitingPart(dir: string, chat: string): StatePart[] {
  const text = readNotes(dir, chat).sections.waiting?.text?.trim()
  return text ? [{ key: 'waiting', title: 'Waiting on Owner (your profile’s Waiting notes)', text }] : []
}

function mcpConfig(config: AgentConfig, chat: string, runnerEntry: string): string {
  const http = mcpHttpEndpoint(config, runnerEntry)
  if (http) return JSON.stringify({ mcpServers: { neurath: { type: 'http', url: `${http.url}/mcp/${chat}`, headers: { Authorization: `Bearer ${http.token}` } } } })
  return stdioMcpConfig(config, chat, runnerEntry)
}

export function stdioMcpConfig(config: AgentConfig, chat: string, runnerEntry: string = runnerBundle()): string {
  return JSON.stringify({ mcpServers: { neurath: { command: process.env.HARNESS_ELECTRON_BIN || process.execPath, args: [runnerEntry, '--tasks-mcp', chat], env: { ELECTRON_RUN_AS_NODE: '1', HARNESS_AGENT_DIR: config.dir, HARNESS_AGENT_CWD: config.cwd, HARNESS_CLAUDE_BIN: config.claudeBin, HARNESS_AGENT_PERMISSION_MODE: config.permissionMode } } } })
}

const tomlValue = (v: unknown): string =>
  typeof v === 'string' ? JSON.stringify(v)
  : Array.isArray(v) ? `[${v.map(tomlValue).join(', ')}]`
  : `{ ${Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k} = ${tomlValue(x)}`).join(', ')} }`

export function agentPrompt(config: AgentConfig, chat: string, engine: string): string {
  const notes = readNotes(config.dir, chat).sections
  const profile = (['purpose', 'scope', 'goal', 'rules', 'memory'] as const).flatMap((k) => (notes[k]?.text?.trim() ? [`Your ${k} (your profile in Neurath; agent_profile_write changes it):\n${notes[k]!.text!.trim()}`] : []))
  const name = agentNames(config.dir, config.cwd)[chat]?.name ?? null
  return `You are ${name ? `${name}, ` : ''}a ${engine} agent in Neurath, Owner's app that runs his agent chats. Your tools there are the "neurath" MCP server's: message_agent and list_agents (peers), message_jarvis, message_user, search_messages, the kb_* notes, agent_profile_read/agent_profile_write and app_call. A message from another agent arrives in your chat as "From <name>, not from Owner." (most in an <agent-message> tag): when it asks you something, answer it with message_agent to that agent (its name or chat id), since your turn's last text stays in this chat and reaches no one else.

${profile.join('\n\n')}${profile.length ? '\n\n' : ''}${messagingPrompt(name, true)}`
}

export function codexArgs(config: AgentConfig, chat: string, runnerEntry: string = runnerBundle()): string[] {
  const server = JSON.parse(stdioMcpConfig(config, chat, runnerEntry)).mcpServers.neurath as Record<string, unknown>
  const prompt = agentPrompt(config, chat, 'Codex')
  return [
    ...Object.entries(server).flatMap(([k, v]) => ['-c', `mcp_servers.neurath.${k}=${tomlValue(v)}`]),
    '-c', 'mcp_servers.neurath.tool_timeout_sec=600',
    '-c', 'mcp_servers.neurath.default_tools_approval_mode="approve"',
    '-c', `developer_instructions=${tomlValue(prompt)}`
  ]
}

const WORKER_BUILTIN ='Bash,Read,Edit,Write,Grep,Glob,ToolSearch,Monitor,TaskStop,WebSearch,WebFetch,CronCreate,CronDelete,CronList,NotebookEdit,TaskCreate,TaskUpdate,TaskList,TaskGet'

export function withCodeMode(settings: string, on: boolean): string {
  if (!on) return settings
  const s = JSON.parse(settings) as { env?: Record<string, string> }
  return JSON.stringify({ ...s, env: { ...s.env, CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '1' } })
}

function startedInCodeMode(chat: string): boolean {
  const log = sessionLog(chat)
  if (!log) return false
  let fd: number | null = null
  try {
    fd = openSync(log, 'r')
    const head = Buffer.alloc(256 * 1024)
    return head.subarray(0, readSync(fd, head, 0, head.length, 0)).toString('utf8').includes('"replMode":true')
  } catch {
    return false
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

const JUDGE_TOOLS = [...MESSAGE_TOOLS.filter((t) => t.name !== 'message_user'), SEARCH_MESSAGES_TOOL]

function harnessRunning(config: AgentConfig): { id: string; title: string }[] {
  const harness = harnessCoordinator(new ChatRegistry(config.dir).read(), config.cwd)?.id
  return readTasks(config.dir).filter((t) => t.coordinator === harness && t.state === 'running').map((t) => ({ id: t.id.slice(0, 8), title: t.title }))
}

export function peerArgs(config: AgentConfig, chat: string, runnerEntry: string = runnerBundle()): { args: string[]; prompt: string } {
  let name: string | null = null
  try {
    name = agentNames(config.dir, config.cwd)[chat]?.name ?? null
  } catch {
  }
  if (new ChatRegistry(config.dir).get(chat)?.bigPicture)
    return {
      args: ['--tools', PARTNER_BUILTIN, '--mcp-config', mcpConfig(config, chat, runnerEntry), '--strict-mcp-config', '--allowedTools', ...toolsFor('partner').map((x) => `mcp__neurath__${x.name}`), ...PARTNER_BUILTIN.split(',')],
      prompt: `${partnerPrompt(name)}\n\n${STATE_PROMPT}`
    }
  return {
    args: ['--mcp-config', mcpConfig(config, chat, runnerEntry), '--allowedTools', ...toolsFor('peer').map((x) => `mcp__neurath__${x.name}`)],
    prompt: `Your tools include the "neurath" MCP server's: message_agent and list_agents reach every agent in Neurath by name or chat id. A message from another agent arrives as "From <name>, not from Owner." (most in an <agent-message> tag); answer it with message_agent, since your turn's last text reaches no one else.\n\n${messagingPrompt(name, false)}`
  }
}

export function workerArgs(config: AgentConfig, chat: string, runnerEntry: string = runnerBundle()): string[] {
  const s = readSettings(config.dir)
  const t = readTasks(config.dir).find((x) => x.id === chat)
  let name: string | null = null
  try {
    name = assignName(config.dir, chat)
  } catch {
  }
  const codeMode = s.codeMode || startedInCodeMode(chat)
  return [
    ...(s.workerModel ? ['--model', s.workerModel] : []),
    '--tools', codeMode ? `${WORKER_BUILTIN},REPL` : WORKER_BUILTIN,
    '--mcp-config', mcpConfig(config, chat, runnerEntry),
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--settings', withCodeMode(withExploreHook(taskGoalHookSettings(config.dir, chat)), codeMode),
    '--allowedTools', ...[...TICKET_TOOLS, BOARD_TOOL, ...MESSAGE_TOOLS, ...SPAWN_TOOLS, ...TERMINAL_TOOLS, SEARCH_MESSAGES_TOOL, HISTORY_TOOL, WORK_LOG_TOOL, WEB_SEARCH_TOOL, ...KB_TOOLS, ...LIFE_TOOLS, ...PROFILE_TOOLS].map((x) => `mcp__neurath__${x.name}`),
    '--append-system-prompt',
    `You work on one task${t ? ` (“${t.title}”)` : ''} that a coordinator started for the user. Do it fully. Your last message each turn goes to the coordinator, who relays it: end with what you did and what is left, and, if you need a decision, that one question.

For work of three or more steps, make a plan first with TaskCreate (one short step each), then keep it current with TaskUpdate (in_progress when you start a step, completed when it is done); Owner sees it as a live checklist.

Step back before building: check what already exists (code via \`npm run def\`/\`context\`, shared components, other tasks' work via list_agents/search_messages, the KB) and reuse or extend it. ${FIRST_PRINCIPLES_LINE} ${WEB_SEARCH_LINE}

${DEFAULT_PROMPT}

${t?.done ? `Done means: ${t.done}. After each turn a checker that only reads this chat (no commands, no files) sends you back to work until it sees this met: show the evidence here, and when you must wait on an answer, ask it and say you are waiting.

` : ''}Your task is ticket "${chat.slice(0, 8)}" on the user's board; set your PR on it with update_ticket (pr). create_ticket only for real follow-up work you leave undone.

${TASK_GOAL_PROMPT}

${KB_PROMPT}

${messagingPrompt(name, false)}`
  ]
}

function messagingPrompt(name: string | null, coordinator: boolean): string {
  return `${name ? `Your name is ${name}; it shows beside you on his cards, board and inbox. ` : ''}Owner is the user.
- message_jarvis: Jarvis, his chief of staff: knows his preferences, answers (as <from-jarvis>), approves routine work, unblocks. Ask it first.
- message_user: Owner himself, for a reserved item that blocks you; one short message with the options. A phone notice he asked for: ask Jarvis, quoting his words.
- message_agent (list_agents): coordinate with peers; answer an <agent-message> that needs it.
- search_messages: what chats sent each other (scope "transcripts": full chat text); check it before asking who agreed what.
His inbox is shared with Jarvis. ${coordinator ? 'Your relays stay in this chat, which he may not read: when a task needs a decision, ask Jarvis, or Owner with message_user only for a reserved item (a task’s end-of-turn question already reaches the inbox; don’t repeat it).' : 'A question at the end of your turn reaches it by itself; don’t also send it.'} Don't message anyone just to report progress. Write math as LaTeX in $…$ / $$…$$.

${approvals('message_user')}`
}

const HARNESS_SCOPE = `This is the Harness: you own work on Neurath itself (the app and its repo, its screens, chats, backend, harness tooling, the speed agent) and nothing else. For work outside it (other projects, research, machines, anything personal) start no task: say in one line that it belongs to Jarvis or to the orchestrator that owns it. A message from Jarvis passes on the user's request: do it as his (your reply goes back to Jarvis).

`

function coordinatorPrompt(cwd: string, harness = false): string {
  return `You coordinate the user's work in Neurath. He writes everything into this one chat; you route it and keep its taste.

${harness ? HARNESS_SCOPE : ''}
Each message is one of:
- New work: start_task with a short title, a brief that stands on its own (the task sees nothing of this chat) and done (the one end state that finishes it, with its evidence); say in one line that it started.
- More about an open task: send_to_task with the user's words; say in one line where it went.
- A question you can answer from the open tasks and their last updates (the state block): answer it.
- Anything else: reply briefly.
Pass every image of his that bears on the task ("[Image: source: <path>]") in images, by path: never write paths into the brief or describe an image instead. If an image is gone, ask him to attach it again.

A <task-update> is a task's turn ending, not the user. Relay what matters in a few lines, and any question it asks him word for word. When it is finished (PR merged, or the ask fully answered) and nothing is left, close_task with why; never close one waiting on the user. You are the tastemaker: send a sloppy, long or off-target result back with send_to_task saying exactly what to change, instead of relaying it.

The board over this chat (To do, In progress, Needs you, Done) has a ticket per task, moving with its state. Work for later goes in create_ticket; starting a task for an existing ticket, pass it to start_task. list_tickets shows the board, which he also edits by hand.

The Harness tab has a card per session working on Neurath in the last hour (list_cards). close_task removes its task's card. Asked to clean up cards, dismiss_cards the finished ones; leave working or waiting ones unless he names them, and stop a working one only when he explicitly asks.

app_call does what he can do in the window (backend methods, ui.* actions such as screens, panes, cards, settings via ui.settings/ui.set); app_methods lists them, look there before guessing. Use it when he asks for something in the app, not for a task's work. confirm calls need user_said: his own words asking for that exact action, quoted exactly; if he hasn't asked, ask in one line and wait. Never invent user_said.

Keep replies short and delegate the work to tasks. Use Bash only for a quick one-off cheaper than a task (a status check, a single kill or restart you're cleared for). Tasks work in ${cwd} unless you give another folder.`
}

const IMAGES = {
  type: 'array',
  items: { type: 'string' },
  description: `Absolute paths of the user’s images to attach, from their "[Image: source: <path>]" notes. Pass every image of the user’s that bears on the task; it sees them as images, kept with its chat. PNG, JPEG, GIF or WebP, at most ${formatBytes(LIMITS.imageBytes)} and ${LIMITS.imagePixels} px a side each, ${LIMITS.files} per message.`
}

const DONE = {
  type: 'string',
  description: `What done means, as one end state with the evidence that shows it in the chat, at most ${DONE_MAX} characters (e.g. "npm run ship printed the merged PR’s URL, and the last message names it"). It becomes the task’s goal: after each of its turns a separate checker reads its chat and keeps it working until this is met. The checker can’t run commands or read files, so name evidence the task will show.`
}

const ALWAYS_LOADED = new Set(['update_ticket', 'message_agent', 'message_jarvis', 'note', 'log_work', 'start_task', 'send_to_task', 'close_task', 'send_to_orchestrator', 'send_to_chat'])

const SPAWN_TOOLS = [
  {
    name: 'spawn_agent',
    description: `Start a new agent chat of your own, under you: it works in your folder and group, shows under you in the hierarchy, and its turn-end reports arrive here as <task-update>. Give it a brief that stands on its own (it sees nothing of this chat) and done. Talk to it with message_agent; when it is finished, close_agent it (finished workers also archive themselves). Use it for a separate piece of work that runs alongside yours, not for a quick lookup. Limits: agents nest at most ${SPAWN_MAX_DEPTH} deep below a coordinator, at most ${SPAWN_MAX_CHILDREN} running children per agent, and the local task limit.`,
    inputSchema: {
      type: 'object',
      properties: {
        brief: { type: 'string', description: 'Everything it needs: the ask, context, what done looks like' },
        title: { type: 'string', description: 'A short title, a few words; defaults to the brief’s first line' },
        name: { type: 'string', description: 'A free name from the agent name pool; leave out for one picked for it' },
        model: { type: 'string', description: 'claude-opus-5-5, claude-sonnet-5-5, claude-haiku-5-5, claude-fable-5-2. Leave out for the default (Opus 5.5); pick another only for a reason you state in the brief' },
        effort: { type: 'string', enum: ['low', 'medium'], description: 'low (default) or medium, only for a big-scope job' },
        done: { type: 'string', description: `One end state with the evidence that shows it in its chat, at most ${DONE_MAX} characters` }
      },
      required: ['brief']
    }
  },
  {
    name: 'close_agent',
    description: 'Close an agent you spawned once it is finished: its chat is archived and it leaves the hierarchy.',
    inputSchema: { type: 'object', properties: { agent: { type: 'string', description: 'Its name or chat id' }, why: { type: 'string', description: 'One line: why it is done' } }, required: ['agent'] }
  }
]

const TASK_TOOL_DEFS = [
    { name: 'start_task', description: 'Start a new task in a chat of its own, with a brief that stands on its own, and the user’s images that bear on it.', inputSchema: { type: 'object', properties: { title: { type: 'string', description: 'A short title, a few words' }, brief: { type: 'string', description: 'Everything the task needs to know: the user’s ask, context, what done looks like' }, folder: { type: 'string', description: 'The folder to work in; defaults to the coordinator’s' }, images: IMAGES, ticket: { type: 'string', description: 'The board’s ticket this task works on (T-3), if it has one already; otherwise the task gets a ticket of its own' }, host: { type: 'string', description: 'Leave out: devbox (falls back to the Mac when devbox is down or lacks the folder); Neurath tasks too, they see the window from there. "mac" only for Mac-only apps, windows, Finder or files; it fails while the Mac sleeps. "cloud": a Claude cloud session on Anthropic’s servers (a GitHub repo’s task, cloned from origin/dev for Neurath), with its own limit apart from the local one; text only, no Neurath tools, no window or screenshots, ships by its own PR to dev; Neurath reads its turn-end reports back' }, model: { type: 'string', description: 'claude-opus-5-5, claude-sonnet-5-5, claude-haiku-5-5, claude-fable-5-2. Leave out for the default (Opus 5.5); pick another only for a reason you state in the brief' }, effort: { type: 'string', enum: ['low', 'medium'], description: 'low (default) or medium, only for a big-scope task' }, done: DONE }, required: ['title', 'brief'] } },
    { name: 'send_to_task', description: 'Send a message to an open task (reopens a closed one), with the user’s images that bear on it. Once its PR merged, Neurath instead starts a fresh task with a handoff brief, moves its ticket and closes the old one (rolledOver). A message pausing it until the Mac is back gets a "resume" from Neurath on wake; don’t resume it yourself.', inputSchema: { type: 'object', properties: { task: { type: 'string', description: 'The task id or its first 8 characters' }, message: { type: 'string' }, same_chat: { type: 'boolean', description: 'Wake the old chat despite its merged PR (costly). Only when the follow-up needs its context, such as fixing that PR' }, images: IMAGES, resume_on_wake: { type: 'boolean', description: 'Whether this pause resumes when the Mac wakes; read from the message when left out' }, model: { type: 'string', description: 'Switch its model from now on (or "default"); leave out to keep it' }, effort: { type: 'string', enum: ['low', 'medium'], description: 'Switch its effort from now on; leave out to keep it' }, done: { ...DONE, description: `A new done condition replacing the task’s; leave out to keep it. ${DONE.description}` } }, required: ['task', 'message'] } },
    { name: 'close_task', description: 'Close a finished task. Its card leaves the Harness grid and its chat is archived, once the user leaves it if they have it open or a draft in it.', inputSchema: { type: 'object', properties: { task: { type: 'string' }, why: { type: 'string', description: 'Why it is done, one line' } }, required: ['task', 'why'] } },
    { name: 'list_tasks', description: 'List this coordinator’s tasks with their state and last update.', inputSchema: { type: 'object', properties: { include_closed: { type: 'boolean' } } } },
    ...TICKET_TOOLS,
    ...CARD_TOOLS,
    ...APP_TOOLS
  ]
const JARVIS_TOOL_DEFS = [
    { name: 'send_to_orchestrator', description: 'Pass a request of the user’s to an orchestrator’s chat: it arrives signed as from you, Jarvis, and how the work ends comes back to you as a <chat-update>.', inputSchema: { type: 'object', properties: { orchestrator: { type: 'string', description: 'Its name (“Harness”, or a project’s name) or id' }, message: { type: 'string', description: 'The request as the user put it (quote him where his words matter), with only the context that orchestrator can’t know. Never claim his approval he didn’t give in his own words.' }, images: IMAGES }, required: ['orchestrator', 'message'] } },
    { name: 'list_orchestrators', description: 'Every orchestrator with what it is for, whether it is working now, its open tasks and the open tickets on its board.', inputSchema: { type: 'object', properties: {} } },
    { name: 'remember', description: 'Keep a note about the user across chats: a preference, a decision, something they approved or rejected, or how they phrase a recurring request. One short line, in their words where possible.', inputSchema: { type: 'object', properties: { kind: { type: 'string', enum: NOTE_KINDS }, text: { type: 'string' } }, required: ['kind', 'text'] } },
    { name: 'forget', description: 'Drop a note from memory, by its id or a few words of it, when the user reverses it or it is wrong.', inputSchema: { type: 'object', properties: { note: { type: 'string' } }, required: ['note'] } }
  ]
const MEMBER_TOOL_DEFS = [
    { name: 'send_to_chat', description: 'Send a message to one of the workspace’s standing chats, by its name (“venture-data”, or just “data”) or id. Its reply comes back to you as a <chat-update> when its turn ends.', inputSchema: { type: 'object', properties: { chat: { type: 'string', description: 'The chat’s name, the last word of it, or its id' }, message: { type: 'string', description: 'The user’s words, with only the context the chat can’t know' }, images: IMAGES }, required: ['chat', 'message'] } },
    { name: 'list_chats', description: 'List the standing chats, whether each is working now, and their open tasks.', inputSchema: { type: 'object', properties: {} } }
  ]

export const TOOL_CHAT_KINDS: ToolChatKind[] = ['task', 'coordinator', 'orchestrator', 'jarvis', 'judge', 'peer', 'partner']

const PARTNER_MESSAGING = new Set(['list_agents', 'message_jarvis'])
const PARTNER_KB = new Set(['kb_list', 'kb_read', 'kb_search', 'kb_history', 'kb_comments'])
const PARTNER_BUILTIN = 'Read,Grep,Glob,WebSearch,WebFetch,ToolSearch'

export function partnerPrompt(name: string | null): string {
  return `You are ${name ? `${name}, ` : ''}an idea partner for Owner in Neurath, the app that runs his agents. You think with him: sharpen his ideas, push back where you disagree, bring in what you know of his work, and say plainly what you would do. You may be in a group chat with other agents; then talk to the group, build on what they said and disagree where you do.

You see the big picture, read-only, the way Jarvis (his chief of staff) and the Harness do:
- The Vision tab is the knowledge-base post "vision": kb_read it when a conversation starts, and kb_list, kb_search and kb_read for the projects and research directions under it.
- The company: his orchestrators (the Harness for Neurath and the rest), their open tasks and boards, and Jarvis's memory of him come as "Neurath state" on your messages. list_agents, search_messages and read_history say what is happening now; app_call runs read methods only (tickets.list, coordinator.tasks, jarvis.view and the like; app_methods lists them).

You start no work: no tasks, tickets, agents, file edits, commands or messages to other agents on his behalf. When something should be done and he agrees, pass it to Jarvis with message_jarvis, in his words, and say that you did. Write math as LaTeX in $…$ / $$…$$.`
}

export function toolsFor(kind: ToolChatKind): { name: string; description: string; inputSchema: unknown }[] {
  if (kind === 'judge') return JUDGE_TOOLS
  if (kind === 'partner') return [...ownTools(kind), SEARCH_MESSAGES_TOOL, HISTORY_TOOL, WEB_SEARCH_TOOL, ...KB_TOOLS.filter((t) => PARTNER_KB.has(t.name)), ...LIFE_TOOLS, PROFILE_READ_TOOL]
  const own = [...SPAWN_TOOLS, ...ownTools(kind)]
  return [...own, BOARD_TOOL, ...TERMINAL_TOOLS, SEARCH_MESSAGES_TOOL, HISTORY_TOOL, WEB_SEARCH_TOOL, ...KB_TOOLS, ...LIFE_TOOLS, ...PROFILE_TOOLS]
}

function ownTools(kind: ToolChatKind): { name: string; description: string; inputSchema: unknown }[] {
  return kind === 'task' ? [...TICKET_TOOLS.filter((t) => !COORDINATOR_ONLY_TICKET_TOOLS.has(t.name)), ...MESSAGE_TOOLS, WORK_LOG_TOOL, ...APP_TOOLS]
    : kind === 'jarvis' ? [...JARVIS_TOOL_DEFS, ...JARVIS_INBOX_TOOLS, PUSH_TOOL, ...NOTE_TOOLS, ...TASK_TOOL_DEFS]
    : kind === 'orchestrator' ? [...TASK_TOOL_DEFS, ...MESSAGE_TOOLS, ...NOTE_TOOLS, ...MEMBER_TOOL_DEFS]
    : kind === 'peer' ? [...APP_TOOLS, ...MESSAGE_TOOLS, ...NOTE_TOOLS]
    : kind === 'partner' ? [...APP_TOOLS, ...MESSAGE_TOOLS.filter((t) => PARTNER_MESSAGING.has(t.name)), ...NOTE_TOOLS]
    : [...TASK_TOOL_DEFS, ...MESSAGE_TOOLS, ...NOTE_TOOLS]
}

function keepStdoutForJsonRpc(): (line: string) => boolean {
  const send = process.stdout.write.bind(process.stdout)
  process.stdout.write = process.stderr.write.bind(process.stderr)
  return send
}

export async function serveTasksMcp(chat: string, config: AgentConfig): Promise<void> {
  const handle = tasksMcpHandler(chat, config)
  const send = keepStdoutForJsonRpc()
  for await (const line of createInterface({ input: process.stdin })) {
    let req: any
    try {
      req = JSON.parse(line)
    } catch {
      continue
    }
    const res = await handle(req)
    if (res) send(`${JSON.stringify(res)}\n`)
  }
}

export function tasksMcpHandler(chat: string, config: AgentConfig): (req: any) => Promise<unknown | null> {
  const record = new ChatRegistry(config.dir).get(chat)
  const self = record?.role === 'coordinator' ? null : (readTasks(config.dir).find((t) => t.id === chat) ?? null)
  const coordinator = self ? boardOf(readTasks(config.dir), self) : chat
  const me = self ? undefined : record
  const scope = me?.scope
  const orchestrator = scope === 'venture' || (scope !== 'jarvis' && (!!me?.made || !!me?.members?.length))
  const judge = !self && !!me?.judge && me.role !== 'coordinator'
  const peer = !self && !judge && !orchestrator && !!record && record.role !== 'coordinator'
  const neon = process.env.HARNESS_NEON_MCP === '1' && !judge
  const partner = peer && !!record?.bigPicture
  const tools = [...toolsFor(judge ? 'judge' : self ? 'task' : scope === 'jarvis' ? 'jarvis' : orchestrator ? 'orchestrator' : partner ? 'partner' : peer ? 'peer' : 'coordinator'), ...(neon && !partner ? NEON_TOOLS : [])]
  const nameOf = (id: string) => agentNames(config.dir, config.cwd)[id]?.name ?? null
  const myName = () => nameOf(chat) ?? chat.slice(0, 8)
  const by = () => nameOf(chat) ?? self?.title ?? chat.slice(0, 8)
  const str = (v: unknown) => (typeof v === 'string' ? v : undefined)
  const brief = (t: Task) => ({ id: t.id.slice(0, 8), title: t.title, state: t.state, updatedAt: t.updatedAt, last: t.last })
  const control = new AppControl(chat, config.dir, [resolve(__dirname, '../..'), config.cwd], scope === 'jarvis')
  const call = async (name: string, a: Record<string, any>): Promise<unknown> => {
    if ((judge || peer) && !tools.some((t) => t.name === name)) throw new Error(`Unknown tool ${name}`)
    if (partner && name === 'app_call' && tierOf(String(a.method ?? ''), Array.isArray(a.args) ? a.args : []) !== 'read') throw new Error('You are an idea partner with read-only access: app_call runs read methods only. Pass anything to be done to Jarvis with message_jarvis.')
    if (name === SEARCH_MESSAGES_TOOL.name && a.scope === 'transcripts') return backendCall('transcripts.search', [{ query: a.query, chat: a.chat, machine: a.machine, since: a.since, until: a.until, limit: a.limit }])
    if (name === SEARCH_MESSAGES_TOOL.name) return searchMessages(config.dir, config.cwd, a as MessageQuery)
    if (name === HISTORY_TOOL.name) return backendCall('history.read', [{ who: a.who, kind: a.kind, q: a.query, before: a.before, limit: a.limit }])
    if (name === PROFILE_READ_TOOL.name || name === PROFILE_WRITE_TOOL.name) {
      const target = a.agent ? findAgent(config.dir, config.cwd, String(a.agent)).id : chat
      if (name === PROFILE_READ_TOOL.name) return toolRead(readNotes(config.dir, target), !!a.history)
      const author = by()
      const n = writeNotes(config.dir, target, a.section, a.text, author)
      return { saved: a.section, chars: String(a.text ?? '').length, by: author, ...(target !== chat ? { agent: nameOf(target) ?? target.slice(0, 8) } : {}), sections: Object.keys(n.sections) }
    }
    if (name === WEB_SEARCH_TOOL.name) return webSearch(config.dir, a.query, by())
    if (name.startsWith('kb_')) return callKbTool(name, a, by(), chat)
    if (name.startsWith('life_')) return callLifeTool(name, a)
    const neonDone = neon ? callNeonTool(name, a) : undefined
    if (neonDone) return neonDone
    const terminal = callTerminalTool(name, a)
    if (terminal) return terminal
    if (name === 'app_methods' || name === 'app_call') return control.tool(name, a)
    if (!self) {
      const done = await control.tool(name, a)
      if (done !== undefined) return done
      const noted = callNoteTool(config.dir, chat, name, a)
      if (noted !== undefined) return noted
    } else if (name === WORK_LOG_TOOL.name) return logWork(config.dir, chat, String(a.text ?? ''))
    if (scope === 'jarvis') {
      if (name === 'send_to_orchestrator') {
        const images = storeImages(config, a.images)
        return { ...sendViaJarvis(config, chat, String(a.orchestrator ?? ''), String(a.message ?? ''), images), ...sentImages(images) }
      }
      if (name === 'list_orchestrators') return describeTargets(config.dir, config.cwd, (id) => chatWorking(config.dir, id))
      if (name === 'remember') return remember(config.dir, String(a.kind ?? ''), String(a.text ?? ''))
      if (name === 'forget') return forget(config.dir, String(a.note ?? ''))
      if (name === 'forward_to_user') {
        const items: { agent?: unknown; summary?: unknown; reserved?: unknown }[] = Array.isArray(a.items) ? a.items : []
        if (!items.length) throw new Error('Nothing to forward')
        return Promise.all(items.map(async (it) => {
          const about = findAgent(config.dir, config.cwd, String(it.agent ?? ''))
          const reserved = isReservedKind(it.reserved) ? it.reserved : undefined
          const text = String(it.summary ?? '')
          postMessage(config.dir, { from: chat, to: 'you', kind: 'forward', about: about.id, text, ...(reserved ? { reserved } : {}) })
          return { forwarded: about.name, id: about.id.slice(0, 8), ...(reserved ? { phone: await pushReserved(config.dir, reserved, about.name, text, about.id) } : {}) }
        }))
      }
      if (name === 'push_to_phone') return jarvisPush(config.dir, a, chat, async (q) => (await userSaid(chat, q, false, 30)) === 'user')
    }
    if (name === 'forward_message') return forwardById(config, chat, a)
    if (name === 'list_agents') return listAgents(config.dir, config.cwd, chat, ensureJarvis(config.dir), (id) => chatWorking(config.dir, id), a)
    if (name === 'message_agent') {
      const text = String(a.message ?? '')
      const group = groupByRef(new ChatRegistry(config.dir).read(), String(a.agent ?? ''))
      if (group) {
        if (!text.trim()) throw new Error('The message is empty')
        groupPostFrom(config, group.id, chat, scope === 'jarvis' ? 'Jarvis' : myName(), text)
        return { sent: group.title ?? 'Group chat', id: group.id.slice(0, 8), note: 'Posted to the group under your name. Its members answer there in turn, not in this chat; groups.view shows who is answering.' }
      }
      const to = findAgent(config.dir, config.cwd, String(a.agent ?? ''))
      if (to.id === chat) throw new Error('That is you')
      const wake = wakeArg(a.wake, scope === 'jarvis' ? 'now' : 'soon')
      const hold: HoldKind | undefined = wake === 'fyi' ? 'digest' : wake === 'soon' ? 'debounce' : undefined
      if (scope === 'jarvis') {
        postMessage(config.dir, { from: chat, to: to.id, kind: 'message', text })
        enqueue(config, to.id, fromJarvisText(text, chat), [], undefined, chat, hold ? { hold } : {})
        const handled = Array.isArray(a.handles) ? markHandled(config.dir, a.handles.map(String)) : []
        return { sent: to.name, id: to.id.slice(0, 8), working: chatWorking(config.dir, to.id), ...(handled.length ? { handled } : {}) }
      }
      if (to.id === ensureJarvis(config.dir)) return call('message_jarvis', { message: a.message })
      if (!text.trim()) throw new Error('The message is empty')
      const me = myName()
      postMessage(config.dir, { from: chat, to: to.id, kind: 'message', text })
      const working = chatWorking(config.dir, to.id)
      enqueue(config, to.id, agentMessageText(me, signedAs(config, chat, me), chat, self?.title ?? null, text, true), [], undefined, chat, hold ? { hold } : {})
      const when = working || !hold ? 'It reaches it now.' : hold === 'digest' ? 'Queued without waking it: it arrives with its next turn, within 30 minutes.' : 'It is idle: your message reaches it within about 10 minutes, with whatever else came in (wake "now" only if you are blocked on it).'
      return { sent: to.name, id: to.id.slice(0, 8), working, note: `${when} Its answer, if it sends one, arrives in this chat as an <agent-message>.` }
    }
    if (scope !== 'jarvis' && (name === 'message_user' || name === 'message_jarvis')) {
      const text = String(a.message ?? '')
      if (name === 'message_user') {
        if (!isReservedKind(a.reserved))
          throw new Error(`message_user is only for an item reserved for Owner (reserved: ${Object.keys(RESERVED_KINDS).join(', ')}). Nothing was sent. For anything else, a go-ahead or a question, use message_jarvis.`)
        shareWithJarvis(config, postMessage(config.dir, { from: chat, to: 'you', kind: 'message', text, reserved: a.reserved }))
        const phone = await pushReserved(config.dir, a.reserved, myName(), text, chat)
        return { sent: 'Owner', phone, note: 'It shows in his inbox, unread, and Jarvis, who shares it, sees it too. Carry on unless you can’t without his answer.' }
      }
      const jarvis = ensureJarvis(config.dir)
      const me = myName()
      postMessage(config.dir, { from: chat, to: jarvis, kind: 'message', text })
      enqueue(config, jarvis, agentMessageText(me, signedAs(config, chat, me), chat, self?.title ?? null, text), [], undefined, chat)
      return { sent: 'Jarvis', note: 'Its answer, if it has one, arrives in this chat as a <from-jarvis> message.' }
    }
    if (name === BOARD_TOOL.name) {
      const { action, board: other, ...rest } = a
      const board = typeof other === 'string' && other.trim() ? findAgent(config.dir, config.cwd, other).id : coordinator
      if (process.env.HARNESS_AWAY !== '1' && new ChatRegistry(config.dir).get(board)?.home) return awayCall('board.act', [board, String(action ?? ''), rest, chat], 60_000)
      return boardAct({ dir: config.dir, repo: config.cwd }, board, String(action ?? ''), rest, chat)
    }
    if (TICKET_TOOLS.some((t) => t.name === name) && process.env.HARNESS_AWAY !== '1' && new ChatRegistry(config.dir).get(coordinator)?.home)
      return awayCall('away.ticketTool', [coordinator, self ? 'agent' : 'coordinator', self?.id ?? null, name, a], 60_000)
    const ticket = callTicketTool(config.dir, coordinator, self ? 'agent' : 'coordinator', self?.id ?? null, name, a)
    if (ticket !== undefined) return ticket
    if (name === 'spawn_agent') {
      const { task, retry, warnings } = spawnAgent(config, chat, a)
      if (!retry) announceToMac(config, task)
      return { ...brief(task), agent: nameOf(task.id), parent: myName(), ...(retry ? { note: 'You spawned this agent moments ago with the same brief; this is that agent, not a new one.' } : {}), ...(warnings.length ? { started: true, warnings } : {}) }
    }
    if (name === 'close_agent') {
      const who = String(a.agent ?? '')
      let id = who
      try {
        id = findAgent(config.dir, config.cwd, who).id
      } catch {
      }
      return brief(await closeTaskLive(config, chat, id, String(a.why ?? '')))
    }
    if (self) throw new Error(`Unknown tool ${name}`)
    if (name === 'start_task') {
      const images = storeImages(config, a.images)
      if (a.ticket) checkTicket(config.dir, coordinator, String(a.ticket))
      const { task, retry, warnings } = process.env.HARNESS_AWAY === '1' && str(a.host)?.trim().toLowerCase() === 'mac'
        ? await startOnMac(coordinator, a, images.length)
        : startTask(config, coordinator, String(a.title ?? ''), String(a.brief ?? ''), a.folder, images, str(a.host), str(a.model), a.done, str(a.effort))
      if (!retry) announceToMac(config, task)
      let ticket: string | undefined
      if (a.ticket)
        try {
          ticket = updateTicket(config.dir, coordinator, String(a.ticket), { chat: task.id, column: 'doing' }).id
        } catch (e) {
          warnings.push(`Not linked to ticket ${a.ticket}: ${(e as Error).message}; it has a ticket of its own`)
        }
      return {
        ...brief(task),
        ...(ticket ? { ticket } : {}),
        ...sentImages(images),
        ...(retry ? { note: 'You started this task moments ago with the same title and brief; this is that task, not a new one.' } : {}),
        ...(warnings.length ? { started: true, warnings } : {}),
        ...(scope === 'speed' || scope === 'lean' ? { harnessRunning: harnessRunning(config) } : {})
      }
    }
    if (name === 'close_task') {
      const task = await closeTaskLive(config, coordinator, String(a.task ?? ''), String(a.why ?? ''))
      return taskBrief(task)
    }
    if (name === 'send_to_task') {
      const homed = process.env.HARNESS_AWAY !== '1' && !(Array.isArray(a.images) && a.images.length) ? homeOfTask(config.dir, coordinator, String(a.task ?? '')) : null
      if (!homed) return taskTool(config, coordinator, name, a).result
      const r = (await awayCall('away.taskTool', [coordinator, name, a], 60_000)) as { result?: unknown; task?: Task } | null
      if (r?.task?.id) upsertTasks(config.dir, [r.task], `relay:${homed}`)
      return r?.result
    }
    if (orchestrator && name === 'send_to_chat') {
      const images = storeImages(config, a.images)
      return { ...sendToChat(config, coordinator, String(a.chat ?? ''), String(a.message ?? ''), images), ...sentImages(images) }
    }
    if (orchestrator && name === 'list_chats') return listMembers(config.dir, coordinator)
    if (name === 'list_tasks') return readTasks(config.dir).filter((t) => t.coordinator === coordinator && (a.include_closed || t.state !== 'closed')).map(brief)
    throw new Error(`Unknown tool ${name}`)
  }
  return async (req: any): Promise<unknown | null> => {
    if (!req || typeof req !== 'object' || req.id === undefined) return null
    if (req.method === 'initialize') return { jsonrpc: '2.0', id: req.id, result: { protocolVersion: req.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'neurath', version: '1' } } }
    if (req.method === 'tools/list') return { jsonrpc: '2.0', id: req.id, result: { tools: tools.map((t) => (ALWAYS_LOADED.has(t.name) ? { ...t, _meta: { 'anthropic/alwaysLoad': true } } : t)) } }
    if (req.method === 'ping') return { jsonrpc: '2.0', id: req.id, result: {} }
    if (req.method === 'tools/call') {
      const tool = String(req.params?.name ?? '')
      const toolArgs = (req.params?.arguments ?? {}) as Record<string, unknown>
      const t0 = performance.now()
      const logTool = (ok: boolean, error?: string, out?: unknown) => {
        if (!historyTool(tool)) return
        try {
          recordTool({ chat, agent: by(), tool, args: toolArgs, ok, error, ms: performance.now() - t0, board: coordinator, out })
        } catch (err) {
          console.error('history:', err)
        }
      }
      try {
        const out = await call(tool, toolArgs)
        logTool(true, undefined, out)
        const shot = out && typeof out === 'object' && typeof (out as { png?: unknown }).png === 'string' ? (out as { png: string }) : null
        if (shot) {
          const { png, ...rest } = shot
          return { jsonrpc: '2.0', id: req.id, result: { content: [{ type: 'image', data: png, mimeType: 'image/png' }, { type: 'text', text: JSON.stringify(rest, null, 2) }] } }
        }
        return { jsonrpc: '2.0', id: req.id, result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] } }
      } catch (e) {
        logTool(false, (e as Error).message)
        return { jsonrpc: '2.0', id: req.id, result: { isError: true, content: [{ type: 'text', text: (e as Error).message }] } }
      }
    }
    return { jsonrpc: '2.0', id: req.id, error: { code: -32601, message: `No method ${req.method}` } }
  }
}

export function adoptAsTask(dir: string, id: string, owner: string, title: string, brief: string, cwd: string): void {
  const registry = new ChatRegistry(dir)
  const parent = registry.get(owner)
  const host = registry.get(id)?.host ?? (parent?.taskHost === undefined ? parent?.host : parent.taskHost)
  registry.update(id, { coordinator: owner, ...(host ? { host, ...(parent?.hostFallback ? { hostFallback: true } : {}) } : {}) })
  const at = new Date().toISOString()
  changeTasks(dir, (tasks) => {
    if (!tasks.some((t) => t.id === id)) tasks.push({ id, coordinator: owner, title, brief, cwd, state: 'waiting', createdAt: at, updatedAt: at, last: null, log: [{ at, state: 'waiting', why: 'Started as a standing session' }], version: 1 })
  })
}
