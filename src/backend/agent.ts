import { idleSleepMs, readAppSettings } from './app-settings'
import { noteTurnCost, apiMode, claudeBillingView, claudeFallbackKey, enterApiMode, fallbackEnvironment, firstNotice, limitReset, subscriptionExhausted } from './claude-billing'
import { execFile, execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, readSync, renameSync, rmdirSync, statSync, unlinkSync, utimesSync, writeFileSync, openSync, closeSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { modelLabel, resolveModel } from '../shared/inbox'
import type { ChatContext, ChatUsage, ChatProvider, AgentStatus, AgentView, ChatCommands, ChatMatch, ChatSummary, FailedMessage, LastRun, LiveReply, QueuedMessage } from '../shared/agent'
import type { Attachment, AttachmentRef } from '../shared/attachments'
import { AttachmentStore, checkTotal } from './attachments'
import { cloudTurn, cloudTurnFailed } from './cloud-tasks'
import type { Recalled, SessionItem, ToolItem } from '../shared/sessions'
import { claudeTool, settleClaudeTool } from './sessions/claude'
import type { SessionCatalog } from './sessions'
import { midTurn, ownerActivity, STALL_MS } from './take-over'
import { adoptMemory, jarvisSends, readMemory, type JarvisSend } from './jarvis'
import type { JarvisNote, JarvisView } from '../shared/jarvis'
import { sendHead, sendOf } from '../shared/sends'
import { forgetSentState, stateBlock } from './live-state'
import { COMPACT_AT, compactDue, withCompactNow } from './coordinator-compact'
import { forgetSentGoal, goalToSend, withGoalHook } from './agent-notes'
import { groupSend, groupTurnEnded } from './groups'
import { agentPrompt, codexArgs, coordinatorArgs, coordinatorState, createCoordinator, isDir, memberEnded, peerArgs, readSettings, readTasks, renameTask, rollOverAfterShip, shareWithJarvis, stdioMcpConfig, taskEnded, taskSeen, taskStarted, upsertTask, workerArgs } from './coordinator'
import { clampEffort, type Task } from '../shared/coordinator'
import { goalChangedSince, taskDone } from './task-goal'
import type { Ticket } from '../shared/tickets'
import { seedTickets } from './tickets'
import { ChatRegistry, type ManagedChat } from './chats'
import { forkPoint, lastPoint, pendingRewind, rewindPoint } from './rewind'
import { pastSessionsBlock, recallFor, recalledIds } from './recall'
import { withReactionNotes } from './reactions'
import { withIterationNote } from './iteration'
import { ClaudeAppMirror } from './claude-app'
import { codexBinary, codexInput, codexModels, codexTurnError, streamCodexReply } from './codex-runner'
import { addNeonTimer, dropNeonTimer, scheduledNote } from './neon-timers'
import { NEON_MODELS, acpAgentName, acpPrompt, appendAcpCompact, appendAcpTurn, autoCompactDue, isAgyCompact, appendModelSwitch, isNeonModel, transcriptSince } from './acp-transcript'
import { ACP_AGENT_NAME, ACP_SPARE_MAX_MS, acpAgentOf, acpMcpServer, acpReply, acpSpareKey, acpSpareUsable, acpTurnError, codexMenuModels, imageType, isAcpModel, promptBlocks, type AcpAgent, type AcpResult, type AcpStep } from './acp-core'
import { acpCommand, driveAcp, openAcp, type AcpOpened, type AcpTurn } from './acp-client'
import { claudeAcpBlocked, claudeAcpOptions } from './claude-acp'
import { askCommands, cachedAt, cachedCommands, chatUsageWithStats, codexUsage, recordUsage } from './usage'
import { measureContext, readMeasured, writeMeasured } from './context'
import { LiveWaits, type LiveAnswer } from './live-wait'
import { boxLog, boxTurn, ensureBox, pullLogs } from './boat'
import { RemoteTurn } from './host-turn'
import { awayCall, awayHost, taskHostFor } from './away'
import { appendedLines, type Appended } from './appended'
import { MAC_HOME, homeOf, relayOut, shareable } from './relay'
import { carryFiles, placeFiles, type CarriedFiles } from './carry-notes'
import { hostReady, killRemote, mcpBridge, projectDir, pullLog, pushLog, remotePath, remoteLogDir, remoteLogSize, remoteTurnRunning, validHost, type McpBridge } from './hosts'
import { keepChat } from './held-chats'
import { logEvent } from './events'
import { isRunnerBundle, ownRunnerEntry, runnerBundle } from './runner-entry'
import { HeldChild } from './held-child'
import { ensureSupervisor, isSupervisor, laneChats, onLeaving, sharedEligible, sharedRunnerOn, supervising, supervisorLeaving, supervisorPid } from './shared-runner'
import { ACTIVE_CAP, activeDir, admitted, busyTurns, claimWarm, nextWake, releaseWarm, turnBegan, turnEnded, wake, wakeGeneration, warmDir, warmEvicted, watchFolders } from './lane-pool'
import { heldDir } from './holder'
import { traceHop } from './send-trace'
import { clearAnswered, noteAsked } from './auto-waiting'
import { readyWhy } from '../shared/chat-ready'
import { typedText } from './default-fallback'
import { withMonitorBatch } from './monitor-batch'
import { geminiLimits, markGeminiTurn, neonContext, noteNeonContext } from './gemini-quota'
import { restartDigests } from './restart-digest'
import { digestEntry, dueAt, heldChatIds, holdingOn, holdItem, takeHeld, type HeldItem, type HoldKind } from './wake-batch'

interface State {
  sessionId: string | null
  started: boolean
  startedSessions?: string[]
  error: string | null
  errorSession?: string
  recentNonces?: string[]
  lastRun?: LastRun | null
}

export interface AgentConfig {
  dir: string
  cwd: string
  codexBin?: string
  claudeBin: string
  permissionMode: string
}

export function agentConfig(env: NodeJS.ProcessEnv = process.env, bundleDir = __dirname): AgentConfig {
  return {
    dir: env.HARNESS_AGENT_DIR || join(homedir(), '.neurath', 'agent'),
    cwd: env.HARNESS_AGENT_CWD || env.HARNESS_REPO_DIR || resolve(bundleDir, '../..'),
    codexBin: codexBinary(env),
    claudeBin: env.HARNESS_CLAUDE_BIN || 'claude',
    permissionMode: env.HARNESS_AGENT_PERMISSION_MODE || 'auto'
  }
}

export const paths = (dir: string) => ({
  state: join(dir, 'state.json'),
  queue: join(dir, 'queue'),
  held: join(dir, 'held'),
  working: join(dir, 'working'),
  editing: join(dir, 'editing'),
  pid: join(dir, 'runner.pid'),
  chatRunner: join(dir, 'runner.chats'),
  providerRunner: join(dir, 'runner.providers'),
  log: join(dir, 'runner.log'),
  attachments: join(dir, 'attachments'),
  failed: join(dir, 'failed'),
  sent: join(dir, 'sent.jsonl')
})

const say = (line: string) => console.log(`${new Date().toISOString()} ${line}`)

function readOr<T>(file: string, parse: (s: string) => T, fallback: T): T {
  try {
    return parse(readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function writeJson(file: string, value: unknown, space?: number): void {
  writeFileSync(`${file}.tmp`, JSON.stringify(value, null, space))
  renameSync(`${file}.tmp`, file)
}

const lane = (dir: string, chat: string | null) => {
  const root = chat ? join(dir, 'lanes', chat) : dir
  return {
    root,
    pid: join(root, 'runner.pid'),
    live: join(root, 'live.json'),
    child: join(root, 'claude.pid'),
    stop: join(root, 'stop'),
    idle: join(root, 'idle'),
    warm: join(root, 'warm'),
    lock: join(root, 'runner.lock'),
    turn: join(root, 'turn.json'),
    unstick: join(root, 'unstick'),
    cutResumed: join(root, 'cut-resumed')
  }
}
type Lane = ReturnType<typeof lane>

const LANE_LOCK_STALE_MS = 5000

function withLane<T>(l: Lane, fn: () => T): T {
  mkdirSync(l.root, { recursive: true })
  for (let i = 0; ; i++) {
    try {
      mkdirSync(l.lock)
      break
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      try {
        if (Date.now() - statSync(l.lock).mtimeMs > LANE_LOCK_STALE_MS) rmdirSync(l.lock)
      } catch {
      }
      if (i > 500) throw new Error('A chat’s runner lock is stuck; try again')
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10)
    }
  }
  try {
    return fn()
  } finally {
    try {
      rmdirSync(l.lock)
    } catch {
    }
  }
}

function laneLocked(l: Lane): boolean {
  try {
    return Date.now() - statSync(l.lock).mtimeMs <= LANE_LOCK_STALE_MS
  } catch {
    return false
  }
}

const startingRunners = new Set<string>()

function ensureRunnerLater(config: AgentConfig, chat: string, runnerEntry: string, tries = 0): void {
  const key = `${config.dir}\u0000${chat}`
  if (!tries && startingRunners.has(key)) return
  startingRunners.add(key)
  setTimeout(
    () => {
      try {
        if (laneLocked(lane(config.dir, chat)) && tries < 500) return ensureRunnerLater(config, chat, runnerEntry, tries + 1)
        startingRunners.delete(key)
        ensureRunnerFor(config, chat, runnerEntry)
      } catch (e) {
        startingRunners.delete(key)
        console.error(`starting ${chat}'s runner:`, e)
      }
    },
    tries ? 10 : 0
  )
}

interface SentRecord {
  sessionId: string
  at: string
  uuid?: string
  attachments: AttachmentRef[]
  recalled?: Recalled[]
  via?: string
  ref?: string
}

function recordSent(dir: string, sessionId: string, uuid: string, attachments: Attachment[], recalled: Recalled[], via?: string, ref?: string): void {
  if (!attachments.length && !recalled.length && !via) return
  const record: SentRecord = { sessionId, at: new Date().toISOString(), uuid, attachments: attachments.map(({ id, name }) => ({ id, name })), ...(recalled.length ? { recalled } : {}), ...(via ? { via } : {}), ...(ref ? { ref } : {}) }
  appendFileSync(paths(dir).sent, `${JSON.stringify(record)}\n`)
  sentByUuid.set(uuid, record)
  if (sentByUuid.size > 200) sentByUuid.delete(sentByUuid.keys().next().value!)
}

const sentRead = new Map<string, { at: Appended; records: SentRecord[] }>()

function readSent(dir: string): SentRecord[] {
  const file = paths(dir).sent
  const kept = sentRead.get(file) ?? null
  const read = appendedLines(file, kept?.at ?? null)
  if (!read) return []
  const records = kept && !read.fresh ? kept.records : []
  for (const l of read.lines) {
    if (!l) continue
    try {
      records.push(JSON.parse(l) as SentRecord)
    } catch {
    }
  }
  sentRead.set(file, { at: read.at, records })
  return records
}

interface Live extends LiveReply {
  message: string
  sessionId?: string
  startedAt?: string
  lastOutputAt?: string
  recordsOutput?: boolean
  background?: number
  inputClosed?: boolean
}

const readLive = (l: Lane) => readOr<Live | null>(l.live, JSON.parse, null)

const writeLive = (l: Lane, live: Live) => writeJson(l.live, live)

const readState = (dir: string) => readOr<State>(paths(dir).state, (s) => ({ sessionId: null, started: false, error: null, ...JSON.parse(s) }), { sessionId: null, started: false, error: null })

const writeState = (dir: string, s: State) => writeJson(paths(dir).state, s, 2)

function entries(folder: string): string[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder)
    .filter((f) => f.endsWith('.json') || f.endsWith('.txt'))
    .sort()
    .map((f) => join(folder, f))
}

interface Entry {
  apiFallback?: boolean
  apiContinue?: boolean
  sessionId?: string
  text?: string
  attachments?: Attachment[]
  nonce?: string
  fingerprint?: string
  error?: string
  at?: string
  ran?: boolean
  from?: string
  origin?: string
  via?: string
  ref?: string
  requeued?: number
  cfRetries?: number
  cfContinue?: boolean
  cutRetried?: boolean
  cutContinue?: boolean
  batch?: { text: string; from?: string; origin?: string }[]
}

function readRaw(file: string): Entry {
  const raw = readFileSync(file, 'utf8')
  return file.endsWith('.txt') ? { text: raw } : (JSON.parse(raw) as Entry)
}

function readEntry(file: string): QueuedMessage {
  const o = readRaw(file)
  return { id: basename(file), text: o.text ?? '', attachments: o.attachments ?? [] }
}

const FROM_AGENT = /^\s*<(task-update|chat-update|agent-message|orchestrator-update|from-[a-z-]+)\b/

export const typedByOwner = (o: { from?: string; via?: string; text?: string }): boolean => {
  const text = (o.text ?? '').trimStart()
  return !o.from && !o.via && !/^<[a-z][\w-]*[\s>]/.test(text) && !/^[^\n]*\bnot from Owner\b/.test(text)
}

function selfRetryAt(o: Entry): number | null {
  if (o.via || !o.text || !FROM_AGENT.test(o.text) || !o.error || !subscriptionExhausted(o.error)) return null
  const at = Date.parse(o.at ?? '')
  return limitReset(o.error, Number.isNaN(at) ? Date.now() : at)?.at ?? null
}

function readFailed(file: string): FailedMessage {
  const o = readRaw(file)
  const retryAt = selfRetryAt(o)
  return { ...readEntry(file), error: o.error ?? 'Not sent', at: o.at ?? '', ran: o.ran === true, ...(retryAt ? { retryAt: new Date(retryAt).toISOString() } : {}) }
}

function nextUnsent(p: ReturnType<typeof paths>, ours: (file: string) => boolean): string | undefined {
  return [...entries(p.queue), ...entries(p.editing).filter((f) => !f.endsWith('.removing'))].sort((x, y) => basename(x).localeCompare(basename(y))).find(ours)
}

function present<T>(file: string, read: (f: string) => T): T | null {
  try {
    return read(file)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

function fail(dir: string, file: string, error: string, ran: boolean): void {
  const p = paths(dir)
  mkdirSync(p.failed, { recursive: true })
  const name = basename(file).replace(/\.txt$/, '.json')
  writeJson(join(p.failed, name), { ...readRaw(file), error, at: new Date().toISOString(), ran })
  rm(file)
}

const PARTLY_RAN = 'Neurath’s runner stopped while this message was running; it may have partly run'

function requeueUnstarted(dir: string, file: string, l: Lane): boolean {
  if (readLive(l)?.message === basename(file)) return false
  const raw = present(file, readRaw)
  if (!raw) return false
  if ((raw.requeued ?? 0) >= 1) {
    fail(dir, file, 'Neurath’s runner stopped twice before this message’s turn began; it never ran. Retry it', false)
    note(dir, `${raw.sessionId ?? '?'}: its runner died twice before starting ${basename(file)}; failed it, unrun`)
    return true
  }
  try {
    writeJson(join(paths(dir).queue, basename(file).replace(/\.txt$/, '.json')), { ...raw, requeued: (raw.requeued ?? 0) + 1 })
    rm(file)
  } catch {
    return false
  }
  note(dir, `${raw.sessionId ?? '?'}: its runner stopped before ${basename(file)}'s turn began; it went back in line`)
  return true
}

let lastStamp = 0
function entryName(): string {
  lastStamp = Math.max(Date.now(), lastStamp + 1)
  return `${lastStamp.toString().padStart(15, '0')}-${randomUUID().slice(0, 8)}.json`
}

function isStarted(s: State, id: string): boolean {
  return s.startedSessions?.includes(id) === true || (s.started && s.sessionId === id)
}

function startedList(s: State, add?: string): string[] {
  const all = new Set(s.startedSessions ?? [])
  if (s.started && s.sessionId) all.add(s.sessionId)
  if (add) all.add(add)
  return [...all]
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function term(pid: number): void {
  try {
    process.kill(pid, 'SIGTERM')
  } catch {
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function lastOutput(l: Lane, live: Live | null): Pick<AgentStatus, 'lastOutputAt' | 'lastOutputSource'> {
  if (!live) return { lastOutputAt: null, lastOutputSource: null }
  if (live.lastOutputAt || live.recordsOutput) return { lastOutputAt: live.lastOutputAt ?? null, lastOutputSource: 'stream' }
  try {
    const written = statSync(l.live).mtime
    if (live.startedAt && written.getTime() - Date.parse(live.startedAt) < 500) return { lastOutputAt: null, lastOutputSource: 'live-file' }
    return { lastOutputAt: written.toISOString(), lastOutputSource: 'live-file' }
  } catch {
    return { lastOutputAt: null, lastOutputSource: null }
  }
}

const readNumber = (file: string) => readOr(file, (s) => Number(s) || 0, 0)

const childPid = (l: Lane) => readNumber(l.child)

const laneFileCache = new Map<string, { stamp: string; value: number }>()

function laneNumber(file: string): number {
  const st = statSync(file, { bigint: true, throwIfNoEntry: false })
  if (!st) {
    laneFileCache.delete(file)
    return 0
  }
  const stamp = `${st.ino}:${st.mtimeNs}:${st.ctimeNs}:${st.size}`
  const hit = laneFileCache.get(file)
  if (hit?.stamp === stamp) return hit.value
  const value = readNumber(file)
  laneFileCache.set(file, { stamp, value })
  return value
}

function runnerPid(l: Lane): number | null {
  const pid = laneNumber(l.pid)
  return pid && alive(pid) ? pid : null
}

const idleRunner = (l: Lane, pid: number) => laneNumber(l.idle) === pid

function busyRunner(l: Lane): number | null {
  const pid = runnerPid(l)
  return pid && !idleRunner(l, pid) ? pid : null
}

const warmUntil = (l: Lane) => readNumber(l.warm)

function folderOfProject(name: string, at = '/'): string | null {
  if (projectDir(at) === name) return at
  let entries: string[]
  try {
    entries = readdirSync(at)
  } catch {
    return null
  }
  for (const e of entries) {
    const path = join(at, e)
    if (!name.startsWith(projectDir(path)) || !statSync(path, { throwIfNoEntry: false })?.isDirectory()) continue
    const found = folderOfProject(name, path)
    if (found) return found
  }
  return null
}

export class AgentChat {
  readonly attachments: AttachmentStore
  readonly registry: ChatRegistry
  private mirror: ClaudeAppMirror
  private get dir() {
    return this.config.dir
  }

  constructor(
    readonly config: AgentConfig,
    private sessions: SessionCatalog,
    private runnerEntry: string = runnerBundle()
  ) {
    const p = paths(config.dir)
    for (const d of [p.queue, p.held, p.working, p.editing, p.failed]) mkdirSync(d, { recursive: true })
    this.attachments = new AttachmentStore(p.attachments)
    this.registry = new ChatRegistry(config.dir)
    sessions.rewinds = (id) => this.registry.get(id)?.rewinds ?? []
    this.mirror = new ClaudeAppMirror(sessions.stores.claudeAppDir ?? null, config.permissionMode)
    const s = readState(config.dir)
    if (!s.sessionId) writeState(config.dir, { ...s, sessionId: randomUUID(), started: false })
    this.registry.ensure(readState(config.dir).sessionId!)
    setInterval(() => this.retryAfterLimits(), 60_000).unref()
    setTimeout(() => this.retryAfterLimits(), 5_000).unref()
  }

  private retryAfterLimits(): void {
    const p = paths(this.dir)
    for (const file of entries(p.failed)) {
      try {
        const o = readRaw(file)
        const at = selfRetryAt(o)
        if (!at || at > Date.now()) continue
        const claim = `${file}.retrying`
        renameSync(file, claim)
        const chat = o.sessionId ?? readState(this.dir).sessionId ?? undefined
        const { error: _e, at: _a, ran: _r, ...rest } = o
        writeJson(join(p.queue, entryName()), { ...rest, sessionId: chat, apiFallback: undefined, apiContinue: undefined })
        rm(claim)
        say(`${chat}: usage limit reset; retrying ${basename(file)} from an agent`)
        if (chat) this.ensureRunner(chat)
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') say(`retry after limit failed for ${basename(file)}: ${(e as Error).message}`)
      }
    }
  }

  pending(): { file: string; folder: 'queue' | 'working' | 'failed'; sessionId: string | null; legacy: boolean }[] {
    const p = paths(this.dir)
    const active = readState(this.dir).sessionId
    const from = (folder: 'queue' | 'working' | 'failed', files: string[]) =>
      files.flatMap((file) => {
        const raw = present(file, readRaw)
        return raw ? [{ file, folder, sessionId: raw.sessionId ?? active, legacy: !raw.sessionId }] : []
      })
    return [...from('queue', [...entries(p.held), ...entries(p.queue), ...entries(p.editing)]), ...from('working', entries(p.working)), ...from('failed', entries(p.failed))]
  }

  private switchBlocked(): string | null {
    const pid = runnerPid(lane(this.dir, null))
    if (pid && pid !== readNumber(paths(this.dir).chatRunner)) return 'A turn started by an earlier version of Neurath is still running in this chat; switch chats once it finishes'
    if (this.pending().some((e) => e.legacy && e.folder !== 'failed')) return 'A message queued by an earlier version of Neurath is still waiting to run in this chat; switch chats once it has run'
    return null
  }

  private requireProviderRunner(provider: ChatProvider): void {
    if (provider !== 'claude-code' && provider !== 'codex') throw new Error('Unknown chat provider')
    if (provider !== 'codex') return
    const pid = runnerPid(lane(this.dir, null))
    if (pid && readNumber(paths(this.dir).providerRunner) !== pid) throw new Error('A Claude-only runner from an earlier version is still working; send to Codex once it finishes')
  }

  private chatOf(file: string): string | null {
    const raw = present(file, readRaw)
    return raw ? (raw.sessionId ?? readState(this.dir).sessionId) : null
  }

  private legacyTurn(): { chat: string | null; file: string | undefined; live: Live | null } | null {
    const old = lane(this.dir, null)
    if (!runnerPid(old)) return null
    const p = paths(this.dir)
    const live = readLive(old)
    const file = entries(p.working)[0] ?? entries(p.queue).find((f) => basename(f) === live?.message)
    return { chat: file ? (present(file, readRaw)?.sessionId ?? live?.sessionId ?? readState(this.dir).sessionId) : null, file, live }
  }

  private turn(chat: string | null): { lane: Lane; file: string | undefined } | null {
    if (!chat) return null
    const own = lane(this.dir, chat)
    if (busyRunner(own)) {
      const mine = entries(paths(this.dir).working).filter((f) => this.chatOf(f) === chat)
      const message = readLive(own)?.message
      return { lane: own, file: mine.find((f) => basename(f) === message) ?? mine[0] }
    }
    const old = this.legacyTurn()
    return old && old.chat === chat ? { lane: lane(this.dir, null), file: old.file } : null
  }

  status(chat?: string): AgentStatus {
    const p = paths(this.dir)
    recoverEditing(this.dir)
    const released = new Set<string>()
    for (const f of entries(p.held)) {
      const raw = present(f, readRaw)
      if (!raw) continue
      try {
        renameSync(f, join(p.queue, basename(f)))
      } catch {
        continue
      }
      if (raw.sessionId) released.add(raw.sessionId)
    }
    for (const chat of released) this.ensureRunner(chat)
    const legacy = this.legacyTurn()
    if (!legacy) {
      for (const f of entries(p.working)) {
        const chat = this.chatOf(f)
        if (!chat) continue
        const l = lane(this.dir, chat)
        if (runnerPid(l)) continue
        if (heldTurnRunning(this.dir, l) || requeueUnstarted(this.dir, f, l)) this.ensureRunner(chat)
        else fail(this.dir, f, PARTLY_RAN, true)
      }
      for (const chat of new Set(entries(p.queue).map((f) => this.chatOf(f)))) if (chat) this.ensureRunner(chat)
    }
    const state = readState(this.dir)
    const s = chat ? { ...state, sessionId: chat } : state
    const turn = this.turn(s.sessionId)
    const live = turn ? readLive(turn.lane) : null
    const mine = (f: string) => this.chatOf(f) === s.sessionId
    const files = [...entries(p.queue), ...entries(p.editing)].sort((a, b) => basename(a).localeCompare(basename(b)))
    const current = turn?.file
    const busyIn = !turn && legacy?.chat && legacy.chat !== s.sessionId ? legacy.chat : null
    const running = turn !== null
    const managed = this.registry.get(s.sessionId ?? '')
    const child = turn ? childPid(turn.lane) : 0
    return {
      sessionId: s.sessionId,
      provider: managed?.provider ?? 'claude-code',
      ...(managed?.role ? { role: managed.role } : {}),
      transcriptId: managed?.provider === 'codex' ? managed.codexSessionId ?? null : s.sessionId,
      cwd: managed?.cwd || this.config.cwd,
      running,
      busyIn,
      switchBlocked: this.switchBlocked(),
      runningSince: running ? (live?.startedAt ?? null) : null,
      ...lastOutput(turn?.lane ?? lane(this.dir, s.sessionId), live),
      processAlive: child ? alive(child) : null,
      working: current ? present(current, readEntry) : null,
      queued: [
        ...entries(p.working).filter((f) => f !== current && mine(f)).flatMap((f) => { const e = present(f, readEntry); return e ? [{ ...e, handed: true }] : [] }),
        ...files.filter((f) => f !== current && mine(f)).flatMap((f) => present(f, readEntry) ?? []),
        ...entries(p.held).filter(mine).flatMap((f) => present(f, readEntry) ?? [])
      ],
      failed: entries(p.failed).filter(mine).flatMap((f) => present(f, readFailed) ?? []),
      lastRun: s.lastRun && (s.lastRun.sessionId ?? state.sessionId) === s.sessionId ? s.lastRun : null,
      permissionMode: managed?.provider === 'codex' ? 'workspace-write' : this.config.permissionMode,
      error: s.error && (s.errorSession ?? state.sessionId) === s.sessionId ? s.error : null
    }
  }

  live(chat?: string): LiveReply | null {
    const turn = this.turn(chat ?? readState(this.dir).sessionId)
    const live = turn ? readLive(turn.lane) : null
    return live ? { text: live.text, tools: live.tools ?? [], textAfter: live.textAfter ?? 0 } : null
  }

  private liveWaits = new LiveWaits(
    (chat) => this.live(chat),
    (chat) =>
      [lane(this.dir, chat).live, lane(this.dir, null).live]
        .map((f) => {
          try {
            const s = statSync(f)
            return `${s.mtimeMs}:${s.size}`
          } catch {
            return '-'
          }
        })
        .join('|')
  )

  liveWait(chat: string | undefined, since: string | null, waitMs: number): Promise<LiveAnswer> {
    const c = chat ?? readState(this.dir).sessionId
    if (!c) return Promise.resolve({ hash: 'none', value: null })
    return this.liveWaits.wait(c, since, waitMs)
  }

  liveWaitWork(): number {
    const ms = this.liveWaits.workMs
    this.liveWaits.workMs = 0
    return ms
  }

  async view(limit?: number, chat?: string, quick = false, span?: number): Promise<AgentView> {
    const status = this.status(chat)
    const sent = readSent(this.dir).filter((r) => r.sessionId === status.sessionId)
    const managed = this.registry.get(status.sessionId ?? '')
    const preview = !!managed?.forkOf && !!managed.forkAt && !isStarted(readState(this.dir), managed.id)
    const t = preview
      ? await this.sessions.read('claude-code', managed!.forkOf!, limit, managed!.forkAt)
      : status.transcriptId ? await this.sessions.read(status.provider ?? 'claude-code', status.transcriptId, limit, undefined, quick, span) : null
    return {
      status,
      ...(preview ? { forkPreview: true } : {}),
      ...(t?.snapshot ? { snapshot: true } : {}),
      usage:
        status.provider === 'codex'
          ? codexUsage(status.transcriptId ? ((await this.sessions.find('codex', status.transcriptId))?.path ?? null) : null)
          : isNeonModel(managed?.claudeModel)
            ? { ...(await chatUsageWithStats(this.dir, status.sessionId)), provider: 'neon', model: managed!.claudeModel ?? null, context: neonContext(this.dir, status.sessionId), limits: await geminiLimits(this.dir, managed!.claudeModel!) }
            : acpAgentOf(managed?.claudeModel) === 'codex'
              ? { ...(await chatUsageWithStats(this.dir, status.sessionId)), provider: 'codex', model: managed!.claudeModel ?? null, context: null, limits: null }
              : await chatUsageWithStats(this.dir, status.sessionId),
      items: this.withJarvis(status.sessionId, withSent(t?.items ?? [], sent, new AttachmentStore(paths(this.dir).attachments)), sent),
      omitted: t?.omitted ?? 0
    }
  }

  recalled(chat: string, message: string): Recalled[] {
    return readSent(this.dir).find((r) => r.sessionId === chat && r.uuid === message)?.recalled ?? []
  }

  private jarvis() {
    return this.registry.read().find((c) => c.scope === 'jarvis' && !c.archived)
  }

  private withJarvis<T extends SessionItem>(chat: string | null, items: T[], sent: SentRecord[]): T[] {
    const jarvis = this.jarvis()
    if (!chat || !jarvis || jarvis.id === chat) return items
    const sends = jarvisSends(sessionLog(jarvis.id)).filter((s) => chat.startsWith(s.to))
    if (!sends.length) return items
    const refOf = new Map(sent.filter((r) => r.uuid && r.ref).map((r) => [r.uuid!, r.ref!]))
    const used = new Set<string>()
    const headOf = (x: JarvisSend) => {
      let h = sendHeads.get(x)
      if (h === undefined) sendHeads.set(x, (h = messageHead(x.text)))
      return h
    }
    return items.map((i) => {
      if (i.kind !== 'message' || i.role !== 'user') return i
      const ref = i.id ? refOf.get(i.id) : undefined
      const text = messageHead(i.text)
      const s = (ref && sends.find((x) => x.ref === ref)) || sends.find((x) => !used.has(x.call) && !x.ref && headOf(x) === text) || sends.find((x) => !used.has(x.call) && headOf(x) === text && !i.via)
      if (!s) return i
      used.add(s.call)
      return { ...i, via: 'Jarvis', viaFrom: { chat: jarvis.id, call: s.call } }
    })
  }

  async locateSend(call: string): Promise<{ chat: string; scope: string | null; index: number | null; total: number } | null> {
    const jarvis = this.jarvis()
    const s = jarvis && jarvisSends(sessionLog(jarvis.id)).find((x) => x.call === call)
    const target = s && this.registry.read().find((c) => c.id.startsWith(s.to))
    if (!target) return null
    const v = await this.view(undefined, target.id)
    const item = v.items.find((i) => i.kind === 'message' && i.viaFrom?.call === call)
    return { chat: target.id, scope: target.scope ?? null, index: item?.index ?? null, total: v.omitted + v.items.length }
  }

  async locateMessage(to: string, text: string, after: string | null): Promise<Located> {
    const target = to === 'jarvis' ? this.jarvis() : to.length >= 8 ? this.registry.read().find((c) => c.id.startsWith(to)) : undefined
    if (!target) throw new Error('Can’t find the chat it went to')
    const v = await this.view(Number.MAX_SAFE_INTEGER, target.id)
    const head = sendHead(text)
    const since = after ? Date.parse(after) - 60_000 : 0
    const hits = head ? v.items.filter((i) => i.kind === 'message' && i.role === 'user' && sendHead(i.text, 100_000).includes(head)) : []
    const item = hits.find((i) => !i.time || Date.parse(i.time) >= since) ?? hits[hits.length - 1]
    return { ...placeOf(target, this.config.cwd), index: item?.index ?? null, total: v.omitted + v.items.length }
  }

  async locateSender(from: string, text: string): Promise<Located> {
    const sender = from.length >= 8 ? this.registry.read().find((c) => c.id.startsWith(from)) : undefined
    if (!sender) throw new Error('Can’t find the chat it came from')
    const v = await this.view(Number.MAX_SAFE_INTEGER, sender.id)
    const head = sendHead(text, 120)
    const said = (i: SessionItem) => {
      if (i.kind !== 'tool') return i.kind === 'message' && i.role === 'assistant' && sendHead(i.text, 120) === head
      const s = sendOf(i.name, i.args, i.status === 'ok' ? i.output : '')
      return !!s && sendHead(s.text, 120) === head
    }
    const item = head ? [...v.items].reverse().find(said) : undefined
    return { ...placeOf(sender, this.config.cwd), index: item?.index ?? null, total: v.omitted + v.items.length }
  }

  async locateCall(chat: string, call: string): Promise<{ chat: string; index: number | null; total: number }> {
    const v = await this.view(undefined, chat)
    const item = v.items.find((i) => i.kind === 'tool' && i.id === call)
    return { chat, index: item?.index ?? null, total: v.omitted + v.items.length }
  }

  codexOptions(id: string): { models: { id: string; name: string }[]; model: string } {
    return { models: codexModels(), model: this.registry.get(id)?.codexModel ?? process.env.HARNESS_CODEX_MODEL ?? '' }
  }

  setCodexModel(id: string, model: string): ReturnType<AgentChat['codexOptions']> {
    const chat = this.registry.get(id)
    if (chat?.provider !== 'codex') throw new Error('This is not a Codex chat')
    if (this.pending().some((e) => e.sessionId === id && e.folder !== 'failed')) throw new Error('Wait for this chat’s pending turns before changing its model')
    if (model && !codexModels().some((m) => m.id === model)) throw new Error('That model is not in the installed Codex model catalog')
    this.registry.update(id, { codexModel: model })
    return this.codexOptions(id)
  }

  async resumeCodexThread(id: string, thread: string): Promise<{ thread: string; earlier: string | null }> {
    const chat = this.registry.get(id)
    if (chat?.provider !== 'codex') throw new Error('This is not a Codex chat')
    if (this.pending().some((e) => e.sessionId === id && e.folder !== 'failed') || chatWorking(this.dir, id)) throw new Error('Wait for this chat’s turn and queued messages before switching its thread')
    if (!(await this.sessions.list()).some((s) => s.provider === 'codex' && s.id === thread)) throw new Error(`No Codex thread ${thread} on this machine`)
    const earlier = chat.codexSessionId ?? null
    this.registry.update(id, { codexSessionId: thread, forkOf: undefined })
    return { thread, earlier }
  }

  claudeOptions(id: string): { managed: boolean; model: string; fallback: string | null } {
    const chat = this.registry.get(id)
    const s = chat?.role === 'coordinator' || chat?.coordinator ? readSettings(this.dir) : null
    return { managed: !!chat && chat.provider !== 'codex', model: resolveModel(chat?.claudeModel ?? ''), fallback: chat?.role === 'coordinator' ? s!.model : chat?.coordinator ? s!.workerModel : null }
  }

  setClaudeModel(id: string, model: string): ReturnType<AgentChat['claudeOptions']> {
    const chat = this.registry.get(id)
    if (!chat) throw new Error('This chat isn’t one Neurath runs, so its model can’t be changed here')
    if (chat.provider === 'codex') throw new Error('This is a Codex chat')
    if (chat.group) throw new Error('A group chat has no model of its own; each member keeps its own')
    if (model && !/^[\w.[\]-]+$/.test(model)) throw new Error('That isn’t a Claude model id')
    if (isAcpModel(model) && (chat.box || chat.cloud)) throw new Error(`${acpAgentName(model)} runs on this machine through ACP; this chat runs ${chat.box ? `on the box ${chat.box}` : 'as a cloud session'}`)
    const before = this.claudeOptions(id)
    this.registry.update(id, { claudeModel: model ? resolveModel(model) : undefined })
    const after = this.claudeOptions(id)
    const name = (o: typeof after) => modelLabel(o.model || o.fallback) ?? 'its default model'
    const log = sessionLog(id)
    if (log && name(before) !== name(after)) {
      try {
        appendModelSwitch(log, { sessionId: id, cwd: chat.cwd ?? this.config.cwd, from: name(before), to: name(after) })
      } catch (e) {
        console.error(`model switch for ${id} not written to its transcript: ${(e as Error).message}`)
      }
    }
    return after
  }

  hostOptions(id: string): { host: string | null; fallback: boolean; tasks: string | null } {
    const chat = this.registry.get(id)
    return { host: chat?.host ?? null, fallback: !!chat?.hostFallback, tasks: chat?.role === 'coordinator' ? taskHostFor(chat).host : chat?.taskHost === undefined ? (chat?.host ?? null) : chat.taskHost }
  }

  async setHome(id: string, home: string | null): Promise<{ home: string | null }> {
    const chat = this.registry.get(id)
    if (!chat) throw new Error('This chat isn’t one Neurath runs')
    if (chat.provider === 'codex' || chat.box) throw new Error('Only a Claude Code chat on this Mac moves to the away backend')
    if ((chat.home ?? null) === home) return { home }
    const log = sessionLog(id)
    if (home) {
      if (home !== awayHost()) throw new Error(`The away backend is ${awayHost() ?? 'off'}, not ${home} (away.setHost)`)
      const status = this.status(id)
      if (status.running || status.queued.length) throw new Error('This chat is working or has messages waiting; move it between turns')
      if (log) await pushLog(home, log)
      const entry = shareable(chat)
      const task = readTasks(this.dir).find((t) => t.id === id) ?? null
      const carried = { ...(chat.scope === 'jarvis' ? { jarvisMemory: readMemory(this.dir) } : {}), files: carryFiles(this.dir, id) }
      const cwd = chat.cwd ?? (log ? folderOfProject(basename(dirname(log))) : null) ?? this.config.cwd
      await awayCall('away.adopt', [{ ...entry, cwd: remotePath(home, cwd) }, isStarted(readState(this.dir), id), task, carried])
      this.registry.update(id, { home })
    } else {
      const there = chat.home!
      const view = (await awayCall('agent.view', [1, id])) as AgentView
      if (view.status.running || view.status.queued.length) throw new Error(`This chat is working on ${there}; move it back between turns`)
      if (chat.scope === 'jarvis') adoptMemory(this.dir, ((await awayCall('jarvis.view', [])) as JarvisView).memory)
      if (log) await pullLog(there, log)
      else {
        const d = await remoteLogDir(there, id)
        if (d) await pullLog(there, join(claudeHome(), 'projects', d, `${id}.jsonl`))
      }
      placeFiles(this.dir, id, ((await awayCall('away.release', [id])) as { files?: CarriedFiles } | null)?.files)
      seedTickets(this.dir, ((await awayCall('away.takeTickets', [id]).catch(() => [])) as Ticket[]) ?? [])
      this.registry.update(id, { home: undefined })
    }
    holdLanes(this.config)
    return { home }
  }

  canStandIn(id: string): boolean {
    const chat = this.registry.get(id)
    if (!chat?.home || chat.provider === 'codex' || chat.box) return false
    const log = sessionLog(id)
    const cwd = chat.cwd ?? (log ? folderOfProject(basename(dirname(log))) : null)
    return !!cwd && existsSync(cwd)
  }

  standIn(id: string, why: string): void {
    const chat = this.registry.get(id)
    if (!chat?.home) return
    const log = sessionLog(id)
    const logSize = log && existsSync(log) ? statSync(log).size : 0
    this.registry.update(id, { home: undefined, standIn: { home: chat.home, why, at: new Date().toISOString(), logSize } })
    holdLanes(this.config)
    say(`${id} runs on this Mac while ${chat.home} is unreachable (${why})`)
  }

  async returnHome(id: string): Promise<'busy' | 'moved' | 'kept'> {
    const chat = this.registry.get(id)
    const s = chat?.standIn
    if (!s) return 'kept'
    const status = this.status(id)
    if (status.running || status.queued.length) return 'busy'
    await awayCall('agent.chats', [], 15_000)
    const log = sessionLog(id)
    const there = log ? await remoteLogSize(s.home, log) : -1
    if (there > s.logSize) {
      await awayCall('away.release', [id]).catch(() => undefined)
      this.registry.update(id, { standIn: undefined })
      say(`${id} stays on this Mac: its log on ${s.home} grew after it went unreachable, so the two differ`)
      return 'kept'
    }
    this.registry.update(id, { standIn: undefined })
    try {
      await this.setHome(id, s.home)
    } catch (e) {
      this.registry.update(id, { standIn: s })
      throw e
    }
    say(`${id} moved back to ${s.home}`)
    return 'moved'
  }

  adoptMoved(entry: ManagedChat, started: boolean, task: Task | null = null, carried: { jarvisMemory?: JarvisNote[]; files?: CarriedFiles } = {}): { id: string } {
    if (!/^[0-9a-f-]{36}$/.test(entry?.id ?? '')) throw new Error('A moved chat needs its id')
    if (entry.scope === 'jarvis' && Array.isArray(carried?.jarvisMemory)) adoptMemory(this.dir, carried.jarvisMemory)
    this.registry.ensure(entry.id, entry.createdAt)
    const { id, createdAt: _c, ...rest } = entry
    this.registry.update(id, { ...rest, archived: false, home: undefined })
    if (task?.id === id) upsertTask(this.dir, task)
    placeFiles(this.dir, id, carried?.files)
    if (started) {
      const s = readState(this.dir)
      writeState(this.dir, { ...s, startedSessions: startedList(s, id) })
    }
    holdLanes(this.config)
    return { id }
  }

  releaseMoved(id: string): { id: string; files: CarriedFiles } {
    const status = this.status(id)
    if (status.running || status.queued.length) throw new Error('This chat is working here; move it back between turns')
    if (this.registry.get(id)) this.registry.update(id, { home: MAC_HOME })
    holdLanes(this.config)
    return { id, files: carryFiles(this.dir, id) }
  }

  async setHost(id: string, host: string | null, opts: { fallback?: boolean; tasks?: string | null } = {}): Promise<ReturnType<AgentChat['hostOptions']>> {
    const chat = this.registry.get(id)
    if (!chat) throw new Error('This chat isn’t one Neurath runs, so where it runs can’t be changed here')
    if (chat.provider === 'codex') throw new Error('Codex chats run only on this Mac')
    if (chat.box) throw new Error('This chat runs on a boat box')
    for (const h of [host, opts.tasks]) if (h && !validHost(h)) throw new Error(`${h} isn’t an ssh alias`)
    if (chat.host && chat.host !== host) {
      const log = sessionLog(id)
      if (log) await pullLog(chat.host, log).catch((e: Error) => say(`${chat.host} log not pulled: ${e.message}`))
    }
    this.registry.update(id, { host: host || undefined, ...(opts.fallback !== undefined ? { hostFallback: opts.fallback || undefined } : {}), ...(opts.tasks !== undefined ? { taskHost: opts.tasks } : {}) })
    return this.hostOptions(id)
  }

  private measuring = new Set<string>()
  private measureErrors = new Map<string, string>()
  private measuredAt = new Map<string, number>()

  async geminiQuota(id: string): Promise<ChatUsage['limits']> {
    const model = this.registry.get(id)?.claudeModel
    return isNeonModel(model) ? geminiLimits(this.dir, model!, 15_000, true) : null
  }

  chatContext(id: string, measure = true): ChatContext {
    const managed = this.registry.get(id)
    const defaultWindow = defaultCompactWindow(this.dir, managed) || null
    const base = { autoCompactWindow: managed?.autoCompactWindow ?? null, defaultWindow, managed: !!managed && managed.provider !== 'codex' }
    if (managed?.provider === 'codex') return { breakdown: null, measuring: false, error: 'Codex doesn’t report a context breakdown', ...base }
    const last = readMeasured(this.dir)[id] ?? null
    const answer = (error: string | null): ChatContext => ({ breakdown: last?.breakdown ?? null, measuring: this.measuring.has(id), error, ...base })
    if (managed?.box) return answer('This chat runs on a box, so its breakdown isn’t measured here')
    const log = sessionLog(id)
    let size: number
    try {
      size = log ? statSync(log).size : -1
    } catch {
      size = -1
    }
    if (size < 0) return answer(last ? null : 'Measured once the chat has had a first turn')
    const key = JSON.stringify([managed?.claudeModel ?? null, managed?.autoCompactWindow ?? defaultWindow])
    const stale = !last || last.logSize !== size || last.key !== key
    const changed = last && last.key !== key
    if (measure && stale && !this.measuring.has(id) && (changed || Date.now() - (this.measuredAt.get(id) ?? 0) >= MEASURE_EVERY_MS)) {
      const cwd = managed?.cwd || this.config.cwd
      const args = [...claudeArgs(this.config, id, managed, true, cwd), '--no-session-persistence']
      const [command, argv] = atAgentPriority(nativeCommand(this.config.claudeBin, args), managed)
      this.measuring.add(id)
      this.measuredAt.set(id, Date.now())
      measureContext(command, argv, cwd)
        .then(
          (breakdown) => {
            writeMeasured(this.dir, id, { breakdown, logSize: size, key })
            this.measureErrors.delete(id)
          },
          (e: Error) => this.measureErrors.set(id, e.message)
        )
        .finally(() => this.measuring.delete(id))
    }
    return answer(this.measureErrors.get(id) ?? null)
  }

  setAutoCompact(id: string, window: number | null): ChatContext {
    const chat = this.registry.get(id)
    if (!chat) throw new Error('This chat isn’t one Neurath runs, so its auto-compact window can’t be changed here')
    if (chat.provider === 'codex') throw new Error('This is a Codex chat')
    if (window !== null && (!Number.isInteger(window) || window < 100_000 || window > 1_000_000)) throw new Error('Claude Code takes an auto-compact window from 100k to 1M tokens')
    this.registry.update(id, { autoCompactWindow: window ?? undefined })
    return this.chatContext(id)
  }

  private checkCommand(text: string, chat: string): void {
    const name = text.trim().slice(1).split(/\s/)[0]
    const managed = this.registry.get(chat)
    if (name === 'model') throw new Error('/model wasn’t sent: it runs in the message box, which opens the model picker (agents: app_call agent.claudeModel, or ui.modelPicker to open the picker)')
    if (managed?.provider === 'codex') throw new Error(`/${name} wasn’t sent: Codex chats in Neurath run no slash commands`)
    if (acpAgentOf(managed?.claudeModel) === 'agy' && name === 'compact') return
    if (isAcpModel(managed?.claudeModel)) throw new Error(`/${name} wasn’t sent: this chat runs on ${acpAgentName(managed?.claudeModel)}, which takes no Claude slash commands${acpAgentOf(managed?.claudeModel) === 'agy' ? ' (only /compact runs here)' : ''}. /model switches it back to Claude`)
    const known = cachedCommands(join(this.dir, 'commands.json')).commands
    if (known.length && !known.some((c) => c.name === name)) throw new Error(`/${name} wasn’t sent: Claude Code doesn’t run it in Neurath chats (it works only in the Claude Code terminal, or doesn’t exist). Type / to see the ones that run here`)
  }

  private asking: Promise<ChatCommands> | null = null

  async commands(): Promise<ChatCommands> {
    if (this.status().provider === 'codex') return { commands: [], models: [], at: null, error: null }
    const cache = join(this.dir, 'commands.json')
    const codex = (() => {
      try {
        return codexMenuModels(JSON.parse(readFileSync(join(process.env.HARNESS_CODEX_DIR || process.env.CODEX_HOME || join(homedir(), '.codex'), 'models_cache.json'), 'utf8')))
      } catch {
        return []
      }
    })()
    const withNeon = (c: ChatCommands): ChatCommands => ({ ...c, models: [...c.models.filter((m) => !isAcpModel(m.id)), ...NEON_MODELS, ...codex] })
    const cached = cachedCommands(cache)
    const fresh = Date.now() - cachedAt(cache) < COMMANDS_FRESH_MS
    if (cached.at && fresh) return withNeon(cached)
    const [command, args] = nativeCommand(this.config.claudeBin, [])
    this.asking ??= askCommands(command, args, this.config.cwd, cache).finally(() => (this.asking = null))
    return withNeon(cached.at ? cached : await this.asking)
  }

  send(text: string, refs: AttachmentRef[] = [], nonce?: string, chat?: string, context?: string | null): AgentStatus {
    const p = paths(this.dir)
    const fingerprint = submissionFingerprint(text, refs)
    if (nonce && this.knows(nonce, fingerprint)) return this.status(chat)
    const message = (context && text.trim() && !isSlashCommand(text) ? `${text.trim()}\n\n${context}` : text).trim()
    const attachments = refs.map((r) => this.attachments.resolve(r))
    if (!message && !attachments.length) throw new Error('Nothing to send')
    checkTotal(attachments)
    if (chat && this.registry.get(chat)?.group) {
      if (attachments.length) throw new Error('A group chat takes text only; send files to one member')
      if (isSlashCommand(message)) throw new Error('Slash commands go to one member’s own chat, not the group')
      groupSend(this.config, chat, message)
      if (this.registry.get(chat)?.archived) this.registry.update(chat, { archived: false })
      traceHop(nonce, chat, 'queued')
      traceHop(nonce, chat, 'picked', { note: 'posted to the group' })
      return this.status(chat)
    }
    let s = readState(this.dir)
    if (chat && chat !== s.sessionId) {
      const known = this.registry.get(chat)
      if (!known) throw new Error('That chat isn’t one Neurath manages')
      if (known.archived) this.registry.update(chat, { archived: false })
    }
    if (!s.sessionId) writeState(this.dir, (s = { ...s, sessionId: randomUUID(), started: false, error: null }))
    const sessionId = chat ?? s.sessionId!
    if (isSlashCommand(message) && !attachments.length) this.checkCommand(message, sessionId)
    this.requireProviderRunner(this.registry.get(sessionId)?.provider ?? 'claude-code')
    this.registry.ensure(sessionId)
    if (this.registry.get(sessionId)?.archived) this.registry.update(sessionId, { archived: false })
    keepChat(this.dir, sessionId)
    const entry = { sessionId, text: message, attachments, ...(nonce ? { nonce, fingerprint } : {}) }
    writeJson(join(p.queue, entryName()), entry)
    traceHop(nonce, sessionId, 'queued')
    const held = takeHeld(this.dir, sessionId)
    if (held.length) queueHeld(this.config, sessionId, held)
    this.ensureRunner(sessionId)
    return this.status(sessionId)
  }

  private knows(nonce: string, fingerprint: string): boolean {
    const p = paths(this.dir)
    if (readState(this.dir).recentNonces?.includes(`${nonce}:${fingerprint}`)) return true
    return [p.held, p.queue, p.editing, p.working, p.failed].some((d) =>
      entries(d).some((f) => {
        try {
          const e = readRaw(f)
          return e.nonce === nonce && e.fingerprint === fingerprint
        } catch {
          return false
        }
      })
    )
  }

  private queuedName(id: string): string {
    const name = basename(id)
    const nonce = STAND_IN.exec(name)?.[1]
    if (!nonce) return name
    const p = paths(this.dir)
    for (const d of [p.held, p.queue, p.editing, p.working])
      for (const f of entries(d)) {
        try {
          if (readRaw(f).nonce === nonce) return basename(f)
        } catch {
          continue
        }
      }
    return name
  }

  remove(id: string): AgentStatus {
    const p = paths(this.dir)
    const name = this.queuedName(id)
    id = name
    try {
      const chat = this.chatOf(join(p.held, name))
      unlinkSync(join(p.held, name))
      return this.status(chat ?? undefined)
    } catch {
    }
    const held = join(p.editing, `${name}.removing`)
    if (!acquire(this.dir, name, held)) throw new Error(this.gone(id))
    rm(held)
    release(this.dir, name)
    return this.status()
  }

  update(id: string, text: string, refs: AttachmentRef[]): AgentStatus {
    const p = paths(this.dir)
    const name = this.queuedName(id)
    id = name
    if (name.endsWith('.txt')) throw new Error('That message was queued by an older version of Neurath; remove it and send it again to change it')
    const from = join(p.queue, name)
    const held = join(p.editing, name)
    if (!acquire(this.dir, name, held)) throw new Error(this.gone(id))
    try {
      const attachments = refs.map((r) => this.attachments.resolve(r))
      if (!text.trim() && !attachments.length) throw new Error('A message needs text or an attachment; remove it instead')
      checkTotal(attachments)
      writeJson(held, { ...readRaw(held), text: text.trim(), attachments })
      renameSync(held, from)
    } catch (e) {
      if (existsSync(held)) renameSync(held, from)
      throw e
    } finally {
      release(this.dir, name)
    }
    return this.status()
  }

  sendNow(id: string): AgentStatus {
    const p = paths(this.dir)
    const name = this.queuedName(id)
    if (STAND_IN.test(name)) throw new Error(this.gone(name))
    id = name
    if (name.endsWith('.txt')) throw new Error('That message was queued by an older version of Neurath; remove it and send it again')
    const status = this.status()
    if (status.busyIn) throw new Error('A turn started by an earlier version of Neurath is running in another chat; this one runs as soon as that finishes')
    const others = [...entries(p.queue), ...entries(p.editing)].map((f) => basename(f)).filter((n) => n !== name && !n.endsWith('.removing'))
    const stamps = others.map((n) => Number(n.slice(0, 15))).filter((n) => Number.isFinite(n))
    const own = Number(name.slice(0, 15))
    if (stamps.some((n) => n <= own)) {
      const held = join(p.editing, name)
      if (!acquire(this.dir, name, held)) throw new Error(this.gone(id))
      try {
        renameSync(held, join(p.queue, `${String(Math.min(...stamps) - 1).padStart(15, '0')}-${randomUUID().slice(0, 8)}.json`))
      } catch (e) {
        if (existsSync(held)) renameSync(held, join(p.queue, name))
        throw e
      } finally {
        release(this.dir, name)
      }
    }
    const turn = this.turn(status.sessionId)
    const held = turn?.file
    if (turn && held) {
      writeFileSync(turn.lane.stop, basename(held))
      const pid = childPid(turn.lane)
      if (pid && alive(pid)) process.kill(pid, 'SIGTERM')
    }
    if (status.sessionId) this.ensureRunner(status.sessionId)
    return this.status()
  }

  retry(id: string): AgentStatus {
    const p = paths(this.dir)
    const file = join(p.failed, basename(id))
    if (!existsSync(file)) throw new Error('That message is no longer in the failed list')
    const { text, attachments, sessionId } = readRaw(file)
    this.requireProviderRunner(this.registry.get(sessionId ?? '')?.provider ?? 'claude-code')
    const s = readState(this.dir)
    const chat = sessionId ?? s.sessionId ?? undefined
    writeJson(join(p.queue, entryName()), { sessionId: chat, text, attachments })
    rm(file)
    writeState(this.dir, { ...s, error: null })
    if (chat) this.ensureRunner(chat)
    return this.status()
  }

  recordFailed(chat: string, text: string, refs: AttachmentRef[], error: string): AgentStatus {
    if (!this.registry.get(chat)) throw new Error('This chat isn’t one Neurath runs')
    const attachments = refs.flatMap((r) => {
      try {
        return [this.attachments.resolve(r)]
      } catch {
        return []
      }
    })
    const p = paths(this.dir)
    mkdirSync(p.failed, { recursive: true })
    writeJson(join(p.failed, entryName()), { sessionId: chat, text, attachments, error, at: new Date().toISOString(), ran: false })
    return this.status(chat)
  }

  discard(id: string): AgentStatus {
    const file = join(paths(this.dir).failed, basename(id))
    if (!existsSync(file)) throw new Error('That message is no longer in the failed list')
    rm(file)
    const s = readState(this.dir)
    if (s.error && s.lastRun?.id === basename(id)) writeState(this.dir, { ...s, error: null })
    return this.status()
  }

  private gone(id: string): string {
    const p = paths(this.dir)
    if (existsSync(join(p.working, basename(id)))) return 'That message is already being sent, so it can no longer be changed'
    if (existsSync(join(p.editing, basename(id))) || existsSync(lockFile(this.dir, basename(id)))) return 'That message is being changed elsewhere; try again'
    if (STAND_IN.test(basename(id))) return 'That message is not queued yet: it is still on its way to the machine its chat runs on. Try again in a moment'
    return 'That message has already been sent'
  }

  stop(chat?: string): AgentStatus {
    const status = this.status(chat)
    if (status.busyIn) throw new Error('The running turn belongs to another chat; open that chat to stop it')
    const turn = this.turn(status.sessionId)
    if (!turn) throw new Error('Nothing is running')
    const pid = childPid(turn.lane)
    writeFileSync(turn.lane.stop, String(pid || ''))
    if (pid && alive(pid)) process.kill(pid, 'SIGTERM')
    return this.status(chat)
  }

  restartRunner(chat: string): boolean {
    return restartLane(this.config, chat, () => void this.status(chat))
  }

  async chats(): Promise<ChatSummary[]> {
    const s = readState(this.dir)
    const logs = new Map((await this.sessions.list()).map((l) => [`${l.provider}:${l.id}`, l]))
    const logFor = (c: ManagedChat) => logs.get(`${c.provider ?? 'claude-code'}:${c.codexSessionId ?? c.id}`)
    const pending = this.pending()
    this.status()
    const legacy = this.legacyTurn()
    const chats = this.registry.read()
    void this.mirror.sync(
      chats.filter((c) => c.provider !== 'codex').flatMap((c) => {
        const log = logFor(c)
        return log
          ? [{ id: c.id, title: c.title ?? log.title, cwd: log.cwd ?? this.config.cwd, createdAt: log.startedAt ?? c.createdAt, updatedAt: log.updatedAt, archived: c.archived === true }]
          : []
      })
    )
    return chats
      .map((c): ChatSummary => {
        const log = logFor(c)
        const mine = pending.filter((e) => e.sessionId === c.id)
        const queued = mine.filter((e) => e.folder === 'queue').length
        const working = mine.some((e) => e.folder === 'working')
        const failed = mine.filter((e) => e.folder === 'failed').length
        return {
          id: c.id,
          provider: c.provider ?? 'claude-code',
          transcriptId: c.provider === 'codex' ? c.codexSessionId ?? null : c.id,
          title: c.title ?? (log?.title || 'New chat'),
          named: c.title !== undefined,
          createdAt: c.createdAt,
          updatedAt: log?.updatedAt ?? c.createdAt,
          archived: c.archived === true,
          empty: !log && !queued && !working && !failed,
          logged: log !== undefined,
          queued,
          failed,
          running: legacy ? legacy.chat === c.id : busyRunner(lane(this.dir, c.id)) !== null,
          ...(c.host || c.home ? { host: c.host ?? c.home } : {}),
          active: s.sessionId === c.id,
          ...(c.ready ? { ready: c.ready } : {})
        }
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  newChat(provider: ChatProvider = this.status().provider ?? 'claude-code'): AgentStatus {
    this.requireProviderRunner(provider)
    this.mustSwitch()
    const s = readState(this.dir)
    if (this.status().provider === provider && s.sessionId && !isStarted(s, s.sessionId) && !this.registry.get(s.sessionId)?.forkOf && !this.pending().some((e) => e.sessionId === s.sessionId)) return this.status()
    const id = randomUUID()
    this.registry.ensure(id)
    this.registry.update(id, { provider })
    return this.switchTo(id)
  }

  adopt(id: string, cwd: string, fork: boolean, provider: ChatProvider = 'claude-code'): AgentStatus {
    this.requireProviderRunner(provider)
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('That isn’t a valid agent session id')
    const known = this.registry.read().find((c) => (c.provider ?? 'claude-code') === provider && (c.codexSessionId ?? c.id) === id)
    if (known && !fork) return this.openChat(known.id)
    return this.switchTo(this.register(id, cwd, fork, provider))
  }

  claim(id: string, cwd: string, fork: boolean, provider: ChatProvider = 'claude-code'): string {
    this.requireProviderRunner(provider)
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('That isn’t a valid agent session id')
    const chats = this.registry.read().filter((c) => (c.provider ?? 'claude-code') === provider)
    const known = chats.find((c) => (c.codexSessionId ?? c.id) === id)
    if (known?.archived) this.registry.update(known.id, { archived: false })
    if (known) return known.id
    const forked = chats.filter((c) => c.forkOf === id && !c.archived).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
    if (fork && forked) return forked.id
    return this.register(id, cwd, fork, provider)
  }

  createChat(cwd: string, provider: ChatProvider = 'claude-code'): string {
    this.requireProviderRunner(provider)
    if (!isDir(cwd)) throw new Error(`There’s no folder at ${cwd}`)
    const chat = randomUUID()
    this.registry.ensure(chat)
    this.registry.update(chat, { cwd, provider })
    return chat
  }

  async rewind(chat: string, messageId: string): Promise<AgentStatus> {
    const managed = this.mustRewrite(chat)
    const idle = () => {
      if (this.pending().some((e) => e.sessionId === chat && e.folder !== 'failed')) throw new Error('Wait for this chat’s reply and queued messages first')
    }
    idle()
    const l = lane(this.dir, chat)
    const owner = liveOwner(chat)
    if (owner && !(viaSdk(owner) && runnerPid(l))) throw new Error('Another app has this session open; close it there first')
    const log = sessionLog(chat)
    if (!log) throw new Error('This chat has no log yet')
    const point = await rewindPoint(log, String(messageId), managed.rewinds ?? [])
    idle()
    this.registry.update(chat, { rewinds: [...(managed.rewinds ?? []), point] })
    if (existsSync(l.warm)) writeFileSync(l.warm, '0')
    return this.status(chat)
  }

  async forkFrom(chat: string, messageId?: string, before?: boolean): Promise<string> {
    const managed = this.mustRewrite(chat)
    const log = sessionLog(chat)
    if (!log) throw new Error('This chat has no log yet')
    const point = messageId && before ? { at: (await rewindPoint(log, String(messageId), managed.rewinds ?? [])).at, last: false } : messageId ? await forkPoint(log, String(messageId), managed.rewinds ?? []) : { at: await lastPoint(log, managed.rewinds ?? []), last: true }
    if (point.last && this.pending().some((e) => e.sessionId === chat && e.folder === 'working')) throw new Error('Wait for this reply to finish before forking from it')
    const fork = randomUUID()
    this.registry.ensure(fork)
    this.registry.update(fork, {
      provider: 'claude-code',
      forkOf: chat,
      forkAt: point.at,
      ...(managed.cwd ? { cwd: managed.cwd } : {}),
      ...(managed.project ? { project: managed.project } : {}),
      ...(managed.role === 'coordinator' ? { role: 'coordinator' as const, ...(managed.claudeModel ? { claudeModel: managed.claudeModel } : {}) } : {}),
      title: `${managed.title ?? (await this.sessions.find('claude-code', chat))?.title ?? 'Chat'} (fork)`.slice(0, TITLE_MAX)
    })
    return fork
  }

  private mustRewrite(chat: string): NonNullable<ReturnType<ChatRegistry['get']>> {
    const managed = this.registry.get(chat)
    if (!managed) throw new Error('That chat isn’t one Neurath manages')
    if (managed.archived) throw new Error('That chat is archived; unarchive it first')
    if (managed.provider === 'codex') throw new Error('Codex chats can’t be rewound or forked from a message')
    if (!isStarted(readState(this.dir), chat)) throw new Error('Send a message in this chat first')
    return managed
  }

  private register(id: string, cwd: string, fork: boolean, provider: ChatProvider): string {
    const chat = fork ? randomUUID() : id
    this.registry.ensure(chat)
    const box = provider === 'claude-code' ? boxLog(id)?.box : undefined
    this.registry.update(chat, { cwd, provider, ...(provider === 'codex' && !fork ? { codexSessionId: id } : {}), ...(fork ? { forkOf: id } : {}), ...(box ? { box } : {}) })
    if (!fork) {
      const s = readState(this.dir)
      writeState(this.dir, { ...s, startedSessions: startedList(s, id) })
    }
    return chat
  }

  newProjectChat(project: { id: string; name: string }, cwd: string, text: string, nonce?: string): AgentStatus {
    if (!/^chan_\w+$/.test(project?.id ?? '')) throw new Error('That isn’t a Claude app project id')
    if (!String(text ?? '').trim()) throw new Error('Nothing to send')
    if (nonce && this.knows(nonce, submissionFingerprint(text, []))) return this.status()
    this.mustSwitch()
    if (!isDir(cwd)) throw new Error(`There’s no folder at ${cwd}`)
    const chat = randomUUID()
    this.registry.ensure(chat)
    this.registry.update(chat, { cwd, project: { id: project.id, name: String(project.name ?? '').slice(0, 200) } })
    this.switchTo(chat)
    return this.send(text, [], nonce, chat)
  }

  newCoordinator(cwd: string = this.config.cwd, name?: string): AgentStatus {
    this.mustSwitch()
    return this.switchTo(createCoordinator(this.registry, cwd, name))
  }

  openChat(id: string): AgentStatus {
    const chat = this.registry.get(id)
    if (!chat) throw new Error('That chat isn’t one Neurath manages')
    if (readState(this.dir).sessionId === id) return this.status()
    return this.switchTo(id)
  }

  private mustSwitch(): void {
    const blocked = this.switchBlocked()
    if (blocked) throw new Error(blocked)
  }

  private switchTo(id: string): AgentStatus {
    this.mustSwitch()
    const s = readState(this.dir)
    for (const e of this.pending()) if (e.legacy && e.folder === 'failed' && s.sessionId) writeJson(e.file, { ...readRaw(e.file), sessionId: s.sessionId })
    const now = new Date().toISOString()
    this.registry.ensure(id, now)
    this.registry.update(id, { lastOpenedAt: now })
    writeState(this.dir, { ...s, sessionId: id, started: isStarted(s, id), startedSessions: startedList(s) })
    return this.status()
  }

  async renameChat(id: string, title: string): Promise<ChatSummary[]> {
    if (title.trim().length > TITLE_MAX) throw new Error(`A chat title can be at most ${TITLE_MAX} characters`)
    if (this.registry.get(id)?.role === 'coordinator') {
      const n = title.trim().toLowerCase()
      const clash = this.registry.read().find((c) => c.id !== id && !c.archived && [c.agentName, c.role === 'coordinator' ? c.title : undefined].some((x) => x?.toLowerCase() === n))
      if (clash || ['jarvis', 'harness', 'venture', 'analyst', 'compute', 'owner', 'you'].includes(n)) throw new Error(`Another agent is called ${title.trim()}; pick another name`)
    }
    this.registry.update(id, { title: title.trim() })
    renameTask(this.dir, id, title)
    return this.chats()
  }

  async setRole(id: string, role: string): Promise<ChatSummary[]> {
    const r = role.trim()
    if (r.length > 24) throw new Error('A role can be at most 24 characters')
    if (/[()\n]/.test(r)) throw new Error('A role can’t hold brackets or line breaks: it is signed as “Name (role)”')
    if (!this.registry.get(id)) throw new Error(`No chat ${id}`)
    this.registry.update(id, { roleTag: r || undefined })
    return this.chats()
  }

  setRuntime(id: string, runtime: string): Promise<ChatSummary[]> {
    if (runtime !== 'shared' && runtime !== 'separate') throw new Error('runtime is “shared” or “separate”')
    if (!this.registry.get(id)) throw new Error(`No chat ${id}`)
    this.registry.update(id, { runtime: runtime === 'shared' ? 'shared' : undefined })
    return this.chats()
  }

  setClaudeRunner(id: string, runner: string): Promise<ChatSummary[]> {
    if (runner !== 'acp' && runner !== 'cli') throw new Error('runner is “acp” or “cli”')
    const chat = this.registry.get(id)
    if (!chat) throw new Error(`No chat ${id}`)
    if (runner === 'acp' && chat.provider === 'codex') throw new Error('This is a Codex chat; the ACP runner is for Claude chats')
    this.registry.update(id, { claudeRunner: runner })
    return this.chats()
  }

  resolveChat(ref: string): string {
    const id = String(ref ?? '').trim()
    if (this.registry.get(id)) return id
    const hits = id.length >= 8 ? this.registry.read().filter((c) => c.id.startsWith(id)) : []
    if (hits.length === 1) return hits[0].id
    throw new Error(hits.length ? `${id} starts ${hits.length} chats’ ids; give more of it` : 'That chat isn’t one Neurath manages')
  }

  removal(ref: string): Removal {
    const id = this.resolveChat(ref)
    const c = this.registry.get(id)!
    const name = c.agentName ?? c.title ?? id.slice(0, 8)
    const openTasks = readTasks(this.dir).filter((t) => t.coordinator === id && t.state !== 'closed').map((t) => ({ id: t.id, title: t.title, state: t.state }))
    const mine = this.pending().filter((e) => e.sessionId === id)
    const blocked =
      c.role !== 'coordinator' ? 'It isn’t an orchestrator or coordinator: archive it instead'
      : c.archived ? 'It is archived already'
      : c.scope ? `The app keeps ${name} and would start it again`
      : c.title === 'Harness' ? 'The app keeps Harness: other agents and the judges reach it by that name'
      : !WINDOWLESS && readState(this.dir).sessionId === id ? 'It is the open chat: open another chat first'
      : mine.some((e) => e.folder === 'working') ? 'It is working: stop its turn first'
      : mine.some((e) => e.folder === 'queue') ? 'It has messages waiting to run: let them run or remove them first'
      : null
    return { id, name, openTasks, failed: mine.filter((e) => e.folder === 'failed').length, blocked }
  }

  async removeOrchestrator(ref: string): Promise<Removal> {
    const r = this.removal(ref)
    if (r.blocked) throw new Error(`${r.name} can’t be removed: ${r.blocked}`)
    this.registry.change((chats) => {
      for (const c of chats) {
        if (c.id === r.id) c.archived = true
        else if (c.members?.includes(r.id)) c.members = c.members.filter((m) => m !== r.id)
      }
    })
    return r
  }

  async archiveChat(ref: string, archived: boolean, by?: 'send'): Promise<ChatSummary[]> {
    const id = this.resolveChat(ref)
    if (archived) {
      if (!WINDOWLESS && readState(this.dir).sessionId === id) throw new Error('This chat is open; open another chat before archiving it')
      if (this.pending().some((e) => e.sessionId === id)) throw new Error('This chat has messages waiting to run or that failed; let them run, or retry or discard them, before archiving it')
    }
    this.registry.update(id, { archived, keepOpen: archived || by === 'send' ? undefined : true })
    return this.chats()
  }

  async searchChats(query: string, includeArchived: boolean): Promise<ChatMatch[]> {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const [chats, { hits }] = await Promise.all([this.chats(), this.sessions.searchAll(q, Infinity)])
    const said = new Map(hits.map((h) => [`${h.provider}:${h.id}`, h]))
    const found: ChatMatch[] = []
    for (const chat of chats) {
      if (chat.archived && !includeArchived) continue
      const hit = chat.empty ? undefined : said.get(`${chat.provider ?? 'claude-code'}:${chat.transcriptId ?? chat.id}`)
      const title = chat.title.toLowerCase().includes(q)
      if (title || hit) found.push({ chat, title, snippets: (hit?.snippets ?? []).slice(0, 3).map(({ text, at, length }) => ({ text, at, length })) })
    }
    return found
  }

  prewarm(_chat: string): void {}

  private ensureRunner(chat: string): void {
    ensureRunnerLater(this.config, chat, this.runnerEntry)
  }
}

const OUTSIDE_BACKEND_MAY_LACK_DESKTOP_ACCESS = ['--agent-runner', '--mcp-http', '--agent-supervisor', '--holder'].some((f) => process.argv.includes(f))

export function ensureRunnerFor(config: AgentConfig, chat: string, runnerEntry: string = runnerBundle(), local = !OUTSIDE_BACKEND_MAY_LACK_DESKTOP_ACCESS || process.platform !== 'darwin'): void {
  if (!local) {
    void import('./control')
      .then((m) => m.backendCall('agent.ensureRunner', [chat]))
      .catch(() => ensureRunnerFor(config, chat, runnerEntry, true))
    return
  }
  const l = lane(config.dir, chat)
  if (runnerPid(lane(config.dir, null))) return
  if (sharedRunnerOn(config.dir) && isRunnerBundle(runnerEntry) && sharedEligible(new ChatRegistry(config.dir).get(chat))) {
    const own = runnerPid(l)
    if (!own || isSupervisor(own)) return ensureSupervisor(config.dir, runnerEntry, runnerEnv(config))
  }
  withLane(l, () => {
    if (runnerPid(l)) return
    const out = openSync(paths(config.dir).log, 'a')
    const child = spawn(process.env.HARNESS_ELECTRON_BIN || process.execPath, [runnerEntry, '--agent-runner', chat], { detached: true, stdio: ['ignore', out, out], env: runnerEnv(config) })
    closeSync(out)
    writeFileSync(l.pid, String(child.pid))
    child.unref()
    logEvent('runner.start', { chat, pid: child.pid })
    note(config.dir, `started ${chat}'s runner (pid ${child.pid})`)
  })
}

function runnerEnv(config: AgentConfig): NodeJS.ProcessEnv {
  return { ...process.env, ELECTRON_RUN_AS_NODE: '1', HARNESS_AGENT_DIR: config.dir, HARNESS_AGENT_CWD: config.cwd, HARNESS_CLAUDE_BIN: config.claudeBin, HARNESS_CODEX_BIN: config.codexBin || 'codex', HARNESS_AGENT_PERMISSION_MODE: config.permissionMode }
}

export function sharedCandidates(config: AgentConfig, lanes = true): string[] {
  const p = paths(config.dir)
  const found = new Set<string>()
  for (const f of [...entries(p.queue), ...entries(p.working)]) {
    const id = present(f, readRaw)?.sessionId
    if (id) found.add(id)
  }
  if (!lanes) return [...found]
  for (const chat of laneChats(config.dir)) {
    const l = lane(config.dir, chat)
    if (existsSync(l.turn) || warmUntil(l) > Date.now()) found.add(chat)
  }
  return [...found]
}

interface TurnRecord {
  held: string
  file: string
  uuid: string
  sessionId: string
  started: boolean
  cwd: string
  rewind: { from: string; at: string; end: string } | null
  sources: { from: string[]; origin: string[]; automated: boolean; asks?: string[]; relays?: Relay[]; updates?: string[] }
  handed: Handed[]
  sent: boolean
}

const readTurn = (l: Lane) => readOr<TurnRecord | null>(l.turn, JSON.parse, null)

function heldTurnRunning(dir: string, l: Lane): boolean {
  const t = readTurn(l)
  return !!t && existsSync(join(heldDir(dir), t.held, 'out'))
}

type Removal = { id: string; name: string; openTasks: { id: string; title: string; state: string }[]; failed: number; blocked: string | null }

type Located = { chat: string; scope: string | null; title: string; cwd: string; archived: boolean; index: number | null; total: number }

const placeOf = (c: ManagedChat, cwd: string) => ({ chat: c.id, scope: c.scope ?? null, title: c.title ?? 'Chat', cwd: c.cwd || cwd, archived: !!c.archived })

export function enqueue(config: AgentConfig, chat: string, text: string, attachments: Attachment[] = [], runnerEntry: string = runnerBundle(), from?: string, also: { origin?: string | null; via?: string; ref?: string; hold?: HoldKind } = {}): void {
  if (homeOf(config.dir, chat)) {
    const store = new AttachmentStore(paths(config.dir).attachments)
    relayOut(config.dir, { kind: 'enqueue', chat, text: text.trim(), attachments, files: attachments.map((a) => store.bytes(a.id)?.toString('base64') ?? ''), ...(from ? { from } : {}), also })
    return
  }
  if (new ChatRegistry(config.dir).get(chat)?.group) {
    say(`${chat}: is a group chat, which runs no model; dropped a message to it: ${text.trim().slice(0, 80)}`)
    return
  }
  const own = { text: text.trim(), ...(from ? { from } : {}), ...(also.origin ? { origin: also.origin } : {}) }
  if (also.hold && holdingOn() && !attachments.length && !also.via && !chatWorking(config.dir, chat)) {
    const h = holdItem(config.dir, chat, { kind: also.hold, ...own })
    say(`held a message to ${chat} (${also.hold}, due ${h.due}): ${own.text.slice(0, 80)}`)
    logEvent('wake.held', { chat, kind: also.hold })
    return
  }
  mkdirSync(paths(config.dir).queue, { recursive: true })
  const held = takeHeld(config.dir, chat)
  if (held.length && !attachments.length && !also.via && !also.ref) {
    writeJson(join(paths(config.dir).queue, entryName()), { sessionId: chat, attachments: [], ...digestEntry([...held, own]) })
    say(`${chat}: ${held.length} held message(s) go with this one, in one entry`)
  } else {
    writeJson(join(paths(config.dir).queue, entryName()), { sessionId: chat, text: own.text, attachments, ...(from ? { from } : {}), ...(also.origin ? { origin: also.origin } : {}), ...(also.via ? { via: also.via } : {}), ...(also.ref ? { ref: also.ref } : {}) })
    if (held.length) queueHeld(config, chat, held)
  }
  wake()
  ensureRunnerFor(config, chat, runnerEntry)
}

function queueHeld(config: AgentConfig, chat: string, held: HeldItem[]): void {
  mkdirSync(paths(config.dir).queue, { recursive: true })
  writeJson(join(paths(config.dir).queue, entryName()), { sessionId: chat, attachments: [], ...digestEntry(held) })
  say(`${chat}: delivered ${held.length} held message(s) as one entry`)
  logEvent('wake.released', { chat, count: held.length })
}

export function releaseHeld(config: AgentConfig, only?: string): { chat: string; count: number }[] {
  const now = Date.now()
  const out: { chat: string; count: number }[] = []
  const forced = only !== undefined
  for (const chat of only && only !== 'all' ? [only] : heldChatIds(config.dir)) {
    const due = dueAt(config.dir, chat)
    if (due === null || (!forced && due > now && !chatWorking(config.dir, chat))) continue
    const held = takeHeld(config.dir, chat)
    if (!held.length) continue
    queueHeld(config, chat, held)
    wake()
    ensureRunnerFor(config, chat)
    out.push({ chat, count: held.length })
  }
  return out
}

const IDLE_RECHECK_MS = 5000
const SPARE_CHECK_MS = 5000
const SPARE_SETTLE_MS = 1000

function claudeArgs(config: AgentConfig, sessionId: string, managed: ReturnType<ChatRegistry['get']>, started: boolean, cwd: string, rewindAt?: string): string[] {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-mode', config.permissionMode]
  args.push(
    ...(started
      ? ['--resume', sessionId, ...(rewindAt ? ['--resume-session-at', rewindAt] : [])]
      : managed?.forkOf
        ? ['--resume', managed.forkOf, '--fork-session', ...(managed.forkAt ? ['--resume-session-at', managed.forkAt] : []), '--session-id', sessionId]
        : ['--session-id', sessionId])
  )
  const project = managed?.project ? `This chat is a thread of the Claude app project “${managed.project.name}” (${managed.project.id}), started from that project’s page in Neurath.` : null
  const plain = !!managed && managed.role !== 'coordinator' && !managed.coordinator && !managed.judge
  if (project && !plain) args.push('--append-system-prompt', project)
  if (managed?.role === 'coordinator') args.push(...coordinatorArgs(config, sessionId, cwd))
  else if (managed?.coordinator) args.push(...workerArgs(config, sessionId))
  else if (plain) {
    const peer = peerArgs(config, sessionId)
    args.push(...peer.args, '--append-system-prompt', project ? `${project}\n\n${peer.prompt}` : peer.prompt)
  }
  const added = new Set(args.flatMap((a, i) => (args[i - 1] === '--add-dir' ? [a] : [])))
  for (const d of managed?.dirs ?? []) if (d !== cwd && !added.has(d)) args.push('--add-dir', d)
  if (managed?.claudeModel) {
    const at = args.indexOf('--model')
    if (at >= 0) args.splice(at, 2)
    args.push('--model', resolveModel(managed.claudeModel))
  }
  args.push('--effort', clampEffort(managed?.claudeEffort ?? readSettings(config.dir).workerEffort))
  const compact = managed?.autoCompactWindow ?? defaultCompactWindow(config.dir, managed)
  if (compact) {
    const at = args.indexOf('--settings')
    if (at >= 0) args[at + 1] = JSON.stringify({ ...JSON.parse(args[at + 1]), autoCompactWindow: compact })
    else args.push('--settings', JSON.stringify({ autoCompactWindow: compact }))
  }
  const set = args.indexOf('--settings')
  if (set >= 0) args[set + 1] = withMonitorBatch(withGoalHook(args[set + 1], config.dir, sessionId))
  else args.push('--settings', withMonitorBatch(withGoalHook(undefined, config.dir, sessionId)))
  return args
}

export function longLivedChat(dir: string, managed: ManagedChat | undefined): boolean {
  if (!managed || managed.provider === 'codex') return false
  if (managed.role === 'coordinator' || managed.scope || managed.judge) return true
  if (!managed.coordinator) return false
  return readTasks(dir).some((t) => t.id === managed.id)
}

export function defaultCompactWindow(dir: string, managed: ManagedChat | undefined): number {
  const s = readAppSettings()
  return (longLivedChat(dir, managed) && s.longLivedCompactWindow) || s.autoCompactWindow
}

type Spare = { child: ChildProcessWithoutNullStreams; key: string; log: string; size: number; mtimeMs: number }

const sparekey = (config: AgentConfig, cwd: string, args: string[], onAcp = false) => JSON.stringify([config.claudeBin, cwd, args, ...(onAcp ? ['acp'] : [])])

function acpWhyNot(config: AgentConfig, managed: ManagedChat | undefined, chat: string, args: string[], place: { box?: string; host?: string } = {}): string | null | undefined {
  if (!managed || managed.provider === 'codex' || isAcpModel(managed.claudeModel) || managed.claudeRunner !== 'acp' || !readAppSettings().claudeAcp) return undefined
  const why = claudeAcpBlocked({ box: place.box, host: place.host, cloud: !!managed.cloud, sharedRuntime: claudeBinFor(config, managed) !== config.claudeBin })
  if (why) return why
  const plan = claudeAcpOptions(args, chat)
  return 'error' in plan ? plan.error : null
}

function acpStreamCommand(args: string[]): [string, string[]] {
  return [process.env.HARNESS_ELECTRON_BIN || process.execPath, [runnerBundle(), '--acp-stream', ...args]]
}

function acpEnv(claudeBin: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, ELECTRON_RUN_AS_NODE: '1', CLAUDE_CODE_EXECUTABLE: claudeBin }
  delete env.CLAUDECODE
  delete env.CLAUDE_CODE_ENTRYPOINT
  return env
}

const transcriptUuids = new Map<string, string>()

const inTranscript = (log: string, uuid: string): boolean => log.includes(uuid) || (transcriptUuids.has(uuid) && log.includes(transcriptUuids.get(uuid)!))

const sentByUuid = new Map<string, SentRecord>()

function noteTranscriptUuid(dir: string, ours: string, theirs: string): void {
  transcriptUuids.set(ours, theirs)
  if (transcriptUuids.size > 500) transcriptUuids.delete(transcriptUuids.keys().next().value!)
  const record = sentByUuid.get(ours)
  if (record) appendFileSync(paths(dir).sent, `${JSON.stringify({ ...record, uuid: theirs })}\n`)
}

function spareKeyFor(config: AgentConfig, chat: string, spare?: number): string | null {
  const managed = new ChatRegistry(config.dir).get(chat)
  const owner = managed?.provider === 'codex' ? null : liveOwner(chat)
  const rewinding = managed?.rewinds?.length && !managed.rewinds.at(-1)!.done
  if (claudeBinFor(config, managed) !== config.claudeBin) return null
  if (managed?.provider === 'codex' || isAcpModel(managed?.claudeModel) || managed?.box || managed?.host || managed?.cloud || rewinding || !isStarted(readState(config.dir), chat) || (owner && !ownedBy(owner, spare))) return null
  const cwd = managed?.cwd || config.cwd
  const args = claudeArgs(config, chat, managed, true, cwd)
  return sparekey(config, cwd, args, acpWhyNot(config, managed, chat, args) === null)
}

function startSpare(config: AgentConfig, chat: string, held = false): Spare | null {
  const key = spareKeyFor(config, chat)
  const log = key && sessionLog(chat)
  if (!key || !log) return null
  const [, cwd, args, via] = JSON.parse(key) as [string, string, string[], string?]
  try {
    const st = statSync(log)
    const [command, argv] = atAgentPriority(via === 'acp' ? acpStreamCommand(args) : nativeCommand(config.claudeBin, args), new ChatRegistry(config.dir).get(chat))
    const env = via === 'acp' ? acpEnv(config.claudeBin) : undefined
    const child = held ? (HeldChild.start(command, argv, { cwd, env }, { agentDir: config.dir, bundle: runnerBundle() }) as unknown as ChildProcessWithoutNullStreams) : spawn(command, argv, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
    child.on('error', () => undefined)
    child.stdin.on('error', () => undefined)
    return { child, key, log, size: st.size, mtimeMs: st.mtimeMs }
  } catch {
    return null
  }
}

interface AcpSpare {
  child: ChildProcessWithoutNullStreams
  key: string
  at: number
  failed: boolean
  opening: Promise<AcpOpened>
}

interface AcpLast {
  run: AcpRun
  env: NodeJS.ProcessEnv | undefined
}

const acpRunKey = (run: AcpRun): string => acpSpareKey({ command: run.command, argv: run.argv, ...run.turn })

function startAcpSpare(config: AgentConfig, chat: string, last: AcpLast, say: (line: string) => void): AcpSpare | null {
  const managed = new ChatRegistry(config.dir).get(chat)
  if (!managed || acpAgentOf(managed.claudeModel) !== last.run.agent || managed.claudeModel !== last.run.turn.model || managed.box || managed.host || managed.cloud) return null
  const session = managed.acpSessions?.[last.run.agent] ?? (last.run.agent === 'agy' ? managed.neonConversation : undefined)
  if (!session) return null
  const run: AcpRun = { ...last.run, turn: { ...last.run.turn, session } }
  try {
    const [command, argv] = atAgentPriority(nativeCommand(run.command, run.argv), managed)
    const child = spawn(command, argv, { cwd: run.turn.cwd, env: last.env, stdio: ['pipe', 'pipe', 'pipe'] })
    child.on('error', () => undefined)
    child.stdin.on('error', () => undefined)
    child.stderr.resume()
    const spare: AcpSpare = { child, key: acpRunKey(run), at: Date.now(), failed: false, opening: openAcp(child, run.turn) }
    spare.opening.catch((e: Error) => {
      spare.failed = true
      say(`${chat}: its warm ${ACP_AGENT_NAME[run.agent]} didn’t open its session: ${e.message}`)
    })
    return spare
  } catch {
    return null
  }
}

const acpSpareAlive = (s: AcpSpare) => s.child.exitCode === null && s.child.signalCode === null

async function discardAcpSpare(s: AcpSpare): Promise<void> {
  if (acpSpareAlive(s)) await closeChild(s.child)
}

function spareFresh(spare: Spare, key: string | null, chat: string): boolean {
  if (spare.child.exitCode !== null || spare.child.signalCode !== null || key !== spare.key || sessionLog(chat) !== spare.log) return false
  try {
    const size = statSync(spare.log).size
    if (size === spare.size) return true
    if (size < spare.size || !onlyBookkeeping(spare.log, spare.size, size)) return false
    spare.size = size
    return true
  } catch {
    return false
  }
}

function onlyBookkeeping(log: string, from: number, to: number): boolean {
  if (to - from > 64 * 1024) return false
  const added = Buffer.alloc(to - from)
  const fd = openSync(log, 'r')
  try {
    readSync(fd, added, 0, added.length, from)
  } finally {
    closeSync(fd)
  }
  const lines = added.toString('utf8').split('\n')
  if (lines.at(-1) !== '') return false
  return lines.filter(Boolean).every((line) => {
    const o = JSON.parse(line)
    return o && typeof o === 'object' && !('timestamp' in o) && !('message' in o)
  })
}

async function closeChild(child: ChildProcessWithoutNullStreams): Promise<void> {
  const closed = new Promise((r) => child.once('close', r))
  child.stdin.end()
  const kill = setTimeout(() => child.kill('SIGTERM'), 2000)
  await closed
  clearTimeout(kill)
}

async function discardSpare(spare: Spare): Promise<void> {
  const { child } = spare
  if (child.exitCode === null && child.signalCode === null) await closeChild(child)
  const held = child as unknown
  if (held instanceof HeldChild) held.dispose()
  try {
    const st = statSync(spare.log)
    if (st.mtimeMs === spare.mtimeMs || st.size < spare.size) return
    if (st.size === spare.size || onlyBookkeeping(spare.log, spare.size, st.size)) utimesSync(spare.log, new Date(), new Date(spare.mtimeMs))
  } catch {
  }
}

function codeStat() {
  try {
    return statSync(process.argv[1])
  } catch {
    return null
  }
}

export async function runAgentQueue(chat: string, config: AgentConfig = agentConfig()): Promise<void> {
  const p = paths(config.dir)
  const l = lane(config.dir, chat)
  const mine = withLane(l, () => {
    const other = runnerPid(l)
    if (other && other !== process.pid) return false
    writeFileSync(l.pid, String(process.pid))
    return true
  })
  if (!mine) return
  rm(l.idle)
  const ours = (f: string) => (present(f, readRaw)?.sessionId ?? readState(config.dir).sessionId) === chat
  let spare: Spare | null = null
  let acpSpare: AcpSpare | null = null
  let acpLast: AcpLast | null = null
  let checked = 0
  let idleSince = 0
  const begun = codeStat()
  const code = begun && `${begun.size}:${begun.mtimeMs}`
  let codeChecked = Date.now()
  const rebuilt = () => {
    if (Date.now() - codeChecked <= SPARE_CHECK_MS) return false
    codeChecked = Date.now()
    const st = code === null ? null : codeStat()
    return !!st && `${st.size}:${st.mtimeMs}` !== code && Date.now() - st.mtimeMs > 5000
  }
  let replaced = false
  const inUseRetried = new Set<string>()
  const shared = supervising()
  let detached = false
  let evicted = false
  let waitingSaid = ''
  watchFolders([p.queue, p.editing, warmDir(config.dir), activeDir(config.dir)])
  const lastOutput = (c: string) => Date.parse(readLive(lane(config.dir, c))?.lastOutputAt ?? '') || 0
  const unLeave = onLeaving(wake)
  const activity = () => {
    try {
      return statSync(sessionLog(chat)!).mtimeMs
    } catch {
      return idleSince
    }
  }
  try {
    const held = shared ? readTurn(l) : null
    if (held) turnBegan(config.dir, chat)
    if (held && (await resumeTurn(config, chat, l, held, ours, inUseRetried)) === 'detached') {
      detached = true
      return
    }
    for (;;) {
      turnEnded(config.dir, chat)
      if (shared && supervisorLeaving()) break
      if (shared && !sharedEligible(new ChatRegistry(config.dir).get(chat))) {
        replaced = true
        break
      }
      const seen = wakeGeneration()
      const next = nextUnsent(p, ours)
      if (!next) {
        if (Date.now() >= warmUntil(l)) {
          if (spare) say(`${chat} sleeps after ${readAppSettings().agentIdleMinutes} min idle; the next message resumes it`)
          break
        }
        if (rebuilt()) {
          say(`${chat}'s runner leaves idle for the rebuilt code; the next message starts it`)
          logEvent('runner.leave', { chat, why: 'rebuilt code', idle: true })
          break
        }
        if (!existsSync(l.idle)) {
          idleSince = Date.now()
          writeFileSync(l.idle, String(process.pid))
        }
        if (spare && (evicted || warmEvicted(config.dir, chat))) {
          await discardSpare(spare)
          spare = null
          releaseWarm(config.dir, chat)
          rm(l.warm)
          say(`${chat} sleeps: its warm Claude Code went to a chat used more recently; the next message resumes it`)
          break
        }
        if (spare && Date.now() - checked > SPARE_CHECK_MS) {
          checked = Date.now()
          if (!spareFresh(spare, spareKeyFor(config, chat, spare.child.pid), chat)) {
            await discardSpare(spare)
            spare = null
            releaseWarm(config.dir, chat)
            rm(l.warm)
            say(`${chat} sleeps: its warm Claude Code went stale; the next message resumes it`)
            break
          }
        }
        if (acpSpare && (evicted || warmEvicted(config.dir, chat) || !acpSpareAlive(acpSpare) || acpSpare.failed || Date.now() - acpSpare.at >= ACP_SPARE_MAX_MS)) {
          const why = evicted || warmEvicted(config.dir, chat) ? 'went to a chat used more recently' : 'went stale'
          await discardAcpSpare(acpSpare)
          acpSpare = null
          releaseWarm(config.dir, chat)
          rm(l.warm)
          say(`${chat} sleeps: its warm agy ${why}; the next message starts it`)
          break
        }
        if (!spare && !acpSpare && acpLast && Date.now() - idleSince >= SPARE_SETTLE_MS) {
          evicted = false
          if (!claimWarm(config.dir, chat, activity(), () => ((evicted = true), wake()))) {
            rm(l.warm)
            say(`${chat} sleeps: the chats used more recently hold all warm spares; the next message starts agy`)
            break
          }
          acpSpare = startAcpSpare(config, chat, acpLast, say)
          acpLast = null
          if (!acpSpare) {
            releaseWarm(config.dir, chat)
            break
          }
        }
        if (!spare && !acpSpare && Date.now() - idleSince >= SPARE_SETTLE_MS) {
          if (spareKeyFor(config, chat) === null) break
          evicted = false
          if (!claimWarm(config.dir, chat, activity(), () => ((evicted = true), wake()))) {
            rm(l.warm)
            say(`${chat} sleeps: the chats used more recently hold all warm Claude Codes; the next message resumes it`)
            break
          }
          spare = startSpare(config, chat, shared)
          checked = Date.now()
          if (!spare) {
            releaseWarm(config.dir, chat)
            break
          }
        }
        const left = Math.min(IDLE_RECHECK_MS, warmUntil(l) - Date.now(), spare || acpSpare ? SPARE_CHECK_MS : SPARE_SETTLE_MS - (Date.now() - idleSince))
        await nextWake(seen, Math.max(50, left))
        continue
      }
      rm(l.idle)
      if (rebuilt()) {
        say(`${chat}'s runner leaves for one on the rebuilt code, with messages in line`)
        replaced = true
        break
      }
      if (next.startsWith(p.editing)) {
        recoverEditing(config.dir)
        await sleep(50)
        continue
      }
      const queued = present(next, readRaw)
      const placed = queued ? new ChatRegistry(config.dir).get(queued.sessionId ?? chat) : undefined
      const runsHere = !!queued && !placed?.host && !placed?.box && !placed?.cloud && !placed?.home
      if (ACTIVE_CAP > 0 && runsHere) {
        let queuedAt = Date.now()
        try {
          queuedAt = statSync(next).mtimeMs
        } catch {
        }
        const ownerWaits = () => entries(p.queue).some((f) => ours(f) && typedByOwner(present(f, readRaw) ?? {}))
        if (!admitted(config.dir, lastOutput, chat, typedByOwner(queued) || (queued.text ?? '').startsWith(CUT_RESUME) || ownerWaits(), queuedAt)) {
          if (waitingSaid !== basename(next)) {
            waitingSaid = basename(next)
            say(`${chat} waits for a turn slot: ${busyTurns(config.dir, lastOutput, chat).length} of ${ACTIVE_CAP} chats are working; Owner's own messages and cut-off turns don't wait`)
          }
          await nextWake(seen, IDLE_RECHECK_MS)
          continue
        }
      }
      if (runsHere) turnBegan(config.dir, chat)
      mkdirSync(p.working, { recursive: true })
      const file = join(p.working, basename(next))
      try {
        renameSync(next, file)
      } catch {
        continue
      }
      if (entries(p.queue).some((f) => basename(f) < basename(file) && ours(f))) {
        requeue(config.dir, file)
        if (!existsSync(file)) continue
      }
      const raw = readRaw(file)
      const runtime = ((m) => (m === 'agy' ? 'Gemini' : m === 'codex' ? 'Codex' : 'Claude'))(acpAgentOf(new ChatRegistry(config.dir).get(raw.sessionId ?? chat)?.claudeModel))
      traceHop(raw.nonce, raw.sessionId ?? chat, 'picked', { note: spare ? 'warm Claude ready' : acpSpare ? 'warm agy ready' : `starting ${runtime}` })
      const entry = readEntry(file)
      const sources = noteSource({ from: new Set(), origin: new Set(), automated: false }, raw, true)
      const uuid = randomUUID()
      const s = readState(config.dir)
      const sessionId = raw.sessionId ?? chat
      const managed = new ChatRegistry(config.dir).get(sessionId)
      let started = isStarted(s, sessionId) || (managed?.provider !== 'codex' && !managed?.box && sessionLog(sessionId) !== null)
      const done = (lastRun: Omit<LastRun, 'sessionId'>, error: string | null, ran = started) =>
        finish(config.dir, sessionId, ran, raw.nonce && `${raw.nonce}:${raw.fingerprint}`, lastRun, error)
      const refuse = async (why: string, logged = why) => {
        fail(config.dir, file, why, false)
        await done({ id: entry.id, outcome: 'failed', at: new Date().toISOString() }, why)
        say(logged)
      }
      if (managed?.home) {
        toRelay(config, file, raw, sessionId, managed.home)
        continue
      }
      if (managed?.cloud) {
        say(`${sessionId}: ${managed.cloud.session ? `sending to cloud session ${managed.cloud.session}` : 'starting its cloud session'}`)
        const why = await cloudTurn(config, managed, (raw.text ?? '').trim()).then(() => null, (e: Error) => e.message)
        if (why) {
          await refuse(`Not sent to the cloud session: ${why}`)
          cloudTurnFailed(config, managed, why)
        } else {
          rm(file)
          await done({ id: entry.id, outcome: 'completed', at: new Date().toISOString() }, null, true)
        }
        continue
      }
      const codex = managed?.provider === 'codex'
      const acp = codex ? null : acpAgentOf(managed?.claudeModel)
      const cwd = managed?.cwd || config.cwd
      const recalling: Promise<Recalled[]> = codex || acp || !typedByOwner(raw) || noRecall(managed)
        ? Promise.resolve([])
        : recallFor(entry.text, cwd, [sessionId, ...(managed?.forkOf ? [managed.forkOf] : []), ...recalledIds(readSent(config.dir), sessionId)]).catch((e) => {
            say(`recall failed: ${(e as Error).message}`)
            return []
          })
      let images: string[] = []
      let input = ''
      let blocks: unknown[] = []
      try {
        if (codex || acp) ({ input, images } = codexInput(entry, new AttachmentStore(p.attachments), p.attachments))
        if (acp) input = [input, ...images.map((path) => `Attached image stored at ${JSON.stringify(path)}; it is also attached to this message.`)].join('\n\n')
        else if (!codex) blocks = new AttachmentStore(p.attachments).blocks(entry.attachments)
      } catch (e) {
        await refuse(`Not sent: ${(e as Error).message}`, `not sent: ${(e as Error).message}`)
        continue
      }
      const rewind = !codex && !acp && started ? pendingRewind(sessionLog(sessionId), managed?.rewinds) : null
      if (rewind) {
        forgetSentState(config.dir, sessionId)
        forgetSentGoal(config.dir, sessionId)
      }
      const last = managed?.rewinds?.at(-1)
      if (!codex && !acp && started && last && !last.done && !rewind) new ChatRegistry(config.dir).update(sessionId, { rewinds: [...managed!.rewinds!.slice(0, -1), { ...last, done: true }] })
      const compacting = !codex && !acp && started && !rewind ? compactDue(managed, sessionLog(sessionId)) : null
      if (compacting) {
        forgetSentState(config.dir, sessionId)
        say(`${sessionId}: coordinator ended its last turn at ${Math.round(compacting / 1000)}k (over ${COMPACT_AT / 1000}k), so this turn compacts before it starts`)
      }
      const argsFor = (s: boolean) => {
        const a = withSlashCommands(claudeArgs(config, sessionId, managed, s, cwd, rewind?.at), entry.text, entry.attachments.length)
        return compacting ? withCompactNow(a) : a
      }
      let args = codex || acp ? [] : argsFor(started)
      const box = !codex && !acp ? managed?.box : undefined
      if (box) {
        try {
          await ensureBox(box)
        } catch (e) {
          await refuse(`Not sent: the box ${box} didn’t start: ${(e as Error).message}`)
          continue
        }
      }
      let host: string | undefined = !codex && !acp && !box ? managed?.host : undefined
      let bridge: McpBridge | null = null
      let fallbackNote = ''
      if (host) {
        say(`${sessionId}: checking ${host} for ${basename(file)}`)
        let why = await deadline(hostReady(host, cwd), HOST_PREP_MS, `${host} didn’t answer within ${HOST_PREP_MS / 1000} s`).catch((e: Error) => e.message)
        if (!why && !started && !managed?.forkOf && (await deadline(remoteLogDir(host, sessionId), 60_000, 'no answer').catch(() => null))) {
          started = true
          args = argsFor(started)
        }
        if (!why)
          try {
            const own = sessionLog(sessionId)
            if (started && own) await deadline(pushLog(host, own), HOST_PREP_MS, `its log didn’t reach ${host} within ${HOST_PREP_MS / 1000} s`)
            const forked = !started && managed?.forkOf ? sessionLog(managed.forkOf) : null
            if (forked) await deadline(pushLog(host, forked), HOST_PREP_MS, `the forked log didn’t reach ${host} within ${HOST_PREP_MS / 1000} s`)
            const at = args.indexOf('--mcp-config')
            if (at >= 0) {
              const set = args.indexOf('--settings')
              if (/"type":"http"/.test(args[at + 1])) args = [...args.slice(0, at + 1), stdioMcpConfig(config, sessionId), ...args.slice(at + 2)]
              bridge = await deadline(mcpBridge(host, args[at + 1], set >= 0 ? args[set + 1] : undefined), HOST_PREP_MS, `its tools’ tunnel to ${host} didn’t open within ${HOST_PREP_MS / 1000} s`)
              args = [...args.slice(0, at + 1), bridge.config, ...args.slice(at + 2)]
              if (set >= 0 && bridge.settings) args[set + 1] = bridge.settings
            }
          } catch (e) {
            why = `${host} didn’t take the turn: ${(e as Error).message}`
            await bridge?.close().catch(() => undefined)
            bridge = null
          }
        if (why && managed?.hostFallback) {
          say(`${why}; running ${sessionId} on this Mac instead`)
          fallbackNote = `\n\n<neurath-note>This turn runs on the Mac, not ${host}: ${why}.</neurath-note>`
          host = undefined
        } else if (why) {
          await refuse(`Not sent: ${why}. Retry once it’s back, or move this chat to this Mac (app_call agent.host with host null; its history is here).`)
          continue
        }
      }
      if (managed?.standIn && !fallbackNote) fallbackNote = `\n\n<neurath-note>Ran on the Mac: ${managed.standIn.home} was unreachable (${managed.standIn.why}). This chat moves back to ${managed.standIn.home} once it answers.</neurath-note>`
      if (managed?.coordinator) taskStarted(config.dir, sessionId)
      let spawnEnv: NodeJS.ProcessEnv | undefined
      let acpRun: AcpRun | undefined
      const acpWhy = codex || acp ? undefined : acpWhyNot(config, managed, sessionId, args, { box, host })
      if (acpWhy) say(`${sessionId}: this turn runs on the Claude CLI, not ACP: ${acpWhy}`)
      const onAcp = acpWhy === null
      if (acp) {
        try {
          const appended = (() => {
            const a = claudeArgs(config, sessionId, managed, true, cwd)
            const at = a.lastIndexOf('--append-system-prompt')
            return at >= 0 ? a[at + 1] : null
          })()
          const server = JSON.parse(stdioMcpConfig(config, sessionId)).mcpServers.neurath
          const model = managed!.claudeModel!
          const message = input + fallbackNote
          const persona = appended ?? agentPrompt(config, sessionId, ACP_AGENT_NAME[acp])
          const seen = managed?.acpSeen?.[acp] ?? (acp === 'agy' ? managed?.neonSeen : undefined)
          const pictures = images.map((path) => ({ mimeType: imageType(path), data: readFileSync(path).toString('base64') }))
          const [command, argv, extra] = acpCommand(acp)
          args = argv
          spawnEnv = { ...process.env, ...extra, NEURATH_CHAT_ID: sessionId }
          for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT']) delete spawnEnv[k]
          acpRun = {
            agent: acp,
            command,
            argv,
            turn: {
              cwd,
              dirs: [...(managed?.dirs ?? []).filter((d) => d !== cwd), p.attachments],
              mcp: [acpMcpServer({ ...server, env: { ...server.env, HARNESS_NEON_MCP: '1', HARNESS_CHAT_CWD: cwd } })],
              model,
              session: managed?.acpSessions?.[acp] ?? (acp === 'agy' ? managed?.neonConversation : undefined),
              ...(acp === 'agy' && !isAgyCompact(entry.text) ? { compactAfter: () => autoCompactDue(neonContext(config.dir, sessionId)?.used) } : {}),
              prompt: (fresh) => acp === 'agy' && isAgyCompact(entry.text) ? promptBlocks('/compact') : promptBlocks(acpPrompt({ message, persona, catchUp: transcriptSince(sessionLog(sessionId), fresh ? undefined : seen), fresh, model }), pictures)
            }
          }
        } catch (e) {
          await refuse(`Not sent to ${ACP_AGENT_NAME[acp]}: ${(e as Error).message}`)
          continue
        }
      }
      if (codex) args = ['exec', '--json', '--sandbox', 'workspace-write', '-c', 'approval_policy="never"', ...codexArgs(config, sessionId), ...((managed?.codexModel || process.env.HARNESS_CODEX_MODEL) ? ['--model', managed?.codexModel || process.env.HARNESS_CODEX_MODEL!] : []), ...images.flatMap((image) => ['--image', image]), ...(managed?.codexSessionId ? ['resume', managed.codexSessionId] : managed?.forkOf ? ['fork', managed.forkOf] : []), '-']
      say(`run ${sessionId} (${started ? 'resume' : 'new'}): ${entry.text.slice(0, 80)}${entry.attachments.length ? ` +${entry.attachments.length} attachments` : ''}`)
      if (existsSync(l.stop) && !stopAimedAt(l, basename(file))) rm(l.stop)
      if (existsSync(l.stop)) {
        rm(l.stop)
        fail(config.dir, file, 'Stopped before Claude Code started it', false)
        await done({ id: entry.id, outcome: 'stopped', at: new Date().toISOString() }, null)
        say('stopped before starting')
        continue
      }
      const otherOwner = () => {
        const o = liveOwner(sessionId)
        return o && !ownedBy(o, spare?.child.pid) && o.status !== 'idle' ? o : null
      }
      if (!codex && !acp && started && otherOwner()) {
        const log = sessionLog(sessionId)
        const since = Date.now()
        let logged = false
        const owner = otherOwner()
        const activity = owner && log ? ownerActivity(log, owner.pid) : null
        while (log && midTurn(log) && otherOwner() && activity?.check() !== false && Date.now() - since < TAKE_OVER_WAIT_MS && !existsSync(l.stop)) {
          if (!logged) say(`waiting for the other app's turn in ${sessionId} to end (pid ${owner?.pid}, ${owner?.entrypoint ?? 'unknown app'})`)
          logged = true
          await sleep(TAKE_OVER_POLL_MS)
        }
        if (logged && activity?.check() === false) say(`stopped waiting in ${sessionId}: the other app (pid ${owner?.pid}) has been idle for ${STALL_MS / 60_000} minutes, so its turn is over`)
      }
      if (!codex && !acp && !box) {
        const since = Date.now()
        let logged = false
        const other = async () =>
          host
            ? await remoteTurnRunning(host, sessionId)
            : claudeSession(sessionId, (o) => {
                if (o.pid === spare?.child.pid || o.pid === process.pid) return false
                process.kill(o.pid, 0)
                const cmd = execFileSync('ps', ['-o', 'args=', '-p', String(o.pid)], { encoding: 'utf8', timeout: 5000 })
                return /\s-p\s/.test(cmd) && cmd.includes('--input-format stream-json') && cmd.includes(sessionId)
              }) !== null
        while ((await other()) && Date.now() - since < TAKE_OVER_WAIT_MS && !existsSync(l.stop)) {
          if (!logged) say(`another Claude Code is running ${sessionId}${host ? ` on ${host}` : ''}; waiting for it to end`)
          logged = true
          await sleep(host ? TAKE_OVER_POLL_MS * 5 : TAKE_OVER_POLL_MS)
        }
        if (logged && !started && !managed?.forkOf && (sessionLog(sessionId) || (host && (await remoteLogDir(host, sessionId).catch(() => null))))) {
          started = true
          const at = args.indexOf('--session-id')
          if (at >= 0 && !args.includes('--fork-session')) args = [...args.slice(0, at), '--resume', sessionId, ...args.slice(at + 2)]
        }
      }
      let warm: ChildProcessWithoutNullStreams | null = null
      let onApi = false
      if (!codex && !acp && !acpRun && !box && !raw.apiFallback) {
        try { onApi = !!apiMode(config.dir, host ?? 'local') && !!claudeFallbackKey(config.dir) } catch { }
      }
      if (spare) {
        if (!codex && !acp && !acpRun && !raw.apiFallback && !onApi && spareFresh(spare, sparekey(config, cwd, args, onAcp), sessionId)) warm = spare.child
        else await discardSpare(spare)
        spare = null
        releaseWarm(config.dir, chat)
      }
      let acpWarm: AcpSpare | null = null
      if (acpSpare) {
        if (acpRun && sessionId === chat && acpSpareUsable({ ...acpSpare, alive: acpSpareAlive(acpSpare) }, acpRunKey(acpRun), Date.now())) acpWarm = acpSpare
        else await discardAcpSpare(acpSpare)
        acpSpare = null
        releaseWarm(config.dir, chat)
      }
      acpLast = acpRun?.agent === 'agy' && sessionId === chat && !box && !host ? { run: acpRun, env: spawnEnv } : null
      let outcome: 'done' | 'detached'
      try {
        outcome = await runTurn({ config, chat, l, file, raw, entry, sources, uuid, sessionId, started, managed, codex, acp: acpRun, acpWarm: acpWarm ?? undefined, onAcp, spawnEnv, cwd, rewind, box, host, bridge, args, warm, recalling, blocks, input, fallbackNote, onApi, ours, inUseRetried, hold: shared && !codex && !acpRun && !box && !host })
      } finally {
        turnEnded(config.dir, chat)
      }
      if (outcome === 'detached') {
        detached = true
        break
      }
    }
  } finally {
    unLeave()
    turnEnded(config.dir, chat)
    if (spare) await discardSpare(spare)
    if (acpSpare) await discardAcpSpare(acpSpare)
    releaseWarm(config.dir, chat)
    rm(l.idle)
    if (!detached) {
      rm(l.live)
      rm(l.stop)
    }
    withLane(l, () => {
      try {
        if (readFileSync(l.pid, 'utf8') === String(process.pid)) unlinkSync(l.pid)
      } catch {
      }
    })
    if (!detached && (replaced || nextUnsent(p, ours))) ensureRunnerFor(config, chat)
  }
}

interface TurnContext {
  config: AgentConfig
  chat: string
  l: Lane
  file: string
  raw: Entry
  entry: QueuedMessage
  sources: TurnSources
  uuid: string
  sessionId: string
  started: boolean
  managed: ManagedChat | undefined
  codex: boolean
  acp?: AcpRun
  acpWarm?: AcpSpare
  onAcp?: boolean
  spawnEnv?: NodeJS.ProcessEnv
  cwd: string
  rewind: { from: string; at: string; end: string } | null
  box: string | undefined
  host: string | undefined
  bridge: McpBridge | null
  args: string[]
  warm: ChildProcessWithoutNullStreams | null
  recalling: Promise<Recalled[]>
  blocks: unknown[]
  input: string
  fallbackNote: string
  onApi?: boolean
  ours: (file: string) => boolean
  inUseRetried: Set<string>
  hold: boolean
  resumed?: { child: HeldChild; open: boolean; record: TurnRecord }
}

interface AcpRun {
  agent: AcpAgent
  command: string
  argv: string[]
  turn: AcpTurn
}

async function runTurn(t: TurnContext): Promise<'done' | 'detached'> {
  const { config, chat, l, file, raw, entry, sources, uuid, sessionId, started, managed, codex, cwd, rewind, box, host, bridge, args, warm, recalling, blocks, input, fallbackNote, ours, inUseRetried, resumed } = t
  const acp = t.acp ?? null
  let acpSteps: AcpStep[] = []
  let acpAutoCompacted: number | null | undefined
  let acpUserWritten = false
  let acpResult: AcpResult | null = null
  const acpCompact = acp?.agent === 'agy' && isAgyCompact(entry.text)
  const acpPreTokens = acpCompact ? (neonContext(config.dir, sessionId)?.used ?? null) : null
  const timers = new Map<string, { id: string; note: string; fired: boolean }>()
  const typed = !resumed && !raw.from && typedText(raw.text ?? '')
  if (typed) clearAnswered(config.dir, sessionId, raw.text ?? '')
  const p = paths(config.dir)
  let apiKey: string | null = null
  let apiWorkspaceId = ''
  const account = host ?? 'local'
  if ((raw.apiFallback || t.onApi) && !resumed) {
    try {
      apiKey = claudeFallbackKey(config.dir)
      apiWorkspaceId = claudeBillingView(config.dir).workspaceId
      if (!apiKey && raw.apiFallback) throw new Error('Claude API fallback is off. Enable it in Settings → Agents, then retry.')
    } catch (e) {
      fail(config.dir, file, (e as Error).message, started)
      await finish(config.dir, sessionId, started, undefined, { id: entry.id, outcome: 'failed', at: new Date().toISOString() }, (e as Error).message)
      return 'done'
    }
  }
  const base = apiKey ? fallbackEnvironment(apiKey, apiWorkspaceId) : t.spawnEnv
  const env = t.onAcp ? acpEnv(config.claudeBin, base) : base
  const done = (lastRun: Omit<LastRun, 'sessionId'>, error: string | null, ran = started) => finish(config.dir, sessionId, ran, raw.nonce && `${raw.nonce}:${raw.fingerprint}`, lastRun, error)
  const live: Live = { ...(resumed ? readLive(l) : { startedAt: new Date().toISOString() }), message: basename(file), sessionId, text: '', tools: [], textAfter: 0, recordsOutput: true }
  writeLive(l, live)
  let result: TurnResult | null = null
  let childPid: number | undefined
  let goalRestart = false
  let heldChild: HeldChild | null = resumed?.child ?? null
  const hostLog = async () => sessionLog(sessionId) ?? remoteLogDir(host!, sessionId).then((d) => (d ? join(claudeHome(), 'projects', d, `${sessionId}.jsonl`) : null))
  let pulling = false
  const mirror = host
    ? setInterval(() => {
        if (pulling) return
        pulling = true
        void hostLog()
          .then((log) => (log ? pullLog(host!, log) : 0))
          .catch(() => 0)
          .finally(() => (pulling = false))
      }, HOST_PULL_MS)
    : null
  const DETACHED = '\u0000detached'
  let error = await new Promise<string | null>((done) => {
    const [command, argv] = box ? boxTurn(box, cwd, args) : atAgentPriority(t.onAcp ? acpStreamCommand(args) : nativeCommand(codex ? config.codexBin || 'codex' : acp ? acp.command : claudeBinFor(config, managed), args), managed)
    const onPid = (pid: number) => writeFileSync(l.child, String(pid))
    const child: ChildProcessWithoutNullStreams =
      (resumed?.child as unknown as ChildProcessWithoutNullStreams | undefined) ??
      warm ??
      t.acpWarm?.child ??
      (host
        ? (new RemoteTurn({ host, cwd, args, apiKey: apiKey ?? undefined, apiWorkspaceId, mcp: bridge ? { sock: bridge.sock, spec: bridge.spec } : undefined, onPid, stopped: () => existsSync(l.stop), log: console.log }) as unknown as ChildProcessWithoutNullStreams)
        : t.hold
          ? (HeldChild.start(command, argv, { cwd, env }, { agentDir: config.dir, bundle: runnerBundle(), onPid }) as unknown as ChildProcessWithoutNullStreams)
          : spawn(command, argv, { cwd: box ? config.cwd : cwd, env, stdio: ['pipe', 'pipe', 'pipe'] }))
    if (child instanceof HeldChild) heldChild = child
    if (warm) say('warm start')
    if (resumed) say(`${sessionId}: attached again to its turn in the holder`)
    child.stdin.on('error', () => undefined)
    const kept = () => ({ from: [...sources.from], origin: [...sources.origin], automated: sources.automated, asks: sources.asks ?? [], relays: sources.relays ?? [], updates: sources.updates ?? [] })
    const record: TurnRecord | null = resumed?.record ?? (heldChild ? { held: heldChild.id, file, uuid, sessionId, started, cwd, rewind, sources: kept(), handed: [], sent: false } : null)
    const save = () => {
      if (!record) return
      record.sources = kept()
      writeJson(l.turn, record)
    }
    save()
    let open = resumed ? resumed.open : true
    const endInput = () => {
      if (!open) return
      open = false
      child.stdin.end()
      live.inputClosed = true
      writeLive(l, live)
    }
    if (codex) {
      open = false
      child.stdin.end(input)
    } else if (acp) {
      open = false
      recordSent(config.dir, sessionId, uuid, entry.attachments, [], raw.via, raw.ref)
      traceHop(raw.nonce, sessionId, 'stdin', { note: `${acp.agent === 'agy' ? 'agy acp' : 'codex-acp'} started` })
    } else if (!resumed)
      void recalling.then((recalled) => {
        recordSent(config.dir, sessionId, uuid, entry.attachments, recalled, raw.via, raw.ref)
        if (!open) return
        const resuming = raw.cfContinue || raw.cutContinue
        const command = !raw.apiContinue && !resuming && isSlashCommand(entry.text)
        const added = command ? { text: undefined, goal: undefined, commit: () => {} } : addedContext(config, sessionId, recalled, cwd)
        const text = command ? entry.text.trim() : raw.cutContinue && !raw.apiContinue
          ? 'Your last turn was cut off: Claude Code was killed before it finished. Continue the unfinished request from the transcript; check what you already did first and do not repeat completed actions.'
          : raw.cfContinue && !raw.apiContinue
          ? 'Your last turn stopped because Cloudflare blocked the API call (403). Continue the unfinished request from the transcript; do not repeat completed actions.'
          : !raw.apiContinue
          ? entry.text
          : firstNotice(config.dir, account, sessionId)
            ? 'Neurath switched this turn to paid Anthropic API credits because the subscription usage limit was reached. Continue the unfinished request from the transcript, including messages received during it. Check completed work before continuing; do not repeat completed actions.'
            : 'Continue the unfinished request from the transcript; do not repeat completed actions.'
        child.stdin.write(userLine(command ? text : text + fallbackNote, raw.apiContinue || resuming ? [] : blocks, uuid, command ? undefined : withIterationNote(config.dir, sessionId, withReactionNotes(config.dir, sessionId, added.text)), added.goal))
        traceHop(raw.nonce, sessionId, 'stdin', { note: recalled.length ? `after recall (${recalled.length})` : undefined })
        added.commit()
        if (record) {
          record.sent = true
          save()
        }
      })
    const restarted = () => {
      live.startedAt = new Date().toISOString()
      writeLive(l, live)
    }
    const backgroundChanged = (count: number) => {
      live.background = count
      writeLive(l, live)
    }
    const replaying = () => !!heldChild?.replaying
    const goalChanged = () => {
      if (goalRestart || child.exitCode !== null || child.signalCode !== null) return
      goalRestart = true
      say(`${chat}: its done condition changed mid-turn; restarting the turn so its checker reads the new one`)
      if (child.pid) writeFileSync(l.stop, String(child.pid))
      child.kill('SIGTERM')
    }
    const handoff = codex || acp
      ? null
      : new Handoff(config, chat, sessionId, cwd, managed?.forkOf, ours, (line) => (open ? (child.stdin.write(line), true) : false), endInput, uuid, sources, restarted, backgroundChanged, {
          quiet: replaying,
          noHandOver: !!raw.apiFallback,
          noSlash: args.includes('--disable-slash-commands'),
          noRecall: noRecall(managed),
          handed: resumed?.record.handed,
          onHanded: (h) => {
            if (!record) return
            record.handed.push(h)
            save()
          },
          onRelayed: save,
          ...(managed?.coordinator ? { goal: taskDone(config.dir, sessionId), goalSince: live.startedAt, goalChanged } : {})
        })
    heldChild?.once('caught-up', () => handoff?.wake())
    let saving: NodeJS.Timeout | null = null
    let firstOut = false
    child.stdout.on('data', () => {
      live.lastOutputAt = new Date().toISOString()
      saving ??= setTimeout(() => {
        saving = null
        if (child.exitCode === null && child.signalCode === null) writeLive(l, live)
      }, 1000)
    })
    if (child.pid) writeFileSync(l.child, String(child.pid))
    childPid = child.pid
    if (stopAimedAt(l, basename(file), child.pid)) child.kill('SIGTERM')
    if (codex)
      streamCodexReply(
        child.stdout,
        (reply) => {
          if (!firstOut && (reply.text || reply.tools.length)) {
            firstOut = true
            traceHop(raw.nonce, sessionId, 'token', { note: reply.text ? 'text' : `tool: ${reply.tools[0]?.name ?? ''}` })
          }
          Object.assign(live, reply)
          writeLive(l, live)
        },
        (id) => new ChatRegistry(config.dir).update(sessionId, { codexSessionId: id }),
        (r) => {
          result = r
          traceHop(raw.nonce, sessionId, 'done')
        },
        cwd
      )
    else if (acp)
      driveAcp(child, acp.turn, {
        report: (fold) => {
          for (const s of fold.steps) {
            if (s.kind !== 'tool' || s.name !== 'schedule' || !s.id) continue
            const held = timers.get(s.id)
            if (!held && !s.done) {
              const timer = addNeonTimer(config.dir, sessionId, s.input)
              timers.set(s.id, { id: timer.id, note: scheduledNote(timer.due), fired: false })
            } else if (held && s.done && !held.fired) {
              dropNeonTimer(config.dir, held.id)
              held.fired = true
            }
          }
          acpSteps = fold.steps.map((s) => {
            const held = s.id ? timers.get(s.id) : undefined
            return held && !held.fired ? { ...s, output: held.note, done: true } : s
          })
          const reply = acpReply(acpSteps, cwd)
          if (!acpUserWritten && acpSteps.length) {
            try {
              appendAcpTurn({ log: sessionLog(sessionId), claudeDir: claudeHome(), sessionId, cwd, model: acp.turn.model, message: entry.text, steps: [], userUuid: uuid, at: live.startedAt })
              acpUserWritten = true
            } catch (e) {
              say(`${sessionId}: the sent message wasn’t written into the transcript at the turn’s start: ${(e as Error).message}`)
            }
          }
          if (!firstOut && (reply.text || reply.tools.length)) {
            firstOut = true
            traceHop(raw.nonce, sessionId, 'token', { note: acpSteps.at(-1)?.kind === 'thought' ? 'thinking' : reply.text ? 'text' : `tool: ${reply.tools[0]?.name ?? ''}` })
          }
          Object.assign(live, reply)
          writeLive(l, live)
        },
        session: (id) => {
          const chats = new ChatRegistry(config.dir)
          chats.update(sessionId, { acpSessions: { ...chats.get(sessionId)?.acpSessions, [acp.agent]: id } })
        },
        ...(acp.agent === 'agy' && !acpCompact ? { usage: (u: Record<string, any>) => noteNeonContext(config.dir, sessionId, u) } : {}),
        result: (r) => {
          acpResult = r
          if (acp.agent === 'agy') markGeminiTurn(config.dir)
          traceHop(raw.nonce, sessionId, 'done')
        },
        compacted: () => {
          acpAutoCompacted = neonContext(config.dir, sessionId)?.used ?? null
        },
        phase: (k, note) => traceHop(raw.nonce, sessionId, k, note ? { note } : {}),
        log: (line) => say(`${sessionId}: ${line}`)
      }, t.acpWarm?.opening)
    else
      streamReply(
        child.stdout,
        (reply) => {
          if (!firstOut && (reply.text || reply.tools.length)) {
            firstOut = true
            traceHop(raw.nonce, sessionId, 'token', { note: reply.text ? 'text' : `tool: ${reply.tools[0]?.name ?? ''}` })
          }
          Object.assign(live, reply)
          writeLive(l, live)
        },
        cwd,
        (r) => {
          result = r
          traceHop(raw.nonce, sessionId, 'done')
        },
        (msg) => {
          if (result && (msg?.type === 'assistant' || (msg?.type === 'system' && msg.subtype === 'init'))) result = null
          if (msg?.type === 'system' && msg.subtype === 'neurath_uuid') return noteTranscriptUuid(config.dir, msg.uuid, msg.transcript)
          handoff?.record(msg)
          if (replaying()) return
          try {
            if (msg.type === 'result' && typeof msg.total_cost_usd === 'number') noteTurnCost(config.dir, account, sessionId, msg.total_cost_usd, !!apiKey)
            recordUsage(config.dir, sessionId, msg)
          } catch {
          }
        }
      )
    let stderr = ''
    child.stderr.on('data', (d) => {
      stderr = (stderr + d).slice(-2000)
    })
    child.on('error', (e) => {
      open = false
      handoff?.close()
      done(`Could not start ${box ? `Claude Code on the box ${box}` : host ? `Claude Code on ${host}` : codex ? config.codexBin || 'codex' : acp ? `${acp.command} (${ACP_AGENT_NAME[acp.agent]})` : config.claudeBin}: ${e.message}`)
    })
    child.on('close', (code, signal) => {
      open = false
      childPid = child.pid ?? childPid
      handoff?.close()
      if (!codex && !acp && code !== 0 && finishedTurn(result)) {
        say(`${sessionId}: Claude Code exited with code ${code}${signal ? ` (${signal})` : ''} after its turn finished; the turn counts as done`)
        logEvent('runner.exit_after_result', { chat: sessionId, code, signal })
      }
      done(codex ? codexTurnError(code, result, stderr) : acp ? acpTurnError(acp.agent, acpResult, code, stderr) : turnError(code, result, stderr, signal))
    })
    if (heldChild && supervising()) {
      const stopWaiting = onLeaving(() => {
        if (child.exitCode !== null || child.signalCode !== null) return
        heldChild!.detach()
        handoff?.pause()
        done(DETACHED)
      })
      child.once('close', stopWaiting)
    }
  })
  if (error === DETACHED) {
    say(`${sessionId}: its turn goes on in the holder for the next supervisor`)
    return 'detached'
  }
  if (childPid && readOr(l.unstick, (s) => s.trim() === String(childPid), false)) {
    error = codex ? codexTurnError(0, result, '') : acp ? acpTurnError(acp.agent, acpResult, 0, '') : turnError(0, result, '')
    say(`${sessionId}: the queue guard ended its ${codex ? 'Codex' : acp ? ACP_AGENT_NAME[acp.agent] : 'Claude Code'}, which stayed open after the turn's last reply; the turn counts as ${error ? 'failed' : 'done'}`)
  }
  rm(l.unstick)
  if (box) await pullLogs(box).catch((e: Error) => say(`box log not mirrored: ${e.message}`))
  if (host) {
    if (mirror) clearInterval(mirror)
    while (pulling) await sleep(100)
    await bridge?.close().catch(() => undefined)
    if (error !== null || stopAimedAt(l, basename(file), childPid)) await killRemote(host, sessionId)
    try {
      const own = await hostLog()
      if (own) await pullLog(host, own)
    } catch (e) {
      say(`${host} log not mirrored: ${(e as Error).message}`)
    }
  }
  rm(l.live)
  rm(l.child)
  const stopped = stopAimedAt(l, basename(file), childPid)
  rm(l.stop)
  const release = () => {
    if (!heldChild) return
    heldChild.dispose()
    rm(l.turn)
  }
  let acpWrote = false
  if (acp && acpSteps.some((s) => s.kind === 'thought')) Object.assign(live, acpReply(acpSteps.filter((s) => s.kind !== 'thought'), cwd))
  if (acp && acpCompact && !error)
    try {
      const seen = appendAcpCompact({ log: sessionLog(sessionId), claudeDir: claudeHome(), sessionId, cwd, userUuid: uuid, at: live.startedAt, preTokens: acpPreTokens })
      const chats = new ChatRegistry(config.dir)
      chats.update(sessionId, { acpSeen: { ...chats.get(sessionId)?.acpSeen, [acp.agent]: seen }, neonSeen: seen })
      acpWrote = true
    } catch (e) {
      say(`${sessionId}: the compaction wasn’t written into the transcript: ${(e as Error).message}`)
    }
  else if (acp && acpSteps.length)
    try {
      const seen = appendAcpTurn({ log: sessionLog(sessionId), claudeDir: claudeHome(), sessionId, cwd, model: acp.turn.model, message: entry.text, steps: acpSteps, userUuid: uuid, at: live.startedAt, userWritten: acpUserWritten })
      const chats = new ChatRegistry(config.dir)
      chats.update(sessionId, { acpSeen: { ...chats.get(sessionId)?.acpSeen, [acp.agent]: seen }, ...(acp.agent === 'agy' ? { neonSeen: seen } : {}) })
      acpWrote = true
    } catch (e) {
      say(`${sessionId}: the ${ACP_AGENT_NAME[acp.agent]} turn wasn’t written into the transcript: ${(e as Error).message}`)
    }
  if (acp && acpAutoCompacted !== undefined)
    try {
      appendAcpCompact({ log: sessionLog(sessionId), claudeDir: claudeHome(), sessionId, cwd, preTokens: acpAutoCompacted, auto: true })
      say(`${sessionId}: Gemini compacted its context automatically at ${acpAutoCompacted ?? '?'} tokens`)
    } catch (e) {
      say(`${sessionId}: the automatic compaction wasn’t written into the transcript: ${(e as Error).message}`)
    }
  if (error && !stopped && !codex && !acp && !box && !raw.apiFallback && !apiKey && subscriptionExhausted(error)) {
    let enabled = false
    try { enabled = !!claudeFallbackKey(config.dir) } catch { }
    if (enabled) {
      try { enterApiMode(config.dir, account, error) } catch { }
      const log = sessionLog(sessionId)
      const recorded = log ? inTranscript(readFileSync(log, 'utf8'), uuid) : false
      writeJson(file, { ...raw, apiFallback: true, apiContinue: recorded })
      renameSync(file, join(p.queue, basename(file)))
      release()
      say(`${sessionId}: subscription limit reached; continuing once with paid API credits`)
      return 'done'
    }
  }
  if (error && !stopped && !codex && !acp && CLOUDFLARE_BLOCK.test(error)) {
    const tries = raw.cfRetries ?? 0
    if (tries < CLOUDFLARE_RETRY_MS.length) {
      const wait = CLOUDFLARE_RETRY_MS[tries]
      release()
      say(`${sessionId}: Cloudflare blocked the API call (403); retry ${tries + 1} of ${CLOUDFLARE_RETRY_MS.length} in ${waitText(wait)}`)
      logEvent('runner.cf_retry', { chat: sessionId, try: tries + 1, waitMs: wait })
      const until = Date.now() + wait
      while (Date.now() < until && !existsSync(l.stop)) await sleep(Math.min(1000, until - Date.now()))
      if (existsSync(l.stop)) {
        rm(l.stop)
        fail(config.dir, file, 'Stopped while waiting to retry after Cloudflare blocked the API call (403)', started)
        await done({ id: entry.id, outcome: 'stopped', at: new Date().toISOString() }, null)
        return 'done'
      }
      const log = sessionLog(sessionId)
      const recorded = !!raw.cfContinue || (log ? inTranscript(readFileSync(log, 'utf8'), uuid) : false)
      writeJson(file, { ...raw, cfRetries: tries + 1, ...(recorded ? { cfContinue: true } : {}) })
      requeue(config.dir, file)
      return 'done'
    }
    error = `Cloudflare blocked the API call (403 “Attention Required! | Cloudflare”) on all ${tries + 1} tries, ${CLOUDFLARE_RETRY_MS.map(waitText).join(', ')} apart. It isn’t a sign-in problem: retry the message later. Last answer: ${error.replace(/^Claude Code: Cloudflare blocked the API call \((.*)\); this isn’t a sign-in problem$/, '$1')}`
  }
  if (error && !stopped && IN_USE.test(error) && !inUseRetried.has(basename(file))) {
    inUseRetried.add(basename(file))
    say(`${sessionId} was already started; its message goes back in line to resume it`)
    requeue(config.dir, file)
    release()
    return 'done'
  }
  if (error && !stopped && !codex && !acp && !box && !host && cutMidTurn(error, result) && !raw.cutRetried) {
    const log = sessionLog(sessionId)
    const recorded = log ? inTranscript(readFileSync(log, 'utf8'), uuid) : false
    writeJson(file, { ...raw, cutRetried: true, ...(recorded ? { cutContinue: true } : {}) })
    requeue(config.dir, file)
    release()
    say(`${sessionId}: ${error} mid-turn; ${recorded ? 'it continues where it left off' : 'its message runs again'}, once`)
    logEvent('runner.cut_retry', { chat: sessionId, error: error.slice(0, 200), recorded })
    return 'done'
  }
  const ran = error === null || !error.startsWith('Could not start')
  const at = new Date().toISOString()
  if (error && !stopped) fail(config.dir, file, error, ran)
  else rm(file)
  const written = codex ? !!new ChatRegistry(config.dir).get(sessionId)?.codexSessionId : acp ? started || acpWrote : started || (ran && (error === null && !stopped ? true : sessionLog(sessionId) !== null))
  const outcome = stopped ? 'stopped' : error ? 'failed' : 'completed'
  await done({ id: entry.id, outcome, at }, stopped ? null : error, written)
  if (rewind && error === null && !stopped) {
    const chats = new ChatRegistry(config.dir)
    const now = chats.get(sessionId)?.rewinds ?? []
    if (now.at(-1)?.from === rewind.from) chats.update(sessionId, { rewinds: [...now.slice(0, -1), { ...rewind, done: true }] })
  }
  if (managed?.coordinator && !goalRestart) {
    try {
      const killed = outcome === 'failed' && /^claude exited with code (null|137|143)\b/.test(error ?? '')
      const task = killed ? readTasks(config.dir).find((t) => t.id === sessionId) : undefined
      if (!(task && task.state !== 'closed' && resumeCutTurn(config, task, 'Claude Code was stopped under it'))) {
        const update = taskEnded(config.dir, sessionId, outcome, error ?? live.text)
        const rolled = update && !update.nudge && outcome === 'completed' && !error ? rollOverAfterShip(config, sessionId, live.text) : null
        if (rolled && update?.text) update.text = update.text.replace(/\n<\/task-update>$/, `\n\n${rolled}\n</task-update>`)
        if (rolled) say(`${sessionId}: ${rolled}`)
        if (update?.nudge) enqueue(config, sessionId, update.nudge)
        if (update?.text) enqueue(config, managed.coordinator, update.text, [], undefined, undefined, { origin: update.origin, hold: update.hold })
        shareWithJarvis(config, update?.inbox ?? null)
      }
    } catch (e) {
      console.log(`${at} task update failed: ${(e as Error).message}`)
    }
  }
  if (managed?.role === 'coordinator' && outcome === 'completed' && sources.updates?.length)
    try {
      taskSeen(config.dir, sources.updates, at)
    } catch (e) {
      console.log(`${at} task seen failed: ${(e as Error).message}`)
    }
  try {
      const relays = sources.relays ?? []
      const answered = (id: string) => relays.some((r) => r.to === id) && (sources.asks ?? []).filter((a) => a === id).length <= relays.filter((r) => r.to === id).length
      const said = (error ?? live.text).trim()
      for (const u of memberEnded(config.dir, sessionId, outcome, error ?? live.text, [...sources.from].filter((id) => !answered(id)), sources.automated, [...sources.origin], sources.relayed ? [...sources.relayed] : null)) {
        if (relays.some((r) => r.to === u.to && r.text === said)) {
          say(`${sessionId}: its turn-end update to ${u.to} is the reply already relayed mid-turn; not sent again`)
          continue
        }
        enqueue(config, u.to, u.text, [], undefined, undefined, { origin: u.origin, hold: u.hold })
      }
    } catch (e) {
      console.log(`${at} orchestrator update failed: ${(e as Error).message}`)
    }
  if (sources.from.size)
    try {
      groupTurnEnded(config, sessionId, outcome, error ?? live.text, [...sources.from])
    } catch (e) {
      console.log(`${at} group reply failed: ${(e as Error).message}`)
    }
  const asked = outcome === 'completed' ? noteAsked(config.dir, sessionId, live.text, { task: !!managed?.coordinator, answeredAgents: sources.from.size > 0 && !typed, at }) : null
  const why = readyWhy({ task: !!managed?.coordinator, typed, outcome, asked: asked !== null })
  if (why && managed)
    try {
      new ChatRegistry(config.dir).update(sessionId, { ready: { at, why } })
    } catch (e) {
      console.log(`${at} ready stamp failed: ${(e as Error).message}`)
    }
  release()
  if (stopped) console.log(`${at} stopped`)
  else if (error) console.log(`${at} ${error}`)
  if (!codex && !acp && !managed?.coordinator && typed && idleSleepMs() > 0) {
    mkdirSync(l.root, { recursive: true })
    writeFileSync(l.warm, String(Math.max(warmUntil(l), Date.now() + idleSleepMs())))
  }
  return 'done'
}

async function resumeTurn(config: AgentConfig, chat: string, l: Lane, record: TurnRecord, ours: (file: string) => boolean, inUseRetried: Set<string>): Promise<'done' | 'detached'> {
  const p = paths(config.dir)
  const file = existsSync(record.file) ? record.file : join(p.working, basename(record.file))
  const attached = await HeldChild.attach(record.held, { agentDir: config.dir, bundle: runnerBundle(), onPid: (pid) => writeFileSync(l.child, String(pid)) })
  if (!attached || !record.sent) {
    if (attached) {
      await closeChild(attached.child as unknown as ChildProcessWithoutNullStreams)
      attached.child.dispose()
    }
    if (!attached && record.sent) fail(config.dir, file, PARTLY_RAN, true)
    else requeue(config.dir, file)
    rm(l.turn)
    rm(l.live)
    rm(l.child)
    return 'done'
  }
  const raw: Entry = present(file, readRaw) ?? { sessionId: record.sessionId, text: '', attachments: [] }
  const entry: QueuedMessage = present(file, readEntry) ?? { id: basename(file), text: '', attachments: [] }
  const managed = new ChatRegistry(config.dir).get(record.sessionId)
  const sources: TurnSources = { from: new Set(record.sources.from), origin: new Set(record.sources.origin), automated: record.sources.automated, asks: record.sources.asks ?? [], relays: record.sources.relays ?? [], updates: record.sources.updates ?? [] }
  return runTurn({ config, chat, l, file, raw, entry, sources, uuid: record.uuid, sessionId: record.sessionId, started: record.started, managed, codex: false, cwd: record.cwd, rewind: record.rewind, box: undefined, host: undefined, bridge: null, args: [], warm: null, recalling: Promise.resolve([]), blocks: [], input: '', fallbackNote: '', ours, inUseRetried, hold: true, resumed: { child: attached.child, open: attached.open, record } })
}

const sendHeads = new WeakMap<JarvisSend, string>()

function messageHead(t: string): string {
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim()
  if (t.length <= 4000) return norm(t).slice(0, 300)
  const p = norm(t.slice(0, 4000))
  return p.length >= 300 ? p.slice(0, 300) : norm(t).slice(0, 300)
}

const hold = (r: Recalled): Recalled => (r.passages.length ? { ...r, cwd: null, path: '', passages: [], held: r.passages.length } : r)

const resolvedAttachments = new Map<string, Attachment | null>()
function resolvedAttachment(store: AttachmentStore, ref: AttachmentRef): Attachment | null {
  if (!resolvedAttachments.has(ref.id)) {
    let a: Attachment | null = null
    try {
      a = store.resolve(ref)
    } catch {
      a = null
    }
    resolvedAttachments.set(ref.id, a)
    if (resolvedAttachments.size > 500) resolvedAttachments.delete(resolvedAttachments.keys().next().value!)
  }
  return resolvedAttachments.get(ref.id) ?? null
}

function withSent<T extends SessionItem>(items: T[], sent: SentRecord[], store?: AttachmentStore): T[] {
  const byUuid = new Map(sent.filter((r) => r.uuid).map((r) => [r.uuid!, r]))
  return items.map((i) => {
    const r = i.kind === 'message' && i.role === 'user' && i.id ? byUuid.get(i.id) : undefined
    if (!r || i.kind !== 'message') return i
    const named = !!i.attachments?.length && r.attachments.map((a) => a.id).join() === i.attachments.map((a) => a.id).join()
    const filled = !i.attachments?.length && r.attachments.length && store ? r.attachments.flatMap((a) => resolvedAttachment(store, a) ?? []) : []
    return {
      ...i,
      ...(named ? { attachments: i.attachments!.map((a, k) => ({ ...a, name: r.attachments[k].name })) } : filled.length ? { attachments: filled } : {}),
      ...(r.recalled?.length ? { recalled: r.recalled.map(hold) } : {}),
      ...(r.via ? { via: r.via } : {})
    }
  })
}

function submissionFingerprint(text: string, refs: AttachmentRef[]): string {
  return createHash('sha256')
    .update(JSON.stringify({ text: text.trim(), attachments: refs.map(({ id, name }) => [id, name]) }))
    .digest('hex')
}

interface Lock {
  pid: number
  at: number
}

const lockFile = (dir: string, id: string) => join(paths(dir).editing, `${id}.lock`)

function acquire(dir: string, id: string, held: string): boolean {
  const lock = lockFile(dir, id)
  try {
    writeFileSync(lock, JSON.stringify({ pid: process.pid, at: Date.now() } satisfies Lock), { flag: 'wx' })
  } catch {
    return false
  }
  try {
    renameSync(join(paths(dir).queue, id), held)
    return true
  } catch {
    rm(lock)
    return false
  }
}

const release = (dir: string, id: string) => rm(lockFile(dir, id))

function recoverEditing(dir: string): void {
  const p = paths(dir)
  if (!existsSync(p.editing)) return
  const names = readdirSync(p.editing)
  const abandoned = (id: string) => {
    try {
      const lock = JSON.parse(readFileSync(lockFile(dir, id), 'utf8')) as Lock
      return !alive(lock.pid) || Date.now() - lock.at > LOCK_MAX_MS
    } catch {
      return !existsSync(lockFile(dir, id))
    }
  }
  for (const name of names) {
    if (name.endsWith('.lock')) continue
    const id = name.replace(/\.(removing|tmp)$/, '')
    if (!abandoned(id)) continue
    const file = join(p.editing, name)
    if (name.endsWith('.removing') || name.endsWith('.tmp')) rm(file)
    else if (name.endsWith('.json') || name.endsWith('.txt')) requeue(dir, file)
    release(dir, id)
  }
  for (const name of names) {
    if (!name.endsWith('.lock')) continue
    const id = name.slice(0, -'.lock'.length)
    if (!names.some((n) => n !== name && n.startsWith(id)) && abandoned(id)) release(dir, id)
  }
}

const LOCK_MAX_MS = 60_000

const HANDOFF_POLL_MS = 400
const RECALL_WAIT_MS = 800

type Handed = { uuid: string; file: string; nonce?: string; from?: string; origin?: string }
type Relay = { to: string; text: string }

class Handoff {
  private handed = new Map<string, Omit<Handed, 'uuid'> & { read: boolean }>()
  private answered: string[] = []
  private pending: Set<string>
  private following = false
  private handing = false
  private inputEnded = false
  private active = new Set<string>()
  private ended = false
  private background = 0
  private running = true
  private timer: NodeJS.Timeout
  private get dir() {
    return this.config.dir
  }

  constructor(
    private config: AgentConfig,
    private chat: string,
    private sessionId: string,
    private cwd: string,
    private forkOf: string | undefined,
    private ours: (file: string) => boolean,
    private write: (line: string) => boolean,
    private end: () => void,
    private first: string,
    private sources: TurnSources,
    private restarted: () => void = () => undefined,
    private backgroundChanged: (count: number) => void = () => undefined,
    private held: { quiet?: () => boolean; noHandOver?: boolean; noSlash?: boolean; noRecall?: boolean; handed?: Handed[]; onHanded?: (h: Handed) => void; onRelayed?: () => void; goal?: string | null; goalSince?: string; goalChanged?: () => void } = {}
  ) {
    this.pending = new Set([first])
    for (const { uuid, ...h } of held.handed ?? []) {
      this.handed.set(uuid, { ...h, read: false })
      this.pending.add(uuid)
    }
    this.timer = setInterval(() => void this.step(), HANDOFF_POLL_MS)
    void this.onQueueChange()
  }

  private async onQueueChange(): Promise<void> {
    while (!this.inputEnded && !this.closed) {
      await nextWake(wakeGeneration(), HANDOFF_POLL_MS)
      if (!this.inputEnded && !this.closed) void this.step()
    }
  }

  private closed = false

  private endWhenCaughtUp = false

  wake(): void {
    if (this.endWhenCaughtUp && !this.following) this.endInput()
    else void this.step()
  }

  pause(): void {
    clearInterval(this.timer)
    this.inputEnded = true
  }

  record(msg: any): void {
    if (msg?.type === 'result' && !this.following) {
      if (this.held.quiet?.()) this.endWhenCaughtUp = true
      else this.endInput()
    }
    if (msg?.type === 'system' && (msg.subtype === 'task_notification' || msg.subtype === 'init')) this.running = true
    if (msg?.type === 'result') {
      this.relay(msg)
      this.running = false
      void this.step()
    }
    if (msg?.type === 'system' && msg.subtype === 'background_tasks_changed' && Array.isArray(msg.tasks)) {
      this.background = msg.tasks.length
      this.backgroundChanged(this.background)
      if (!this.background) void this.step()
    }
    if (msg?.type !== 'command_lifecycle' || typeof msg.command_uuid !== 'string') return
    const id: string = msg.command_uuid
    if (id === this.first) this.following = true
    const h = this.handed.get(id)
    if (h && !h.read && (msg.state === 'started' || msg.state === 'completed')) {
      h.read = true
      rm(h.file)
      const { dir } = this
      const { nonce } = h
      if (nonce)
        void withState(dir, () => {
          const s = readState(dir)
          writeState(dir, { ...s, recentNonces: [...(s.recentNonces ?? []), nonce].slice(-50) })
        })
    }
    if (msg.state === 'started') {
      this.running = true
      if (this.active.size === 0 && this.ended && !this.held.quiet?.()) this.restarted()
      this.active.add(id)
    }
    if (msg.state === 'started' && h?.from && !this.answered.includes(id)) this.answered.push(id)
    if (msg.state !== 'queued' && msg.state !== 'started') {
      this.active.delete(id)
      this.ended = true
      this.pending.delete(id)
      void this.step()
    }
  }

  private relay(msg: any): void {
    const waiting = this.answered.splice(0)
    const reply = typeof msg.result === 'string' ? msg.result.trim() : ''
    if (!waiting.length || this.held.quiet?.() || msg.is_error || !reply) return
    const asked = new Map<string, Omit<Handed, 'uuid'>[]>()
    for (const id of waiting) {
      const h = this.handed.get(id)
      if (h?.from) asked.set(h.from, [...(asked.get(h.from) ?? []), h])
    }
    for (const [from, hs] of asked)
      try {
        for (const u of memberEnded(this.dir, this.sessionId, 'completed', reply, [from], false, hs.flatMap((h) => (h.origin ? [h.origin] : [])), null, true)) {
          enqueue(this.config, u.to, u.text, [], undefined, undefined, { origin: u.origin, hold: u.hold })
          this.sources.relays = [...(this.sources.relays ?? []), ...hs.map(() => ({ to: u.to, text: reply }))]
          say(`${this.chat}: relayed its reply to ${hs.length} handed-in message(s) to ${u.to} before its turn ended`)
        }
      } catch (e) {
        say(`${this.chat}: reply relay to ${from} failed: ${(e as Error).message}`)
      }
    this.held.onRelayed?.()
  }

  close(): void {
    clearInterval(this.timer)
    this.closed = true
    for (const h of this.handed.values()) if (!h.read) requeue(this.dir, h.file)
  }

  private endInput(): void {
    this.inputEnded = true
    this.end()
  }

  private async step(): Promise<void> {
    if (!this.following || this.handing || this.inputEnded || this.held.quiet?.()) return
    this.handing = true
    const before = this.pending.size
    try {
      await this.handOver()
    } catch (e) {
      say(`hand-over failed: ${(e as Error).message}`)
    } finally {
      this.handing = false
    }
    if (this.pending.size > before) return this.step()
    if (this.pending.size === 0 && this.background === 0 && !this.running) this.endInput()
  }

  private async handOver(): Promise<void> {
    if (this.held.noHandOver) return
    const p = paths(this.dir)
    const next = nextUnsent(p, this.ours)
    if (!next || next.startsWith(p.editing)) return
    if (this.held.noSlash && isSlashCommand(textOf(next))) return
    if (this.held.goalChanged && (taskDone(this.dir, this.sessionId) !== (this.held.goal ?? null) || (!!this.held.goalSince && goalChangedSince(this.dir, this.sessionId, this.held.goalSince)))) return this.held.goalChanged()
    const file = join(p.working, basename(next))
    try {
      renameSync(next, file)
    } catch {
      return
    }
    const raw = readRaw(file)
    const entry = readEntry(file)
    noteSource(this.sources, raw)
    const uuid = randomUUID()
    let recalled: Recalled[] = []
    if (typedByOwner(raw) && !this.held.noRecall) try {
      recalled = await Promise.race([
        recallFor(entry.text, this.cwd, [this.sessionId, ...(this.forkOf ? [this.forkOf] : []), ...recalledIds(readSent(this.dir), this.sessionId)]),
        sleep(RECALL_WAIT_MS).then(() => {
          throw new Error(`no answer in ${RECALL_WAIT_MS / 1000} s`)
        })
      ])
    } catch (e) {
      say(`recall failed: ${(e as Error).message}`)
    }
    let line: string
    const command = isSlashCommand(entry.text)
    const added = command ? { text: undefined, goal: undefined, commit: () => {} } : addedContext(this.config, this.sessionId, recalled, this.cwd)
    try {
      line = userLine(entry.text, new AttachmentStore(p.attachments).blocks(entry.attachments), uuid, command ? undefined : withIterationNote(this.dir, this.sessionId, withReactionNotes(this.dir, this.sessionId, added.text)), added.goal)
    } catch (e) {
      fail(this.dir, file, `Not sent: ${(e as Error).message}`, false)
      return
    }
    const nonce = raw.nonce ? `${raw.nonce}:${raw.fingerprint}` : undefined
    const who = { ...(raw.from ? { from: raw.from } : {}), ...(raw.origin ? { origin: raw.origin } : {}) }
    this.handed.set(uuid, { file, ...(nonce ? { nonce } : {}), ...who, read: false })
    this.pending.add(uuid)
    if (!this.write(line)) {
      this.inputEnded = true
      this.handed.delete(uuid)
      this.pending.delete(uuid)
      requeue(this.dir, file)
      return
    }
    traceHop(raw.nonce, this.sessionId, 'stdin', { note: 'into the running turn' })
    added.commit()
    this.held.onHanded?.({ uuid, file, ...(nonce ? { nonce } : {}), ...who })
    recordSent(this.dir, this.sessionId, uuid, entry.attachments, recalled, raw.via, raw.ref)
    say(`handed to the running turn in ${this.chat}: ${entry.text.slice(0, 80)}`)
  }
}

type TurnSources = { from: Set<string>; origin: Set<string>; automated: boolean; relayed?: Set<string> | null; asks?: string[]; relays?: Relay[]; updates?: string[] }

const TASK_UPDATE_OF = /^\s*<task-update task="([\w-]+)"/

const STAND_IN = /^(?:sending|held)-(.+)$/

const CHAT_UPDATE_FROM =/^\s*<chat-update [^>]*\bid="([\w-]+)"/

function noteSource(s: TurnSources, raw: { from?: string; origin?: string; text?: string; batch?: { from?: string; origin?: string; text?: string }[] }, first = false): TurnSources {
  if (raw.batch?.length) {
    raw.batch.forEach((b, i) => noteSource(s, b, first && i === 0))
    return s
  }
  if (raw.from) {
    s.from.add(raw.from)
    s.asks = [...(s.asks ?? []), raw.from]
  }
  if (raw.origin) s.origin.add(raw.origin)
  if (/^\s*<(task-update|venture-alert)[\s>]/.test(raw.text ?? '')) s.automated = true
  const update = TASK_UPDATE_OF.exec(raw.text ?? '')?.[1]
  if (update && !s.updates?.includes(update)) s.updates = [...(s.updates ?? []), update]
  const relay = CHAT_UPDATE_FROM.exec(raw.text ?? '')?.[1]
  s.relayed = relay && (first || s.relayed) ? new Set([...(s.relayed ?? []), relay]) : null
  return s
}

async function withState(dir: string, fn: () => void): Promise<void> {
  const lock = join(dir, 'state.lock')
  for (let i = 0; i < 100; i++) {
    try {
      writeFileSync(lock, String(process.pid), { flag: 'wx' })
      break
    } catch {
      await sleep(20)
    }
  }
  try {
    fn()
  } finally {
    rm(lock)
  }
}

function finish(dir: string, sessionId: string, started: boolean, nonce: string | undefined, lastRun: Omit<LastRun, 'sessionId'>, error: string | null): Promise<void> {
  return withState(dir, () => {
    const current = readState(dir)
    const recentNonces = nonce ? [...(current.recentNonces ?? []), nonce].slice(-50) : current.recentNonces
    const open = current.sessionId ?? sessionId
    const startedSessions = started ? startedList(current, sessionId) : startedList(current)
    writeState(dir, {
      ...current,
      sessionId: open,
      started: startedSessions.includes(open),
      startedSessions,
      error,
      errorSession: sessionId,
      lastRun: { ...lastRun, sessionId },
      recentNonces
    })
  })
}

function claudeSession(id: string, take: (o: any) => boolean): any {
  const dir = join(claudeHome(), 'sessions')
  let names: string[]
  try {
    names = readdirSync(dir).filter((n) => /^\d+\.json$/.test(n))
  } catch {
    return null
  }
  for (const name of names) {
    try {
      const o = JSON.parse(readFileSync(join(dir, name), 'utf8'))
      if (o?.sessionId === id && typeof o.pid === 'number' && take(o)) return o
    } catch {
    }
  }
  return null
}

function descendsFrom(pid: number, ancestor: number | undefined): boolean {
  if (!ancestor) return false
  let at = pid
  for (let i = 0; i < 8 && at > 1; i++) {
    try {
      at = Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(at)], { encoding: 'utf8', timeout: 5000 }).trim())
    } catch {
      return false
    }
    if (at === ancestor) return true
  }
  return false
}

const viaSdk = (o: { entrypoint: string | null }) => /^sdk-/.test(o.entrypoint ?? '')

const ownedBy = (o: { pid: number; entrypoint: string | null } | null, child: number | undefined): boolean => !!o && (o.pid === child || (viaSdk(o) && descendsFrom(o.pid, child)))

function liveOwner(id: string): { pid: number; entrypoint: string | null; status: string | null } | null {
  const o = claudeSession(id, (o) => o.kind === 'interactive' && process.kill(o.pid, 0))
  return o && { pid: o.pid, entrypoint: typeof o.entrypoint === 'string' ? o.entrypoint : null, status: typeof o.status === 'string' ? o.status : null }
}

export const claudeHome = () => process.env.HARNESS_CLAUDE_DIR || process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')

const TAKE_OVER_POLL_MS = Number(process.env.HARNESS_TAKE_OVER_POLL_MS) || 2000
const IN_USE = /Session ID \S+ is already in use/
const HOST_PULL_MS = 4000
const TAKE_OVER_WAIT_MS = 6 * 60 * 60_000

export function sessionLog(id: string, claudeDir = claudeHome()): string | null {
  const projects = join(claudeDir, 'projects')
  try {
    const d = readdirSync(projects).find((d) => existsSync(join(projects, d, `${id}.jsonl`)))
    if (d) return join(projects, d, `${id}.jsonl`)
  } catch {
  }
  return claudeDir === claudeHome() ? (boxLog(id)?.path ?? null) : null
}

function stopAimedAt(l: Lane, entry: string, pid?: number): boolean {
  const target = readOr<string | null>(l.stop, (s) => s.trim(), null)
  return target === '' || target === entry || (pid !== undefined && target === String(pid))
}

const TASKPOLICY = '/usr/sbin/taskpolicy'

export function atAgentPriority([command, argv]: [string, string[]], chat?: { role?: string; scope?: string } | null): [string, string[]] {
  if (process.platform !== 'darwin' || chat?.role === 'coordinator' || chat?.scope || !existsSync(TASKPOLICY)) return [command, argv]
  if (readAppSettings().agentPriority === 'normal') return [command, argv]
  return [TASKPOLICY, ['-c', 'utility', command, ...argv]]
}

const COHOST_CLIENT = join(homedir(), '.neurath', 'cohost', 'claude-shared')
export function claudeBinFor(config: AgentConfig, managed: { runtime?: 'shared'; provider?: string } | undefined | null): string {
  if (managed?.runtime !== 'shared' || managed.provider === 'codex' || !readAppSettings().sharedRuntime || !existsSync(COHOST_CLIENT)) return config.claudeBin
  return COHOST_CLIENT
}

const COHOST_SOCKET = join(homedir(), '.neurath', 'cohost', 'cohost.sock')
export function keepCohost(config: AgentConfig): void {
  if (!existsSync(COHOST_CLIENT)) return
  const wanted = readAppSettings().sharedRuntime && new ChatRegistry(config.dir).read().some((c) => c.runtime === 'shared' && !c.archived)
  const up = existsSync(COHOST_SOCKET)
  if (wanted === up) return
  const child = spawn(COHOST_CLIENT, [wanted ? '--cohost-warm' : '--cohost-stop'], { detached: true, stdio: 'ignore' })
  child.on('error', () => undefined)
  child.unref()
}

export function nativeCommand(bin: string, args: string[]): [string, string[]] {
  if (process.platform !== 'darwin' || process.arch !== 'arm64' || !existsSync('/usr/bin/arch')) return [bin, args]
  const found = bin.includes('/') ? (existsSync(bin) ? bin : null) : (process.env.PATH ?? '').split(':').map((d) => join(d, bin)).find((f) => existsSync(f))
  return found ? ['/usr/bin/arch', ['-arm64', '-x86_64', found, ...args]] : [bin, args]
}

const COMMANDS_FRESH_MS = 10 * 60_000
const MEASURE_EVERY_MS = 30_000

const TITLE_MAX = 200
const WINDOWLESS = process.env.HARNESS_AWAY === '1'

interface TurnResult {
  subtype?: string
  is_error?: boolean
  said?: string
}

const SIGNED_OUT = /failed to authenticate|oauth|not logged in|please run \/login|invalid api key|authentication_error/i
const CLOUDFLARE_BLOCK = /\b403\b[^\n]*(attention required|cloudflare)|cloudflare[^\n]*\b403\b/i
const CLOUDFLARE_RETRY_MS = (process.env.HARNESS_CF_RETRY_MS || '10000,30000,90000').split(',').map(Number).filter((n) => Number.isFinite(n) && n >= 0)
const waitText = (ms: number) => (ms >= 60_000 ? `${Math.round(ms / 6_000) / 10} min` : `${Math.round(ms / 100) / 10} s`)

function finishedTurn(result: TurnResult | null): boolean {
  return !!result && !result.is_error && (!result.subtype || result.subtype === 'success')
}

const KILLED = /^claude exited with code (null|137|143)\b/

function cutMidTurn(error: string, result: TurnResult | null): boolean {
  return !result && KILLED.test(error)
}

function turnError(code: number | null, result: TurnResult | null, stderr: string, signal: NodeJS.Signals | null = null): string | null {
  const last = stderr.trim().split('\n').at(-1)
  const said = result?.is_error ? result.said?.trim().split('\n')[0].slice(0, 300) : undefined
  if (said && CLOUDFLARE_BLOCK.test(said)) return `Claude Code: Cloudflare blocked the API call (${said}); this isn’t a sign-in problem`
  if (said) return SIGNED_OUT.test(said) ? `Claude Code isn’t signed in (${said}). Run “claude auth login” in a terminal, then retry` : `Claude Code: ${said}`
  if (finishedTurn(result)) return null
  if (code !== 0 && last && CLOUDFLARE_BLOCK.test(last)) return `Claude Code: Cloudflare blocked the API call (${last.slice(0, 300)}); this isn’t a sign-in problem`
  if (code !== 0) return `claude exited with code ${code}${signal ? ` (${signal})` : ''}${last ? `: ${last}` : ''}`
  if (!result) return `Claude Code exited without finishing the turn${last ? `: ${last}` : ''}`
  if (result.is_error || (result.subtype && result.subtype !== 'success')) return `Claude Code ended the turn with ${result.subtype ?? 'an error'}`
  return null
}

const noRecall = (managed: ManagedChat | undefined | null): boolean => managed?.role === 'coordinator' || managed?.scope === 'jarvis'

function addedContext(config: AgentConfig, chat: string, recalled: Recalled[], cwd: string): { text: string | undefined; goal: string | undefined; commit: () => void } {
  const sending = goalToSend(config.dir, chat)
  const goal = sending.goal
  let state: ReturnType<typeof stateBlock> = null
  try {
    const parts = coordinatorState(config, chat)
    state = parts && stateBlock(config.dir, chat, parts)
  } catch (e) {
    say(`state not added: ${(e as Error).message}`)
  }
  const text = [state?.text, recalled.length ? pastSessionsBlock(recalled, cwd) : undefined].filter(Boolean).join('\n\n') || undefined
  return {
    text,
    goal,
    commit: () => {
      state?.commit()
      sending.commit()
    }
  }
}

function textOf(file: string): string {
  try {
    return readEntry(file).text
  } catch {
    return ''
  }
}

export function withSlashCommands(args: string[], text: string, attachments: number): string[] {
  return isSlashCommand(text) && !attachments ? args.filter((a) => a !== '--disable-slash-commands') : args
}

export const isSlashCommand = (text: string): boolean => /^\/[A-Za-z][\w:-]*(\s|$)/.test(text.trim())

function userLine(text: string, blocks: unknown[], uuid?: string, recalled?: string, goal?: string): string {
  if (isSlashCommand(text) && !blocks.length) return `${JSON.stringify({ type: 'user', ...(uuid ? { uuid } : {}), message: { role: 'user', content: text.trim() } })}\n`
  const content = [...(goal ? [{ type: 'text', text: goal }] : []), ...(text ? [{ type: 'text', text }] : []), ...(recalled ? [{ type: 'text', text: recalled }] : []), ...blocks]
  return `${JSON.stringify({ type: 'user', ...(uuid ? { uuid } : {}), message: { role: 'user', content } })}\n`
}

function rm(file: string): void {
  try {
    unlinkSync(file)
  } catch {
  }
}

function requeue(dir: string, file: string): void {
  try {
    renameSync(file, join(paths(dir).queue, basename(file)))
  } catch {
  }
}

const WRITE_EVERY_MS = 100
const LIVE_TOOLS = 20

function streamReply(
  out: NodeJS.ReadableStream,
  report: (reply: LiveReply) => void,
  cwd: string | null = null,
  onResult: (result: TurnResult) => void = () => undefined,
  onRecord: (msg: any) => void = () => undefined
): void {
  let text = ''
  let tools: ToolItem[] = []
  let textAfter = 0
  let dirty = false
  let timer: NodeJS.Timeout | null = null
  let refusal: string | undefined
  const partial = new Map<number, { tool: ToolItem; json: string }>()
  const flush = () => {
    timer = null
    if (!dirty) return
    dirty = false
    report({ text, tools: tools.map((t) => ({ ...t })), textAfter })
  }
  const changed = () => {
    dirty = true
    timer ??= setTimeout(flush, WRITE_EVERY_MS)
  }
  const now = () => new Date().toISOString()
  const upsert = (block: { id?: string; name: string; input?: unknown }) => {
    const i = tools.findIndex((t) => t.id === block.id)
    const tool = claudeTool(block, i >= 0 ? tools[i].time : now(), cwd)
    if (i >= 0) tools[i] = { ...tool, status: tools[i].status, output: tools[i].output, ended: tools[i].ended }
    else tools = [...tools, tool].slice(-LIVE_TOOLS)
    return tool
  }
  createInterface({ input: out })
    .on('line', (line) => {
      let msg: any
      try {
        msg = JSON.parse(line)
      } catch {
        return
      }
      if (msg.type !== 'stream_event') onRecord(msg)
      if (msg.type === 'stream_event' && msg.event) {
        const e = msg.event
        if (e.type === 'message_start') {
          text = ''
          textAfter = tools.length
        } else if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') text += e.delta.text ?? ''
        else if (e.type === 'content_block_start' && e.content_block?.type === 'tool_use') {
          const tool = upsert({ id: e.content_block.id, name: e.content_block.name })
          const i = tools.findIndex((t) => t.id === tool.id)
          if (i >= 0) tools[i] = { ...tools[i], writing: 0 }
          partial.set(e.index, { tool, json: '' })
        } else if (e.type === 'content_block_delta' && e.delta?.type === 'input_json_delta') {
          const p = partial.get(e.index)
          if (!p) return
          p.json += e.delta.partial_json ?? ''
          const i = tools.findIndex((t) => t.id === p.tool.id)
          if (i < 0) return
          tools[i] = { ...tools[i], writing: p.json.length }
        } else if (e.type === 'content_block_stop' && partial.has(e.index)) {
          const p = partial.get(e.index)!
          partial.delete(e.index)
          try {
            upsert({ id: p.tool.id, name: p.tool.name, input: JSON.parse(p.json || '{}') })
          } catch {
            return
          }
        } else return
        changed()
      } else if (msg.type === 'assistant') {
        for (const b of msg.message?.content ?? []) if (b?.type === 'tool_use') upsert(b)
        if (msg.message?.model === '<synthetic>') {
          refusal = (msg.message.content ?? []).map((b: any) => (b?.type === 'text' ? b.text : '')).join('') || refusal
          if (refusal) onResult({ subtype: 'error', is_error: true, said: refusal })
        }
        changed()
      } else if (msg.type === 'user') {
        for (const b of Array.isArray(msg.message?.content) ? msg.message.content : []) {
          const tool = b?.type === 'tool_result' && tools.find((t) => t.id === b.tool_use_id)
          if (tool) settleClaudeTool(tool, b, now(), msg.tool_use_result)
        }
        changed()
      } else if (msg.type === 'result') {
        onResult({ subtype: msg.subtype, is_error: msg.is_error, said: msg.is_error ? (typeof msg.result === 'string' && msg.result.trim()) || refusal : undefined })
      }
    })
    .on('close', () => {
      if (timer) clearTimeout(timer)
      flush()
    })
}

export function chatWorking(dir: string, chat: string): boolean {
  return busyRunner(lane(dir, chat)) !== null
}

export function turnOrigin(dir: string, chat: string): string | null {
  const live = readLive(lane(dir, chat))
  if (!live?.message) return null
  try {
    return readRaw(join(paths(dir).working, live.message)).origin ?? null
  } catch {
    return null
  }
}

const IDLE_TURN_MS = Number(process.env.HARNESS_IDLE_TURN_MS) || 3 * 60_000
const ORPHAN_TASK_MS = Number(process.env.HARNESS_ORPHAN_TASK_MS) || 2 * 60_000
const HOST_PREP_MS = 3 * 60_000

function deadline<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  return Promise.race([p, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(what)), ms)))]).finally(() => clearTimeout(timer))
}

function tailLines(path: string): string[] {
  try {
    const fd = openSync(path, 'r')
    try {
      const size = statSync(path).size
      const len = Math.min(size, 512 * 1024)
      const buf = Buffer.alloc(len)
      readSync(fd, buf, 0, len, size - len)
      return buf.toString('utf8').split('\n')
    } finally {
      closeSync(fd)
    }
  } catch {
    return []
  }
}

function backgroundRunning(path: string, since: string): boolean {
  const started = new Set<string>()
  const done = new Set<string>()
  for (const line of tailLines(path)) {
    const at = /"timestamp":"([^"]+)"/.exec(line)?.[1]
    if (at && at < since) continue
    for (const m of line.matchAll(/running in background with ID: (\w+)/g)) started.add(m[1])
    for (const m of line.matchAll(/<task-id>(\w+)<\/task-id>/g)) done.add(m[1])
  }
  return [...started].some((id) => !done.has(id))
}

function lastReply(path: string): string {
  try {
    const lines = tailLines(path)
    for (let i = lines.length - 1; i >= 0; i--) {
      let o: any
      try {
        o = JSON.parse(lines[i])
      } catch {
        continue
      }
      if (o?.type !== 'assistant' || o.isSidechain) continue
      const said = (Array.isArray(o.message?.content) ? o.message.content : []).map((b: any) => (b?.type === 'text' ? b.text : '')).join('').trim()
      if (said) return said
    }
  } catch {
  }
  return ''
}

const note = (dir: string, line: string) => {
  try {
    appendFileSync(paths(dir).log, `${new Date().toISOString()} ${line}\n`)
  } catch {
  }
}

let reaping = false

function reapStrayRunners(config: AgentConfig): void {
  if (reaping) return
  reaping = true
  execFile('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8', timeout: 10_000, maxBuffer: 16 << 20 }, (err, out) => {
    reaping = false
    if (err) return
    try {
      reapFrom(config, out)
    } catch (e) {
      note(config.dir, `stray runner sweep failed: ${(e as Error).message}`)
    }
  })
}

function reapFrom(config: AgentConfig, out: string): void {
  const procs = out.split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), cmd: m[3] }] : []
  })
  const registry = new ChatRegistry(config.dir)
  for (const p of procs) {
    const m = /\s(\S+)\s--agent-runner\s(\S+)/.exec(p.cmd)
    if (!m || p.pid === process.pid) continue
    const [, entry, chat] = m
    const home = registry.get(chat)?.home
    if (!home && (ownRunnerEntry(entry) || !idleRunner(lane(config.dir, chat), p.pid))) continue
    const tree = [p.pid]
    for (let i = 0; i < tree.length; i++) for (const q of procs) if (q.ppid === tree[i]) tree.push(q.pid)
    for (const pid of tree.reverse()) term(pid)
    note(config.dir, home ? `stopped a runner for ${chat}, which lives on ${home} (${entry})` : `stopped ${chat}'s idle runner from another bundle (${entry})`)
  }
}

function toRelay(config: AgentConfig, file: string, raw: Entry, chat: string, home: string): void {
  const store = new AttachmentStore(paths(config.dir).attachments)
  const atts = raw.attachments ?? []
  relayOut(config.dir, { kind: 'enqueue', chat, text: (raw.text ?? '').trim(), attachments: atts, files: atts.map((a) => store.bytes(a.id)?.toString('base64') ?? ''), ...(raw.from ? { from: raw.from } : {}), also: { origin: raw.origin ?? null, via: raw.via, ref: raw.ref } })
  rm(file)
  say(`${chat} lives on ${home}: its message went to the relay`)
}

const holdFile = (dir: string) => join(dir, 'home-hold.pid')
const HOLD_MARK = 'neurath-home-hold'

function holder(dir: string): number | null {
  try {
    const pid = Number(readFileSync(holdFile(dir), 'utf8'))
    if (pid && execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).includes(HOLD_MARK)) return pid
  } catch {
  }
  try {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)', HOLD_MARK], { detached: true, stdio: 'ignore', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
    child.unref()
    if (!child.pid) return null
    writeFileSync(holdFile(dir), String(child.pid))
    return child.pid
  } catch {
    return null
  }
}

function holdLanes(config: AgentConfig): void {
  const { dir } = config
  const chats = new ChatRegistry(dir).read()
  const homed = new Map(chats.flatMap((c) => (c.home ? [[c.id, c.home] as const] : [])))
  const pid = homed.size ? holder(dir) : null
  const held = readNumber(holdFile(dir))
  for (const c of chats) {
    const l = lane(dir, c.id)
    const named = readNumber(l.pid)
    if (c.home && pid) {
      if (named === pid || (named && alive(named))) continue
      withLane(l, () => {
        writeFileSync(l.pid, String(pid))
        writeFileSync(l.idle, String(pid))
      })
    } else if (!c.home && named && named === held) {
      withLane(l, () => {
        rm(l.pid)
        rm(l.idle)
      })
    }
  }
  for (const f of entries(paths(dir).queue)) {
    const raw = present(f, readRaw)
    const home = raw?.sessionId ? homed.get(raw.sessionId) : undefined
    if (raw && home) toRelay(config, f, raw, raw.sessionId!, home)
  }
}

const CUT_RESUME = '<from-neurath>\nYour last turn was cut off: '

function resumeCutTurn(config: AgentConfig, t: Task, why: string): boolean {
  const l = lane(config.dir, t.id)
  const asked = Math.max(Date.parse(t.createdAt), ...(t.steers ?? []).map((s) => Date.parse(s.at)).filter(Number.isFinite))
  if (readOr(l.cutResumed, (s) => Date.parse(s) || 0, 0) >= asked) return false
  try {
    mkdirSync(l.root, { recursive: true })
    writeFileSync(l.cutResumed, new Date().toISOString())
    enqueue(config, t.id, `${CUT_RESUME}${why}. Go on where you left off. First check what you already did (git status, the files, your work log) so nothing runs twice.\n</from-neurath>`)
  } catch (e) {
    note(config.dir, `${t.id}: its cut-off turn couldn't be resumed: ${(e as Error).message}`)
    return false
  }
  note(config.dir, `${t.id}: its turn was cut off (${why}); resumed it by itself, once`)
  logEvent('task', { task: t.id, event: 'resume_cut', from: t.state, to: t.state, cause: why.slice(0, 200), actor: 'sweep' })
  return true
}

function restartLane(config: AgentConfig, chat: string, after: () => void = () => undefined): boolean {
  const { dir } = config
  const l = lane(dir, chat)
  const pid = runnerPid(l)
  if (!pid) return false
  if (isSupervisor(pid)) {
    term(pid)
    say(`restarted the shared runner (pid ${pid}) for ${chat}; its turns go on in the holder`)
    return true
  }
  let kids: number[] = []
  try {
    kids = execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }).split('\n').map(Number).filter((n) => n > 1)
  } catch {
  }
  for (const k of [...kids, pid]) term(k)
  const began = readLive(l)?.message
  rm(l.live)
  rm(l.child)
  rm(l.idle)
  say(`restarted the runner of ${chat} (pid ${pid}${kids.length ? `, and ${kids.join(', ')}` : ''})`)
  setTimeout(() => {
    for (const f of entries(paths(dir).working)) {
      if ((present(f, readRaw)?.sessionId ?? readState(dir).sessionId) !== chat || runnerPid(l)) continue
      if (basename(f) === began) fail(dir, f, PARTLY_RAN, true)
      else requeueUnstarted(dir, f, l)
    }
    if (!runnerPid(l) && nextUnsent(paths(dir), (f) => present(f, readRaw)?.sessionId === chat)) ensureRunnerFor(config, chat)
    after()
  }, 1500)
  return true
}

const STUCK_QUEUE_MS = Number(process.env.HARNESS_STUCK_QUEUE_MS) || 30_000

function unstickQueues(config: AgentConfig, registry: ChatRegistry, now: number): void {
  const { dir } = config
  const queued = entries(paths(dir).queue)
  if (!queued.length) return
  const waiting = new Map<string, { since: number; count: number }>()
  for (const f of queued) {
    const chat = present(f, readRaw)?.sessionId
    let since: number
    try {
      since = statSync(f).ctimeMs
    } catch {
      continue
    }
    if (!chat) continue
    const w = waiting.get(chat)
    waiting.set(chat, { since: Math.min(w?.since ?? since, since), count: (w?.count ?? 0) + 1 })
  }
  for (const [chat, { since, count }] of waiting) {
    const secs = Math.round((now - since) / 1000)
    if (now - since < STUCK_QUEUE_MS || registry.get(chat)?.home) continue
    const l = lane(dir, chat)
    const pid = runnerPid(l)
    const tell = (what: string) => {
      note(dir, `queue guard: ${chat} had ${count} queued for ${secs} s ${what}`)
      logEvent('runner.unstick', { chat, queued: count, waited: secs, what })
    }
    if (!pid) {
      ensureRunnerFor(config, chat)
      tell('and no runner; started one')
    } else if (isSupervisor(pid)) continue
    else if (idleRunner(l, pid)) {
      tell(`while its runner (pid ${pid}) sat idle; restarted it`)
      restartLane(config, chat)
    } else {
      const live = readLive(l)
      const child = childPid(l)
      if (!live?.inputClosed || !child || !alive(child)) continue
      const asked = statSync(l.unstick, { throwIfNoEntry: false })
      if (asked && now - asked.mtimeMs < STUCK_QUEUE_MS) continue
      try {
        writeFileSync(l.unstick, String(child))
        process.kill(child, asked ? 'SIGKILL' : 'SIGTERM')
      } catch {
        continue
      }
      tell(`while its Claude Code (pid ${child}) stayed open after the turn's input closed; ended it so the runner takes the next message`)
    }
  }
}

export function sweepTurns(config: AgentConfig): void {
  const { dir } = config
  reapStrayRunners(config)
  holdLanes(config)
  keepCohost(config)
  if (runnerPid(lane(dir, null))) return
  if (isRunnerBundle(runnerBundle()) && !supervisorPid(dir) && laneChats(dir).some((chat) => heldTurnRunning(dir, lane(dir, chat)))) ensureSupervisor(dir, runnerBundle(), runnerEnv(config))
  const now = Date.now()
  const registry = new ChatRegistry(dir)
  unstickQueues(config, registry, now)
  let lanes: string[] = []
  try {
    lanes = readdirSync(join(dir, 'lanes'))
  } catch {
  }
  for (const chat of lanes) {
    const l = lane(dir, chat)
    const live = readLive(l)
    const pid = childPid(l)
    if (!live || !pid || !runnerPid(l) || !alive(pid) || existsSync(l.stop)) continue
    const sessionId = live.sessionId ?? chat
    const managed = registry.get(sessionId)
    if (managed?.box || managed?.host || managed?.home || managed?.cloud || managed?.provider === 'codex') continue
    const since = Date.parse(live.lastOutputAt ?? live.startedAt ?? '')
    const log = sessionLog(sessionId)
    if (!log || !(now - since >= IDLE_TURN_MS) || midTurn(log)) continue
    if ((live.background ?? 0) > 0 || (live.background === undefined && backgroundRunning(log, live.startedAt ?? ''))) continue
    try {
      process.kill(pid, 'SIGINT')
      note(dir, `ended the idle turn in ${sessionId}: Claude Code finished it ${Math.round((now - since) / 60_000)} min ago and kept waiting`)
    } catch {
    }
  }
  const p = paths(dir)
  const waiting = new Set(
    [...entries(p.queue), ...entries(p.working), ...entries(p.editing)].flatMap((f) => {
      const id = present(f, readRaw)?.sessionId
      return id ? [id] : []
    })
  )
  for (const t of readTasks(dir)) {
    if (t.state !== 'running' || now - Date.parse(t.updatedAt) < ORPHAN_TASK_MS || waiting.has(t.id) || runnerPid(lane(dir, t.id)) || registry.get(t.id)?.home || registry.get(t.id)?.cloud) continue
    const log = sessionLog(t.id)
    const cut = !log || midTurn(log)
    if (cut && resumeCutTurn(config, t, 'its runner stopped before the turn ended')) continue
    const said = log ? lastReply(log) : ''
    const text = cut ? `(Neurath’s runner stopped before this turn ended; delivered late.)${said ? `\n\nIts last words:\n${said}` : ''}` : said
    try {
      const update = taskEnded(dir, t.id, cut ? 'failed' : 'completed', text, 'sweep')
      if (update?.text) enqueue(config, t.coordinator, update.text, [], undefined, undefined, { origin: update.origin, hold: update.hold })
      shareWithJarvis(config, update?.inbox ?? null)
      note(dir, `delivered ${t.id}'s unreported turn to its coordinator late`)
    } catch (e) {
      note(dir, `late task update failed: ${(e as Error).message}`)
    }
  }
}

export function restartDigest(config: AgentConfig, bootAt: number, running: string[], send: typeof enqueue = enqueue): { to: string; text: string; ids: string[] }[] {
  const { dir } = config
  const registry = new ChatRegistry(dir)
  const tasks = readTasks(dir)
  const out = restartDigests({
    bootAt,
    running,
    tasks,
    cutResumedAt: (id) => readOr(lane(dir, id).cutResumed, (s) => Date.parse(s) || 0, 0),
    name: (id) => registry.get(id)?.agentName ?? null,
    parentClosed: (id) => !registry.get(id) || !!registry.get(id)?.archived || tasks.some((t) => t.id === id && t.state === 'closed')
  })
  for (const d of out) {
    send(config, d.to, d.text, [], undefined, undefined, { hold: 'digest' })
    note(dir, `restart digest to ${d.to}: ${d.ids.length} cut task(s)`)
    logEvent('restart.digest', { chat: d.to, count: d.ids.length })
  }
  return out
}
