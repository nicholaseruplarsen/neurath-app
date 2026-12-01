import { approxBytes, booted, countCall, traceEnabled, traced, traceHost } from './tracer'
import { listTraces, nonceSpans, sendSummaries, sendWaterfall, topSpans, traceSpans, traceStats, turnAfter, ingestWindowSpans } from './trace-query'
import { TurnIngest } from './trace-turns'
import { shipChatOf } from './task-rollover'
import { RunIngest } from './trace-runs'
import { SPAN_KINDS, type Span, type SpanAttrs, type SpanKind, type TraceQuery, type TraceStats, type TraceSummary, type TraceTopQuery, type TraceTopRow } from '../shared/trace'
import type { SendTrace } from '../shared/send-trace'
import { keepNewest, swrCache } from '../shared/swr'
import { tierOf } from '../shared/control'
import { FRESH_ARG, VIEW_CACHE_MAX, cachesView, invalidatesViews, settled, viewKey, viewStep, wantsFresh } from '../shared/view-cache'
import { Dictation } from './dictation'
import { createOrchestrator, type NewOrchestrator } from './made-orchestrators'
import { newCompany } from './company'
import { startPhoneSync } from './phone-sync'
import { memorySync, type MemSyncRequest } from './memory-sync'
import { runningCalls } from './running-calls'
import { statKey } from './json-cache'
import type { AgentStatus, ChatProvider, ChatSummary, LiveReply } from '../shared/agent'
import type { AppSettings } from '../shared/settings'
import { LIVE_WAIT_MAX_MS, LiveWaits, type LiveAnswer } from './live-wait'
import { systemTextFlags, textInputPrefs } from './text-input'
import { appSettingsError, nativeFlagsLive, readAppSettings, syncNativeFlags, writeAppSettings } from './app-settings'
import { apiCreditsView, claudeBillingView, setClaudeBilling, type ApiCreditsView } from './claude-billing'
import { restartPreview, startDevPreview, windowBackend } from './branch-preview'
import { windowHealth, windowRecover, windowTrip } from './window-recover'
import type { LoopTrip } from '../shared/loop-guard'
import { machinesView } from './machines'
import { archSamples, archView } from './architecture'
import { skillsViewOf } from './skills'
import { chatAgents } from '../shared/skills'
import type { HostSamples } from '../shared/architecture'
import { dwellView, shipSpans } from './dwell'
import { overviewMeta } from './overview'
import type { BackendControl, BackendMethod, BackendReply, BackendRequest } from '../shared/backend'
import type { Provider } from '../shared/sessions'
import { SessionCatalog, storesFromEnv } from './sessions'
import { RunlogClient } from './runlog'
import { Platform } from './platform'
import { Tracker, type CardSummary } from './tracker'
import { PLATFORM_PROJECTS } from '../shared/platform'
import { lessons } from './lessons'
import { Notebooks } from './notebooks'
import { Tracks } from './tracks'
import { KbMirror } from './kb-mirror'
import { GitHubClient, repositoryFromRemote } from './github'
import { listAgents } from './agents'
import { AgentChat, agentConfig, chatWorking, enqueue, ensureRunnerFor, releaseHeld, restartDigest, runAgentQueue, sessionLog, sweepTurns } from './agent'
import { RESTART_DIGEST_MS } from './restart-digest'
import { heldView } from './wake-batch'
import { pollCloud } from './cloud-tasks'
import { diagramView } from './diagram'
import { companyHomeOf, companyLeads } from './companies'
import { companiesFrom } from '../shared/companies'
import type { DiagramView } from '../shared/diagram'
import { CodeGraphs } from './code-graph'
import { archiveUnlessHeld, reportHeld, settleDeferred } from './held-chats'
import { finishedWorkers, type FinishedWorker } from './auto-archive'
import { rolloverChains } from '../shared/rollover-chains'
import { TOOL_CHAT_KINDS, closeTaskLive, listCoordinators, readSettings, readTasks, renameTask, setTaskOwner, resumeAfterWake, serveTasksMcp, shareWithJarvis, spawnAgent, type SpawnArgs, startTask, taskTool, toolsFor, writeSettings } from './coordinator'
import { ToolStats } from './tool-stats'
import { Discover } from './discover'
import { importXArchive, lifeGet, lifeSearch, lifeStore, lifeView, startLifeSync, syncX, useBraveSession, xSignIn } from './life'
import { collectLocal, importHealth, LifeDashboardHost } from './life-metrics'
import type { Collected } from '../shared/life-metrics'
import { slimTools, toolCalls, type CallRec } from '../shared/tool-stats'
import { Watchdog } from './watchdog'
import { exportCopy } from './attachments'
import { boardAct, boardThread, boardView, startBoard } from './board'
import { startNeonTimers } from './neon-timers'
import { callTicketTool, createTicket, createTickets, listTickets, removeFrom, restoreTickets, seedTickets, takeTickets, ticketsOf, updateFrom, type TicketInput } from './tickets'
import type { Ticket } from '../shared/tickets'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { SNAPSHOT_ITEMS } from './sessions/snapshots'
import { chatsToWarm } from './warm-chats'
import { cardTranscript } from './sessions/present'
import { messageStats } from './sessions/message-stats'
import { callCost } from './sessions/call-cost'
import { followProblem, type DevFollow } from '../shared/dev-follow'
import { cpus, homedir, hostname } from 'node:os'
import { grownLogs, hostReady, pullLog, readHosts, remoteLogDir, setPathMap, validHost } from './hosts'
import { AwayRefusal, type AwayLane, awayCall, awayHost, awayStatus, reviveAway, setAwayHost } from './away'
import { outboxFor, pushAhead, sendHomed, tendHomed } from './homed-send'
import { traceHop, traceLines, traceLinesSince } from './send-trace'
import { MeasureHub, SpeedMeter, measureLocal, measureText, parseSince, timedProbe, type MeasurePart } from './speed-measure'
import type { LinkProbe, SendsQuery } from '../shared/speed-measure'
import { mergeTraces, type SendHop, type SendTraceLine } from '../shared/send-trace'
import { readShips, RemoteLogs } from './speed-remote'
import { createHash } from 'node:crypto'
import { applyPatch, keepSent, listAnswer, patchFrom, type ViewPatch } from './view-patch'
import { MAC_HOME, ackOut, pendingOut, shareable, upsertStubs, type RelayItem } from './relay'
import { createAgent, createGroup, groupSkip, groupViewOf } from './groups'
import type { NewAgentSpec } from '../shared/group-chat'
import type { Task } from '../shared/coordinator'
import { dirname, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { gitChange, gitGraph } from './git-graph'
import { worktreeChats } from './worktree-chats'
import { sendWhenIdle, waitingCount } from './take-over'
import { gitInfo, listDir, readFile, readImage, revealFolder, searchFiles, writeText, type ReadOptions } from './files'
import { texBuild, texExport, texInputs, texSynctex } from './tex'
import { pdfCommentsAdd, pdfCommentsList, pdfCommentsPlace, pdfCommentsUpdate } from './pdf-comments'
import { locateRefs, onAway, postFolders, readDocument } from './file-refs'
import type { AttachmentRef } from '../shared/attachments'
import { ChatRegistry, withNeurathTitles, type ManagedChat } from './chats'
import { addFromWindow, historyCopy, historySince, initHistory, kbWriteChat, readHistory, recorded, syncHistory, syncedAgo, undoEntry } from './history'
import type { HistoryCaller } from '../shared/history'
import { judgeConfig, SpeedAgent, SpeedLedgerReader } from './speed'
import { LeanAgent } from './lean'
import { Sentinel, type RemoteReport } from './sentinel'
import { hostAlive } from './ssh-master'
import { linkPath } from './link-path'
import { MacRouter } from './mac-route'
import { Journal } from './journal'
import { callSource } from '../shared/call-source'
import { FirstAnswers } from './first-answers'
import { profile as profileBackend } from './profile'
import { heapDiff, heapSnapshots, takeHeapSnapshot } from './heap-snapshot'
import { isSpeedRange } from '../shared/speed'
import { ResearchAgent, researchJudge } from './research'
import { Judge } from './judge'
import { ClaudeProjects, claudeIcons, claudeFonts } from './claude-projects'
import { Channels, withPullStates } from './channels'
import { AgentGraphs } from './graph'
import { Compute } from './compute'
import { Gridex } from './gridex'
import { Knowledge } from './knowledge'
import { Notes } from './kb'
import type { KbIndex } from '../shared/kb'
import { KbComments, commentMessage } from './kb-comments'
import type { KbComment, KbCommentEntry, KbRecipient } from '../shared/kb-comments'
import { SkyPilot } from './skypilot'
import type { SkyView } from '../shared/skypilot'
import { BoxMetricsCollector, ownTargets } from './box-metrics'
import { ventureRoot, ventureView } from './venture'
import { VentureHealth } from './venture-health'
import { VentureFlow } from './venture-flow'
import { VentureSources } from './venture-sources'
import { VentureSite } from './venture-site'
import { VentureR2 } from './venture-r2'
import { R2VolumesView } from './r2-volumes'
import { VentureStats } from './venture-stats'
import { WslMonitor } from './wsl-monitor'
import { VentureWatchdog } from './venture-watchdog'
import { ensureOrchestrator, memberSpec } from './venture-orchestrator'
import { ensureHarness, ensureJarvis, forget as forgetNote, harnessCoordinator, jarvisView, targets as jarvisTargets } from './jarvis'
import type { JarvisNote, JarvisView } from '../shared/jarvis'
import { agentMessageText, agentNames, chatRole, findAgent, importMessage, inboxView, markHandled, markRead, markUnread, nameAgent, postMessage, readHandled, readMessages } from './inbox'
import { projectsStatus, resolveDecision, setProjectSettings } from './project-status'
import { agentProfile } from './agent-profile'
import { allGoals, readNotes, restoreNotes, writeNotes } from './agent-notes'
import { backfillWaiting } from './auto-waiting'
import type { ProjectSettings } from '../shared/project-status'
import type { TicketView } from '../shared/tickets'
import { mergedReviews, ResearchGroups } from './research-groups'
import { JUDGES, type JudgeReview } from '../shared/judge'
import { UsageStats } from './usage-stats'
import { chatUsage } from './usage'
import { iconData, iconNames, installBundledIcons, myPicture, readPicks, setPick } from './avatars'
import { paperDocument, paperEdit } from './paper'
import { listThemes, loadTheme } from './themes'
import { Terminals } from './terminals'
import { ghosttyLook, openLocalShell } from './local-terminal'
import { TerminalContext, type TerminalMeta } from './terminal-context'
import type { LogId, Orchestrator } from '../shared/venture'
import { bottlenecksText, readTrajectory, trajectoryText } from './trajectory'
import { headlessView, Resources, withResources } from './resources'
import { Boat } from './boat'
import { bridgeLink, startBridge, stopBridge } from './bridge'
import { loadWebPush, phoneLink, pushToPhone, startPhone } from './phone'
import { devCheckout, gitCommonDir, useDevInstructions } from './dev-instructions'
import { UiQueue, type UiPoller } from './ui-queue'
import { inPollSlot, isPoll } from './poll-gate'

const SEND_TERMINAL_WAIT_MS = 60
const SEND_HOPS_WAIT_MS = 300
const INTERACTIVE_FILE = join(homedir(), '.neurath', 'interactive-at')
let interactiveAt = 0
function markInteractive(): void {
  if (Date.now() - interactiveAt < 1000) return
  interactiveAt = Date.now()
  void writeFile(INTERACTIVE_FILE, `${new Date().toISOString()}\n`).catch(() => undefined)
}
const statusWaits = new LiveWaits<Partial<AgentStatus>>(
  (chat) => {
    const { lastOutputAt: _at, lastOutputSource: _src, ...rest } = agent.status(chat)
    return rest
  },
  () => String(Date.now())
)
const ORPHANS_AFTER_HANDOVER_MS = [300, 2000]
import { saveShot } from './shots'
import { Releases } from './releases'
import { projectCommits } from './project-commits'
import { macCall, readControlLog } from './control'
import { searchEverywhere, searchHere, type TranscriptQuery } from './transcript-search'
import { recallIn } from './recall'
import { drainSpool, sendNotice, type Notice } from './notify'
import { sweepDefaults } from './default-fallback'
import { postStalls } from './chat-stalls'
import { dismissCards, listCards, managedChat, recordDismissed, settledDismissed } from './cards'
import { swapHot } from './hot'
import { logEvent } from './events'
import { messageAsSent, scanMessages, searchMessages, type MessageQuery } from './message-log'
import { forwardFromWindow, type ForwardRequest } from './forward'
import { reactionsOf, toggleReaction, type ReactRequest } from './reactions'
import { pinsOf, setPin } from './pins'
import { addApplication, attachApplication, listApplications, listForms, readApplication, removeApplication, updateApplication } from './applications'
import { addQa, listQa, removeQa, updateQa } from './app-qa'
import type { ApplicationInput } from '../shared/applications'
import { learnNotes } from './learn-notes'
import { normalise as normaliseNotes, type FolderOp, type NoteChange, type PinNoteRequest } from '../shared/learn-notes'
import type { PinRequest } from '../shared/pins'
import { upsertTasks } from './task-state'
import { readIteration, setIteration } from './iteration'
import { actTeam, readTeam } from './team'
import { listHubs, publishLog, readHub, runJudge } from './hub'
import { idleSlowed, rendererCalled } from './window-idle'
import { ifChangedReply, versionOf, type Versioned } from './poll-version'

const demo = process.env.HARNESS_DEMO === '1'
const away = process.env.HARNESS_AWAY === '1'
const standby = process.env.HARNESS_BACKEND_STANDBY === '1'
delete process.env.HARNESS_BACKEND_STANDBY
let taken = !standby
const sessions = new SessionCatalog(storesFromEnv())
const graphs = new AgentGraphs(sessions)
const platform = new Platform()
const notebooks = new Notebooks()
const tracker = new Tracker((path) => platform.api(path))
tracker.useCards(async () =>
  (await Promise.all([...PLATFORM_PROJECTS, 'platform'].map((p) => platform.runs(p, undefined, 500).catch(() => null)))).flatMap((l) => ((l as { runs?: CardSummary[] } | null)?.runs ?? []))
)
const runlog = new RunlogClient(process.env, (url, stalled) => platform.readyFor(url, stalled))
const github = new GitHubClient()
const releases = new Releases()

const agentCfg = agentConfig()
const { dir, cwd: repo } = agentCfg
const registry = () => new ChatRegistry(dir)
const workingForViews = new Map<string, { at: number; working: boolean }>()
const isWorking = (id: string): boolean => {
  const now = Date.now()
  const hit = workingForViews.get(id)
  if (hit && now - hit.at < 1000) return hit.working
  const working = chatWorking(dir, id)
  if (workingForViews.size > 2000) workingForViews.clear()
  workingForViews.set(id, { at: now, working })
  return working
}
const wake = (chat: string, text: string) => enqueue(agentCfg, chat, text)
const remoteHost = () => (away ? null : awayHost())
const hash64 = (v: unknown) => createHash('sha1').update(JSON.stringify(v) ?? 'undefined').digest('base64')
const safe = (label: string, f: () => unknown) => {
  try {
    f()
  } catch (e) {
    console.error(label, e)
  }
}
const code = new CodeGraphs(repo, () => sessions.list())
if (!demo) setTimeout(() => code.warm(), 8000).unref?.()
const agent = new AgentChat(agentCfg, sessions)
const machineName = away ? process.env.HARNESS_AWAY_NAME || 'devbox' : 'mac'
const watchdog = new Watchdog(
  dir,
  (p) => {
    const coordinator = registry().get(p.chat)?.coordinator
    if (coordinator) return void enqueue(agentCfg, coordinator, `<from-neurath>\nNeurath's watchdog, about your task ${p.chat.slice(0, 8)}: ${p.text}\n</from-neurath>`)
    shareWithJarvis(
      agentCfg,
      postMessage(dir, { from: p.chat, to: 'you', kind: 'failed', text: `Neurath's watchdog: ${p.text} Restart its runner from the banner over the Harness grid (messages in line then start a fresh one).` })
    )
  },
  (chat) => registry().get(chat)?.title ?? null,
  (chat) => agent.restartRunner(chat)
)
const firstAnswers = new FirstAnswers()
const journal = new Journal(
  () => agent.registry.read().filter((c) => !c.archived && isWorking(c.id)).length,
  async () => (await speed.chat(dir)).id,
  wake
)
const remoteLogs = new RemoteLogs(
  remoteHost,
  () => {
    const common = gitCommonDir(repo)
    return [repo, ...(common ? [dirname(common)] : []), join(homedir(), '.neurath', 'tasks.noindex')]
  },
  join(dir, 'speed', 'host-logs')
)
const speed = new SpeedAgent(
  new SpeedLedgerReader({
    sessions: () => sessions.list(),
    remoteSessions: () => remoteLogs.sessions(),
    ships: async () => [...readShips(process.env.HARNESS_SHIPS_DIR || join(homedir(), '.neurath', 'ships')), ...(await remoteLogs.ships())],
    harnessChats: () => registry().read().map((c) => c.id),
    pulls: () => github.pulls(),
    mergedPulls: () => github.mergedPulls(),
    repoDir: repo,
    cacheFile: join(dir, 'speed', 'sessions.json'),
    sleepFile: join(dir, 'speed', 'sleep.json')
  }),
  judgeConfig(dir, repo, agentCfg.claudeBin),
  (text) => {
    const chats = agent.registry.read()
    const cto = chats.find((c) => !c.archived && !c.made?.company && c.roleTag?.trim() === 'CTO')
    return agent.send(text, [], undefined, cto?.id ?? harnessCoordinator(chats, repo)?.id)
  },
  async (ids) => {
    const listed = await sessions.list()
    const found = ids.map((id) => listed.find((s) => s.provider === 'claude-code' && s.id === id)).filter((s) => s !== undefined)
    return bottlenecksText(await Promise.all(found.map((s) => readTrajectory(s.path, s))))
  },
  wake
)
const lean = new LeanAgent({ sessions: () => sessions.list(), remoteSessions: () => remoteLogs.sessions() }, join(dir, 'lean'), repo, wake, isWorking)
const macRouter = away && !demo && process.env.HARNESS_MAC_ROUTE !== '0' ? new MacRouter() : null
const sentinel = new Sentinel({
  dir,
  cwd: repo,
  devDir: () => {
    const common = gitCommonDir(repo)
    return common ? devCheckout(dirname(common)) : null
  },
  awayHost: remoteHost,
  awayHealth: async () => {
    const { ok, error } = await awayStatus()
    return { ok, error }
  },
  awayRemote: () => (awayCall('sentinel.remote', [], 15_000) as Promise<RemoteReport>).catch((e: Error) => (/unknown backend method/.test(e.message) ? null : Promise.reject(e))),
  sshAlive: hostAlive,
  linkPath: () => linkPath(remoteHost()),
  macRoute: () => macRouter?.view() ?? null,
  wake
})
function awayProbes(): () => Promise<LinkProbe[]> {
  const seen: Record<string, string> = {}
  const guard = (p: string, e: unknown): LinkProbe => ({ p, ok: false, err: `probe crashed: ${String((e as Error)?.message ?? e).slice(0, 160)}` })
  return async () => {
    let v: ReturnType<MacRouter['view']> | null = null
    try {
      v = macRouter?.view() ?? null
    } catch (e) {
      console.error('speed measure: macRouter.view', e)
    }
    const out: LinkProbe[] = []
    try {
      out.push(await timedProbe('route', () => macCall('sentinel.ping', []), v?.route ?? undefined))
    } catch (e) {
      out.push(guard('route', e))
    }
    for (const [p, h] of [
      ['bridge', v?.tailscale],
      ['tunnel', v?.tunnel]
    ] as const)
      try {
        if (h && h.at !== seen[p]) {
          seen[p] = String(h.at)
          out.push({ p, ok: !!h.ok, ...(typeof h.ms === 'number' ? { ms: h.ms } : {}), ...(h.error ? { err: String(h.error).slice(0, 120) } : {}), ...(h.degraded ? { via: 'relayed' } : {}) })
        }
      } catch (e) {
        out.push(guard(p, e))
      }
    try {
      const lp = await linkPath(null).catch(() => null)
      if (lp?.nudge && lp.nudge.at !== seen.tailscale) {
        seen.tailscale = String(lp.nudge.at)
        const said = String(lp.nudge.said ?? '')
        const m = /in (\d+)\s*ms/.exec(said)
        out.push({ p: 'tailscale', ok: !!m, ...(m ? { ms: Number(m[1]) } : { err: said.slice(0, 120) }), via: lp.nudge.direct ? 'direct' : 'relayed' })
      }
    } catch (e) {
      out.push(guard('tailscale', e))
    }
    return out
  }
}
const meter = demo
  ? null
  : new SpeedMeter({
      dir: join(dir, 'speed'),
      host: traceHost(),
      main: !away && process.ppid > 1 ? process.ppid : null,
      onHelpers: (pids) => logEvent('electron.helpers', { main: process.ppid, ...pids }),
      probes: away ? awayProbes() : async () => (remoteHost() ? [await timedProbe('ssh', () => awayCall('sentinel.ping', [], 10_000, 'away'))] : [])
    })
const MEASURE_PARTS = new Set<MeasurePart>(['lines', 'ram', 'link', 'methods'])
const localMeasure = (since: unknown, parts: unknown) =>
  measureLocal(meter, traceHost(), parseSince(since), (Array.isArray(parts) ? parts : [...MEASURE_PARTS]).filter((p): p is MeasurePart => MEASURE_PARTS.has(p)), traceLinesSince)
const measure = new MeasureHub({
  local: (since, parts) => localMeasure(since, parts),
  remote: () => (away ? null : remoteHost()),
  fromAway: (since, parts) => awayCall('measure.local', [since, parts], 20_000) as Promise<ReturnType<typeof localMeasure>>,
  incidents: (since) =>
    sentinel
      .history({ key: 'link.macFromAway', since: new Date(since).toISOString(), limit: 50 })
      .map((i) => ({ at: i.openedAt, open: i.open, what: `${i.what}${i.resolvedAt ? ` (until ${i.resolvedAt.slice(11, 19)})` : ''}` }))
})
const projects = new ClaudeProjects(sessions, () => agent.registry.read())
const channels = new Channels(
  sessions.cloud,
  (id) => projects.member(id),
  async (id) => {
    const listed = await projects.list()
    return listed.ok ? (listed.projects.find((p) => p.id === id) ?? null) : null
  },
  agent.attachments
)
const judge = researchJudge(dir, agentCfg.claudeBin)
const research = new ResearchAgent({ sessions: () => sessions.list(), experiments: () => runlog.full(), knowledge: () => knowledge.full() }, judge, repo)
const researchGroups = new ResearchGroups(
  dir,
  { bin: judge.bin, model: judge.model },
  research,
  async (letters) => {
    const jarvis = ensureJarvis(dir)
    const find = (to: string) => (to === 'Jarvis' ? { id: jarvis, name: 'Jarvis' } : findAgent(dir, repo, to))
    const resolved = letters.flatMap((l) => {
      try {
        return [{ ...l, ...find(l.to) }]
      } catch (e) {
        console.error(`research groups: ${(e as Error).message}${l.fallback ? `; sending to ${l.fallback}` : '; skipped'}`)
        return l.fallback ? [{ ...l, ...find(l.fallback) }] : []
      }
    })
    if (letters.length && !resolved.length) throw new Error(`None of ${letters.map((l) => l.to).join(', ')} is an agent`)
    const seen = new Set<string>()
    const names: string[] = []
    for (const l of resolved) {
      if (seen.has(l.id)) continue
      seen.add(l.id)
      names.push(l.name)
      enqueue(agentCfg, l.id, agentMessageText(JUDGES.research.name, JUDGES.research.signed, 'theorist', 'Research-quality review', l.text, l.id !== jarvis), [], undefined, undefined, { hold: 'debounce' })
    }
    return names
  },
  away ? hostname() : 'this Mac'
)
const onResearchHost = (method: string, args: unknown[], here: () => unknown, timeout = 30_000): unknown => {
  if (!remoteHost()) return here()
  const call = () => awayCall(method, args, timeout)
  if (method === 'research.view' || method === 'research.groups') return awayRead(method, call)
  staleAwayReads((k) => k.startsWith('research.'))
  return call()
}

const compute = new Compute()
const gridex = new Gridex()
const knowledge = new Knowledge()
const kb = new Notes()
const kbRoles = { at: 0, roles: new Map<string, string | null>() }
kb.resolveChats({
  chat: kbWriteChat,
  role: (chat) => {
    if (Date.now() - kbRoles.at > 30_000) kbRoles.at = (kbRoles.roles.clear(), Date.now())
    if (!kbRoles.roles.has(chat)) kbRoles.roles.set(chat, chatRole(dir, chat))
    return kbRoles.roles.get(chat) ?? null
  }
})
const kbMirror = new KbMirror(join(homedir(), '.neurath', 'cache', 'kb-mirror.json'))
const kbIndexHere = async (): Promise<KbIndex> => {
  const idx = await kb.index()
  const counts = await kbComments.counts().catch(() => null)
  if (counts)
    for (const p of idx.posts) {
      const c = counts.get(p.id)
      p.comments = c?.n ?? 0
      p.commentsAt = c?.at ?? null
    }
  return idx
}
const kbList = (): unknown => {
  const got = onKbHost(null, 'kb.list', [], kbIndexHere, 'kb.list')
  if (remoteHost() && !demo)
    void Promise.resolve(got).then((idx) => {
      kbMirror.sync(idx as KbIndex, kbReadMany, kbDataAway)
      kbMirror.syncComments(idx as KbIndex, fetchComments)
    }, () => undefined)
  return got
}
const kbDataAway = (path: string): Promise<unknown> => awayCall('kb.data', [path], 60_000) as Promise<unknown>
const kbDataRead = (path: unknown): unknown => {
  if (demo || !remoteHost()) return onKbHost(noKbInDemo, 'kb.data', [path], () => kb.data(path))
  const have = kbMirror.getData(path, kbDataAway)
  if (have) return have
  return Promise.resolve(onKbHost(noKbInDemo, 'kb.data', [path], () => kb.data(path))).then((d) => (kbMirror.putData(d), d))
}
const homeKb = {
  exists: (id: string) => kb.read(id).then(() => true, () => false),
  write: (id: string, text: string) => kb.write(id, text, 'Neurath (New company…)', 'The new company’s progress dashboard')
}
const kbReadPost = (id: unknown, cacheAs: string): unknown => {
  if (demo || !remoteHost()) return onKbHost(noKbInDemo, 'kb.read', [id], () => kb.read(id), cacheAs)
  const have = kbMirror.get(id)
  if (have) return have
  return Promise.resolve(onKbHost(noKbInDemo, 'kb.read', [id], () => kb.read(id), cacheAs)).then((p) => (kbMirror.put(p), kbMirror.fillData(kbDataAway), p))
}
const noKbInDemo = () => {
  throw new Error('The knowledge base is your real notes, so it isn’t part of the demo')
}
const onKbHost = (demoValue: unknown, method: string, args: unknown[], here: () => unknown, cacheAs?: string): unknown => {
  if (demo) return demoValue === noKbInDemo ? noKbInDemo() : demoValue
  if (!remoteHost()) return here()
  const call = () => (awayCall(method, args, 60_000) as Promise<unknown>).catch((e: Error) => (/unknown backend method/.test(e.message) ? here() : Promise.reject(e)))
  if (cacheAs) return awayRead(`${cacheAs}:${JSON.stringify(args)}`, call)
  if (KB_CHANGES.has(method)) {
    const drop = () => {
      staleAwayReads((k) => k.startsWith('kb.'))
      if (typeof args[0] === 'string') kbMirror.forget(args[0])
    }
    drop()
    return call().finally(drop)
  }
  return call()
}
const KB_CHANGES = new Set(['kb.write', 'kb.remove', 'kb.revert', 'kb.writeData', 'kb.import'])
const kbComments = new KbComments(kb)
const commentCall = (method: string, args: unknown[]): Promise<unknown> =>
  (awayCall(method, args, 60_000) as Promise<unknown>).catch((e: Error) =>
    Promise.reject(/unknown backend method/.test(e.message) ? new Error(`The notes live on ${remoteHost()}, whose backend doesn’t have comments yet; restart it on dev`) : e)
  )
const onCommentHost = (method: string, args: unknown[], here: () => unknown, read = false): unknown => {
  if (demo) return read ? [] : noKbInDemo()
  if (!remoteHost()) return here()
  const call = () => commentCall(method, args)
  if (read) return awayRead(`${method}:${JSON.stringify(args)}`, call)
  const drop = () => {
    staleAwayReads((k) => k.startsWith('kb.comments') || k.startsWith('kb.list'))
    kbMirror.forgetComments(args[0])
  }
  drop()
  return call().finally(drop)
}
const commentsFetching = new Map<string, Promise<unknown>>()
const fetchComments = (post: string): Promise<unknown> => {
  let got = commentsFetching.get(post)
  if (!got) {
    got = commentCall('kb.comments', [post])
      .then((list) => (kbMirror.putComments(post, list), list))
      .finally(() => commentsFetching.delete(post))
    commentsFetching.set(post, got)
  }
  return got
}
const kbCommentsRead = (post?: unknown): unknown => {
  const key = typeof post === 'string' ? post : ''
  if (demo || !remoteHost() || !key) return onCommentHost('kb.comments', [post ?? ''], () => kbComments.list(post || undefined), true)
  const have = kbMirror.getComments(key)
  if (!have) return fetchComments(key)
  void fetchComments(key).catch(() => undefined)
  return have
}
const commentRecipients = (refs: unknown, self: string | null): KbRecipient[] => {
  const out: KbRecipient[] = []
  for (const ref of Array.isArray(refs) ? refs.map((r) => String(r ?? '').trim()).filter(Boolean) : []) {
    try {
      const a = findAgent(dir, repo, ref)
      if (a.id !== self && !out.some((r) => r.chat === a.id)) out.push({ chat: a.id, name: a.name, sentAt: null, error: null })
    } catch (e) {
      out.push({ chat: ref, name: ref, sentAt: null, error: (e as Error).message })
    }
  }
  return out
}
async function sendComment(c: KbComment, to: KbRecipient[], latest?: KbCommentEntry): Promise<KbRecipient[]> {
  const title = await kb.read(c.post).then((p) => p.title, () => c.post)
  const text = commentMessage(c, title, latest)
  return to.map((r) => {
    if (r.error) return r
    try {
      enqueue(agentCfg, r.chat, text)
      return { ...r, sentAt: new Date().toISOString(), error: null }
    } catch (e) {
      return { ...r, sentAt: null, error: (e as Error).message }
    }
  })
}
async function addComment(post: unknown, anchor: unknown, text: unknown, kind: unknown, by: unknown, chat: unknown, to: unknown): Promise<KbComment> {
  const self = typeof chat === 'string' ? chat : null
  const recips = kind === 'highlight' ? [] : commentRecipients(to, self)
  const quoted = typeof anchor === 'string'
  const c = await kbComments.add({ post, anchor: quoted ? undefined : anchor, quote: quoted ? anchor : undefined, text, kind, by, chat, to: recips })
  if (!recips.length) return c
  return kbComments.addRecipients(c.post, c.id, await sendComment(c, recips), by)
}
async function replyComment(post: unknown, id: unknown, text: unknown, by: unknown, chat: unknown, to: unknown): Promise<KbComment> {
  const { comment, reply } = await kbComments.reply(post, id, text, by, chat)
  const self = typeof chat === 'string' ? chat : null
  const fresh = commentRecipients(to, self).filter((r) => !comment.to.some((x) => x.chat === r.chat))
  const fromAgent = !!self
  const again = fromAgent ? [] : comment.to.filter((r) => r.sentAt && r.chat !== self)
  const targets = [...again, ...fresh]
  if (!targets.length) return comment
  const sent = await sendComment(comment, targets, reply)
  return kbComments.addRecipients(comment.post, comment.id, sent.map((r) => ({ ...r, sentAt: r.sentAt ?? comment.to.find((x) => x.chat === r.chat)?.sentAt ?? null })), by)
}
const auditJudges = new Map<string, Judge>()
const tracks = new Tracks({
  index: async () => (await onKbHost(null, 'kb.list', [], () => kb.index(), 'kb.list')) as Awaited<ReturnType<Notes['index']>>,
  readMany: async (ids) => (await kbReadMany(ids)) as Awaited<ReturnType<Notes['readMany']>>,
  data: async (path) => (await kbDataRead(path)) as { text: string },
  writeData: async (path, content, author, reason) => onKbHost(noKbInDemo, 'kb.writeData', [path, content, author, reason], () => kb.writeData(path, content, author, reason)),
  history: async (id) => (await onKbHost([], 'kb.history', [id, 50], () => kb.history(id, 50), 'kb.history')) as Awaited<ReturnType<Notes['history']>>,
  api: (path) => platform.api(path),
  raw: (path) => platform.raw(path),
  auditJudge: (id) => {
    let j = auditJudges.get(id)
    if (!j) auditJudges.set(id, (j = new Judge({ dir: join(judge.dir, 'tracks', id.replace(/[^\w-]/g, '_')), bin: judge.bin, model: judge.model, tools: 'Read,Grep,Glob,WebSearch,WebFetch', effort: 'high' })))
    return j
  },
  auditDir: (id) => join(judge.dir, 'tracks', id.replace(/[^\w-]/g, '_'), 'input')
})
async function kbReadManyMirrored(ids: unknown): Promise<Record<string, unknown>> {
  if (demo || !remoteHost()) return kbReadMany(ids)
  const list = [...new Set((Array.isArray(ids) ? ids : []).map(String))]
  const out: Record<string, unknown> = {}
  const missing = list.filter((id) => {
    const have = kbMirror.get(id)
    if (have) out[id] = have
    return !have
  })
  if (missing.length) {
    const got = await kbReadMany(missing)
    for (const v of Object.values(got)) kbMirror.put(v)
    Object.assign(out, got)
  }
  return out
}
async function kbReadMany(ids: unknown): Promise<Record<string, unknown>> {
  if (demo) return noKbInDemo()
  const list = [...new Set((Array.isArray(ids) ? ids : []).map(String))]
  if (!remoteHost()) return kb.readMany(list)
  let got: Record<string, unknown>
  try {
    got = (await awayCall('kb.readMany', [list], 60_000)) as Record<string, unknown>
  } catch (e) {
    if (!/unknown backend method/.test((e as Error).message)) throw e
    const each = await Promise.all(list.slice(0, 40).map((id) => (onKbHost(noKbInDemo, 'kb.read', [id], () => kb.read(id), 'kb.readView') as Promise<unknown>).then((v) => [id, v] as const, () => null)))
    got = Object.fromEntries(each.filter((x) => x !== null))
  }
  for (const [id, value] of Object.entries(got))
    for (const m of ['kb.read', 'kb.readView']) {
      const key = `${m}:${JSON.stringify([id])}`
      const e = awayReads.get(key) ?? {}
      if (e.fetching) continue
      Object.assign(e, { value, at: Date.now(), stale: false })
      awayReads.set(key, e)
    }
  return got
}
const skypilot = new SkyPilot()
const skyHost = () => {
  const host = awayHost()
  return host && !existsSync(join(homedir(), '.sky')) ? host : null
}
let skyAwayLast: SkyView | null = null
async function skyView(): Promise<SkyView> {
  const host = skyHost()
  if (!host) return skypilot.view()
  try {
    const v = (await awayRead('skypilot.view', () => awayCall('skypilot.view', [], 90_000))) as SkyView | null
    if (!v) throw new Error('it answered nothing')
    const view: SkyView = v.state === 'not-installed' ? v : { ...v, host }
    if (view.state === 'ok') skyAwayLast = view
    return view
  } catch (e) {
    const offline = `SkyPilot runs on ${host}, and Neurath's backend there didn't answer: ${(e as Error).message}`
    return skyAwayLast?.state === 'ok' ? { ...skyAwayLast, offline } : { state: 'offline', command: 'sky', message: offline, host }
  }
}
const skyAct = <T,>(method: string, args: unknown[], here: () => Promise<T>): Promise<T> => {
  const host = skyHost()
  if (host) staleAwayReads((k) => k === 'skypilot.view')
  return host ? (awayCall(method, args, 150_000) as Promise<T>) : here()
}
const boxMetrics = new BoxMetricsCollector(
  () => skypilot.upClusters(),
  async () => (compute.config().board ? ownTargets(await compute.board('own', {})) : [])
)
const ventureHealth = new VentureHealth()
const ventureFlow = new VentureFlow(ventureHealth)
const ventureSources = new VentureSources(ventureHealth)
const ventureSite = new VentureSite()
const ventureR2 = new VentureR2()
const r2Volumes = new R2VolumesView()
const ventureStats = new VentureStats(ventureHealth, () => {
  const d = ventureSources.view()
  return d.state === 'ok' ? [...new Set(Object.values(d.sources).map((x) => x.api).filter((h): h is string => !!h))] : []
})
const wslMonitor = new WslMonitor()
const chatNames = (): Record<string, string> => {
  const names = agentNames(dir, repo)
  const out: Record<string, string> = {}
  for (const c of registry().read()) {
    const name = names[c.id]?.name ?? c.title
    if (name) out[c.id] = name
  }
  return out
}
const discover = new Discover()
const toolStats = new ToolStats(dir, {
  catalog: () => TOOL_CHAT_KINDS.map((kind) => ({ kind, tools: toolsFor(kind) })),
  names: chatNames,
  remote: async () => (!remoteHost() ? null : ((await awayRead('tools.local', () => awayCall('tools.local', [], 60_000))) as { name: string; calls: CallRec[]; files: number; names: Record<string, string> }))
})

const lifeDashboard = new LifeDashboardHost({
  store: lifeStore,
  sessions: async () => {
    const [local, far] = await Promise.all([sessions.list(), remoteLogs.sessions().catch(() => [])])
    const ids = new Set(local.map((s) => s.id))
    return [...local, ...far.filter((s) => !ids.has(s.id))]
  },
  remote: () => (remoteHost() ? (awayCall('lifeMetrics.local', [], 90_000) as Promise<Collected>) : null)
})

const usageStats = new UsageStats({
  sessions: () => sessions.list(),
  remoteSessions: () => remoteLogs.sessions(),
  who: () => {
    const names = agentNames(dir, repo)
    const out = new Map<string, { agent: string | null; group: string | null }>()
    for (const c of registry().read()) {
      const agent = names[c.id]?.name ?? null
      const group = c.coordinator ? (names[c.coordinator]?.name ?? 'A coordinator') : c.role === 'coordinator' || c.scope ? agent : null
      out.set(c.id, { agent, group })
    }
    return out
  },
  merged: async (range) => (await speed.view(range)).ledger.totals.merged,
  limits: () => chatUsage(dir, null).limits,
  coordBudget: () => null,
  rented: async () => {
    const fleet = (await compute.board('fleet')) as { machines?: { kind: string; name: string; gpu: string; vendor: string; count: number; price: number | null; state: string }[] }
    return (fleet.machines ?? [])
      .filter((m) => m.kind === 'rent' && (m.price ?? 0) > 0 && !/offline|exited|stopped/i.test(m.state))
      .map((m) => ({ name: m.name, gpu: `${m.count > 1 ? `${m.count}× ` : ''}${m.gpu}`, vendor: m.vendor, perHour: m.price! }))
  },
  repoDir: repo,
  dir
})
const terminals = new Terminals()
const terminalContext = new TerminalContext(terminals)
const resources = new Resources(dir)
const boat = new Boat()
const ventureHere = !process.argv.includes('--agent-runner') && !process.argv.includes('--tasks-mcp') && !away && !demo && existsSync(ventureRoot())
if (ventureHere && (!process.env.HARNESS_CLAUDE_DIR || process.env.HARNESS_VENTURE_SSH)) ventureHealth.view()
const ventureWatchdog = new VentureWatchdog(
  agentCfg,
  ventureRoot(),
  ventureHealth.host,
  ventureHealth.dir,
  ventureHere && (process.env.HARNESS_VENTURE_WATCHDOG === '1' || (!process.env.HARNESS_CLAUDE_DIR && !process.env.HARNESS_VENTURE_SSH))
)
ventureHealth.onProbe = (h) => safe('Venture watchdog:', () => ventureWatchdog.observe(h))
safe('Venture watchdog:', () => ventureWatchdog.start())

const dictation = new Dictation()
const uiQueue = new UiQueue()
const targets = () => jarvisTargets(dir, repo).map((t) => ({ id: t.chat.id, name: t.name, kind: t.kind, cwd: t.chat.cwd ?? null }))
const agentId = (ref: string) => findAgent(dir, repo, String(ref ?? '')).id
const staleNotes = (id: string) => staleAwayReads((k) => k === `agents.notes:${id}` || k === 'agents.goals')
const ownChats = () => registry().read().filter((c) => !c.home && (c.title || c.role || c.coordinator || c.agentName))
let tracked: { at: number; files: string[] } | null = null
let followProblemSeen: { key: string | null; at: string } = { key: null, at: '' }

const handlers: Record<BackendMethod, (...args: any[]) => unknown> = {
  'dictation.start': () => { if (demo) throw new Error('Dictation needs your real Claude Desktop login.'); return dictation.start() },
  'dictation.write': (id: string, audio: Uint8Array) => dictation.write(id, audio),
  'dictation.read': (id: string) => dictation.read(id),
  'dictation.stop': (id: string) => dictation.stop(id),
  'dictation.cancel': (id: string) => dictation.cancel(id),
  'textInput.prefs': () => textInputPrefs(),
  'hot.swap': (names: string[]) => swapHot(names),
  'settings.view': async () => {
    const [nativeLive, system] = await Promise.all([nativeFlagsLive(), systemTextFlags()])
    const c = readSettings(dir)
    return { settings: readAppSettings(), fileError: appSettingsError(), nativeLive, system, coordinator: { workerModel: c.workerModel, maxRunning: c.maxRunning, effort: c.workerEffort, codeMode: c.codeMode } }
  },
  'settings.get': () => readAppSettings(),
  'settings.claudeBilling': () => claudeBillingView(dir),
  'settings.apiCredits': async () => {
    const mine = apiCreditsView(dir)
    if (!remoteHost()) return mine
    const theirs = (await awayRead('settings.apiCredits', () => awayCall('settings.apiCredits', [], 5000)).catch(() => null)) as ApiCreditsView | null
    if (!theirs?.active) return mine
    if (!mine.active) return { ...theirs, capUsd: mine.capUsd ?? theirs.capUsd }
    const later = Date.parse(theirs.resetAt!) > Date.parse(mine.resetAt!) ? theirs : mine
    return { active: true, since: [mine.since!, theirs.since!].sort()[0], resetAt: later.resetAt, resetText: later.resetText, spentUsd: mine.spentUsd + theirs.spentUsd, turns: mine.turns + theirs.turns, capUsd: mine.capUsd ?? theirs.capUsd }
  },
  'settings.setClaudeBilling': async (patch: { key?: string; enabled?: boolean; workspaceId?: string; capUsd?: number | null }) => {
    const value = setClaudeBilling(dir, patch)
    staleAwayReads((k) => k === 'settings.apiCredits')
    const host = remoteHost()
    if (host) {
      try {
        const remote = await awayCall('settings.setClaudeBilling', [patch]) as ReturnType<typeof claudeBillingView>
        if (patch.workspaceId !== undefined && remote.workspaceId !== value.workspaceId) throw new Error('The away backend needs workspace support')
      } catch {
        throw new Error(`Saved on this Mac, but ${host} could not save its billing settings. Once it is connected and updated, save these settings again there too.`)
      }
    }
    return value
  },
  'settings.set': async (patch: Partial<AppSettings>) => {
    const value = writeAppSettings(patch)
    const shared = Object.fromEntries((['agentIdleMinutes', 'autoCompactWindow', 'longLivedCompactWindow', 'sharedRuntime', 'claudeAcp', 'claudeAcpTasks'] as const).filter((k) => patch[k] !== undefined).map((k) => [k, patch[k]]))
    if (Object.keys(shared).length && remoteHost()) await awayCall('settings.set', [shared], 10_000).catch(() => undefined)
    return value
  },
  'coordinator.setSettings': (patch: { workerModel?: string | null; maxRunning?: number; workerEffort?: string; cloudMaxRunning?: number; codeMode?: boolean }) => writeSettings(dir, patch),
  'workspace.previewDev': () => { if (demo) throw new Error('Branch switching is unavailable in demo mode'); return startDevPreview(repo) },
  'bridge.link': () => bridgeLink(),
  'phone.link': () => phoneLink(),
  'memory.sync': (req: MemSyncRequest) => { if (demo) throw new Error('Memory sync is off in demo mode'); return memorySync(req) },
  'phone.vapidKey': async () => (await loadWebPush()).vapid().publicKey,
  'phone.subscribe': async (sub: unknown, label?: string) => (await loadWebPush()).subscribe(sub, String(label ?? '')),
  'phone.test': () => pushToPhone('Test push: Neurath reaches this phone.', 'Neurath'),
  config: () => ({ demo, stores: sessions.stores, runlogUrl: runlog.url, filesRoot: repo }),
  'sessions.list': async () => (demo ? [] : withNeurathTitles(await sessions.list(), agent.registry.read())),
  'machines.view': (periodMs?: number) => (demo ? null : machinesView(dir, Number(periodMs) || undefined)),
  'machines.dwell': (days?: number) => (demo ? null : dwellView(dir, Math.max(1, Math.min(30, Number(days) || 7)))),
  'architecture.view': (periodMs?: number) => (demo ? null : archViewKept(Math.max(3_600_000, Math.min(7 * 86_400_000, Number(periodMs) || 86_400_000)))),
  'architecture.samples': (since?: number, until?: number) => (demo ? null : archSamples(Number(since) || Date.now() - 86_400_000, Number(until) || Date.now())),
  'skills.view': (periodMs?: number) => {
    if (demo) return null
    const dev = join(homedir(), '.neurath', 'tasks.noindex', 'dev')
    const titles = () => Object.fromEntries(agent.registry.read().flatMap((c) => (c.title ? [[c.codexSessionId ?? c.id, c.title]] : [])))
    const agents = () => chatAgents(agent.registry.read())
    return skillsViewOf({ repo: existsSync(join(dev, 'docs', 'agent-skills')) ? dev : repo, app: repo, agentDir: dir, titles, agents },Math.max(0, Number(periodMs) || 0))
  },
  'ships.list': () => shipSpans(),
  'preview.devFollow': async (): Promise<DevFollow | null> => {
    if (demo) return null
    let f: { state: string; head: string; at: string; pausedSince?: string | null } | null = null
    try {
      f = JSON.parse(readFileSync(join(homedir(), '.neurath', 'dev-follow.json'), 'utf8'))
    } catch {}
    const w = await windowBackend(__dirname)
    const problem = w.problem ?? followProblem(f, true)
    const key = problem?.slice(0, 40) ?? null
    if (key !== followProblemSeen.key) followProblemSeen = { key, at: new Date().toISOString() }
    const problemSince = !problem ? null : (problem === `Dev ${f?.state}` && f?.pausedSince) || followProblemSeen.at
    return { ...(f ?? { state: '', head: '', at: '' }), problem, problemSince, backend: w.backend, window: w.window }
  },
  'preview.restartFollow': () => {
    if (demo) throw new Error('The dev follower is unavailable in demo mode')
    writeFileSync(join(homedir(), '.neurath', 'follow-restart'), new Date().toISOString() + '\n')
    return { ok: true, note: 'the follower reloads within a second; read preview.follow (dev-follow.json) for its state' }
  },
  'window.trip': (t: LoopTrip) => {
    if (demo) return { ok: true as const, dialog: false }
    return windowTrip(t)
  },
  'window.recover': (action?: unknown, reason?: unknown) => {
    if (demo) throw new Error('Window recovery is unavailable in demo mode')
    return windowRecover(action, reason)
  },
  'window.health': () => windowHealth(),
  'preview.restart': (reason?: string) => {
    if (demo) throw new Error('The preview is unavailable in demo mode')
    return restartPreview(repo, String(reason ?? 'asked for'))
  },
  'sessions.bottlenecks': async () => {
    if (demo) return null
    const { ledger, calls } = await speed.ledgerReader.ledger()
    return speed.digest(ledger, calls)
  },
  'sessions.running': async (provider: Provider, id: string) => {
    if (demo || provider !== 'claude-code') return []
    const found = await sessions.find(provider, id)
    return found ? runningCalls(found.path, id) : []
  },
  'sessions.read': (provider: Provider, id: string, limit?: number) => (demo ? null : sessions.read(provider, id, limit)),
  'sessions.card': async (provider: Provider, id: string, limit?: number) => {
    const t = demo ? null : await sessions.read(provider, id, limit)
    return t && cardTranscript(t)
  },
  'sessions.forWorktree': async (path: string, branch: string | null) => (demo ? [] : worktreeChats(await sessions.list(), path, branch)),
  'sessions.item': (provider: Provider, id: string, index: number, cold?: boolean) => (demo ? null : sessions.item(provider, id, index, cold === true)),
  'sessions.messageStats': async (provider: Provider, id: string, index: number) => (demo ? null : messageStats(provider, await sessions.full(provider, id), index)),
  'sessions.callCost': async (provider: Provider, id: string, indices: number[]) => (demo ? null : callCost(provider, await sessions.full(provider, id), indices)),
  'sessions.search': (provider: Provider, id: string, query: string) => (demo ? [] : sessions.search(provider, id, query)),
  'sessions.searchAll': (query: string) => (demo ? { hits: [], indexed: 0, total: 0 } : sessions.searchAll(query)),
  'sessions.recall': (prompt: string, cwd: string | null, exclude: string[]) => (demo ? [] : recallIn(sessions, prompt, cwd, exclude)),
  'sessions.export': (provider: Provider, id: string) =>
    demo ? null : sessions.exportMarkdown(provider, id, (role) => (role === 'user' ? 'User' : provider === 'codex' ? 'Codex' : 'Claude Code')),
  'sessions.overviewMeta': async (provider: Provider, id: string) => {
    const summary = (await sessions.list()).find(s => s.provider === provider && s.id === id)
    return summary ? overviewMeta(summary, dir) : null
  },
  'sessions.activity': () => (demo ? { inProgress: [], recent: [] } : sessions.activity()),
  'sessions.trajectory': async (provider: Provider, id: string) => {
    if (demo || provider !== 'claude-code') return null
    const summary = await sessions.find(provider, id)
    if (!summary) return null
    const t = await readTrajectory(summary.path, summary)
    if (!t.startedAt) return t
    const from = Date.parse(t.startedAt)
    return withResources(t, await resources.history(id, from, from + t.totalMs), cpus().length, trajectoryText)
  },
  'projects.fonts': () => (demo ? null : claudeFonts(projects.source)),
  'projects.icons': () => (demo ? null : claudeIcons(projects.source)),
  'channels.timeline': (id: string) => (demo ? { ok: false, reason: 'Projects are not part of the demo' } : channels.timeline(id)),
  'channels.thread': async (id: string, root: string) => {
    if (demo) return { ok: false, reason: 'Projects are not part of the demo' }
    const view = await channels.thread(id, root)
    return view.ok && view.thread?.pulls?.length ? withPullStates(view, await github.pulls()) : view
  },
  'channels.image': (id: string, file: string, mime: string) => (demo ? null : channels.image(id, file, mime)),
  'channels.send': (id: string, text: string, replyTo: string | null, clientId: string, attachments?: AttachmentRef[]) => (demo ? Promise.reject(new Error('Projects are not part of the demo')) : channels.send(id, text, replyTo, clientId, attachments ?? [])),
  'projects.list': () => (demo ? { ok: false, source: projects.source ?? '', reason: 'Projects are not part of the demo' } : projects.list()),
  'graph.session': (provider: Provider, id: string) => (demo ? null : graphs.session(provider, id)),
  'graph.active': () => (demo ? [] : graphs.active()),
  'graph.agentTranscript': (provider: Provider, sessionId: string, agentId: string, limit?: number) => (demo ? null : graphs.agentTranscript(provider, sessionId, agentId, limit)),
  'runlog.status': () => runlog.status(),
  'runlog.reconnect': async () => {
    platform.reconnect()
    return runlog.recheck()
  },
  'runlog.experiments': (limit?: number, offset?: number) => runlog.experiments(limit, offset),
  'runlog.experiment': (seq: number) => runlog.experiment(seq),
  'lessons.status': () => lessons.status(),
  'hub.read': (folders: unknown) => (demo ? { ok: false, reason: 'No shared hubs in demo mode.' } : readHub(folders)),
  'hub.list': () => (demo ? [] : listHubs()),
  'hub.judge': (folder: unknown) => (demo ? { ok: false, reason: 'No shared hubs in demo mode.' } : runJudge(folder)),
  'hub.publish': (folder: unknown, who: unknown, title: unknown, text: unknown) => (demo ? { ok: false, reason: 'No shared hubs in demo mode.' } : publishLog(folder, who, title, text)),
  'team.view': () => (demo ? { ok: false, reason: 'No team workspace in demo mode.' } : readTeam()),
  'team.act': (action: unknown) => (demo ? { ok: false, reason: 'No team workspace in demo mode.' } : actTeam(action)),
  'lessons.reconnect': () => lessons.reconnect(),
  'lessons.socratic': () => lessons.socratic(),
  'lessons.setSocratic': (on: unknown) => lessons.setSocratic(on),
  'platform.status': () => platform.status(),
  'platform.runs': (project?: string, effort?: string, limit?: number, fresh?: boolean) => (demo ? null : platform.runs(project ?? undefined, effort ?? undefined, limit ?? undefined, fresh === true)),
  'platform.card': (runId: string) => (demo ? null : platform.card(runId)),
  'platform.compare': (ids: string[]) => (demo ? null : platform.compare(ids)),
  'platform.gates': (project?: string) => (demo ? null : platform.gates(project ?? undefined)),
  'platform.curve': (runId: string, metric: string) => (demo ? null : tracker.curve(runId, metric)),
  'tracker.status': () => (demo ? null : tracker.status()),
  'tracker.tree': () => (demo ? null : tracker.treeView()),
  'tracker.runs': (selection: string, columns?: string[] | null) => (demo ? null : tracker.runsView(selection, columns ?? null)),
  'tracker.run': (runId: string) => (demo ? null : tracker.run(runId)),
  'tracker.curves': (runIds: string[], keys: string[]) => (demo ? null : tracker.curves(runIds, keys)),
  'tracker.overview': (selection: string, keys?: string[] | null) => (demo ? null : tracker.overview(selection, keys ?? null)),
  'tracker.artifacts': (runId: string, fresh?: boolean) => (demo ? null : tracker.artifacts(runId, fresh === true)),
  'tracker.logs': (runId: string, after?: number | null, tail?: number | null) => (demo ? null : tracker.logs(runId, after, tail)),
  'tracker.label': (runId: string, label: string, on?: boolean) => (demo ? null : tracker.label(runId, label, on !== false)),
  'tracker.setTitles': (map: Record<string, string>) => (demo ? null : tracker.setTitles(map)),
  'tracker.sync': () => (demo ? null : tracker.syncNow()),
  'tracker.many': (runIds: string[]) => (demo ? null : tracker.many(runIds)),
  'notebooks.status': () => (demo ? null : notebooks.status()),
  'notebooks.list': () => (demo ? null : notebooks.list()),
  'notebooks.sessions': () => (demo ? null : notebooks.sessions()),
  'notebooks.start': () => (demo ? null : notebooks.ensure()),
  'notebooks.reconnect': () => (demo ? null : notebooks.reconnect()),
  'notebooks.open': (project: string, name: string) => (demo ? null : notebooks.open(project, name)),
  'notebooks.theme': (css: string, dark: boolean) => (demo ? null : notebooks.theme(css, dark)),
  'notebooks.create': (project: string, name: string) => (demo ? Promise.reject(new Error('Notebooks are not part of the demo')) : notebooks.create(project, name)),
  'notebooks.rename': (project: string, from: string, to: string) => (demo ? Promise.reject(new Error('Notebooks are not part of the demo')) : notebooks.rename(project, from, to)),
  'agents.list': (fresh?: boolean) => listAgents(github, sessions, Date.now(), fresh === true),
  'agent.view': (limit?: number, chat?: string, quick?: boolean, span?: number) => agent.view(limit, chat ?? undefined, quick === true, typeof span === 'number' && span > 0 ? span : undefined),
  'agent.send': async (text: string, attachments?: AttachmentRef[], nonce?: string, chat?: string) => {
    traceHop(nonce, chat, away ? 'away' : 'mac')
    if (away) markInteractive()
    const delay = Number(process.env.HARNESS_TEST_SEND_DELAY_MS ?? 0)
    if (delay) await new Promise((r) => setTimeout(r, delay))
    const term = demo ? null : await Promise.race([terminalContext.forMessage().catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), SEND_TERMINAL_WAIT_MS))])
    const status = agent.send(text, attachments ?? [], nonce, chat ?? undefined, term)
    if (!away || !nonce) return status
    const until = Date.now() + SEND_HOPS_WAIT_MS
    let hops = traceLines({ nonce })
    while (!hops.some((l) => l.k === 'picked' || l.k === 'stdin') && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 15))
      hops = traceLines({ nonce })
    }
    const now = chat ? agent.status(chat) : status
    return { ...(now.sessionId === status.sessionId ? now : status), sendHops: hops }
  },
  'agent.prewarm': (chat: string) => (demo ? undefined : agent.prewarm(chat)),
  'agent.remove': (id: string) => agent.remove(id),
  'agent.update': (id: string, text: string, attachments: AttachmentRef[]) => agent.update(id, text, attachments),
  'agent.sendNow': (id: string) => agent.sendNow(id),
  'agent.codexOptions': (id: string) => agent.codexOptions(id),
  'agent.codexModel': (id: string, model: string) => agent.setCodexModel(id, model),
  'agent.codexThread': (id: string, thread: string) => agent.resumeCodexThread(agent.resolveChat(id), thread),
  'agent.claudeOptions': (id: string) => agent.claudeOptions(id),
  'agent.claudeModel': (id: string, model: string) => agent.setClaudeModel(id, model),
  'agent.hostOptions': (id: string) => agent.hostOptions(id),
  'agent.host': (id: string, host?: string | null, opts?: { fallback?: boolean; tasks?: string | null }) => (host === undefined ? agent.hostOptions(id) : agent.setHost(id, host, opts)),
  'hosts.view': () => readHosts(),
  'away.status': () => awayStatus(),
  'away.setHost': (host: string | null) => setAwayHost(host),
  'hosts.pathMap': (host: string, from: string, to: string | null) => setPathMap(host, from, to),
  'hosts.check': (host: string, cwd?: string) => (validHost(host) ? hostReady(host, cwd || homedir()) : `${host} isn’t an ssh alias`),
  'agent.context': (id: string, measure?: boolean) => agent.chatContext(id, measure !== false),
  'agent.geminiQuota': (id: string) => agent.geminiQuota(id),
  'agent.autoCompact': (id: string, window: number | null) => agent.setAutoCompact(id, window),
  'agent.commands': () => (demo ? { commands: [], models: [], at: null, error: null } : agent.commands()),
  'agent.retry': (id: string) => agent.retry(id),
  'agent.discard': (id: string) => agent.discard(id),
  'agent.outbox': (chat: string) => outboxFor(String(chat)),
  'agent.recalled': (chat: string, message: string) => agent.recalled(String(chat), String(message)),
  'agent.recordFailed': (chat: string, text: string, refs: AttachmentRef[], error: string) => agent.recordFailed(chat, text, Array.isArray(refs) ? refs : [], String(error)),
  'agent.chats': () => polledChats(),
  'coordinator.new': (cwd?: string, name?: string) => agent.newCoordinator(cwd, name),
  'orchestrator.create': (input: NewOrchestrator) => {
    if (demo) throw new Error('Orchestrators are not part of the demo')
    return createOrchestrator(agentCfg, input)
  },
  'company.plan': (input: unknown) => newCompany(agentCfg, input, true, homeKb),
  'company.create': (input: unknown) => {
    if (demo) throw new Error('Companies are not part of the demo')
    return newCompany(agentCfg, input, false, homeKb)
  },
  'coordinator.list': () => listCoordinators(dir),
  'coordinator.tasks': (chat: string, slim?: boolean) => {
    const tasks = readTasks(dir).filter((t) => t.coordinator === chat)
    return slim ? tasks.map((t) => ({ ...t, brief: '', steers: undefined, last: t.last?.slice(-300) ?? null, log: t.log.slice(-4) })) : tasks
  },
  'coordinator.settings': () => readSettings(dir),
  'coordinator.close': (chat: string, task: string) => closeTaskLive(agentCfg, chat, task, 'Closed by you'),
  'tickets.list': (coordinator: string) => listTickets(dir, coordinator),
  'tickets.create': (coordinator: string, input: TicketInput | TicketInput[]) => (Array.isArray(input) ? createTickets(dir, coordinator, 'you', input) : createTicket(dir, coordinator, 'you', input)),
  'tickets.update': (coordinator: string, id: string | string[] | ({ id: string } & TicketInput)[], input?: TicketInput) => updateFrom(dir, coordinator, id, input),
  'tickets.remove': (coordinator: string, id: string | string[]) => removeFrom(dir, coordinator, id),
  'tickets.restore': (coordinator: string, ids: string[]) => restoreTickets(dir, coordinator, ids),
  'board.view': (coordinator: string) => boardView({ dir, repo }, String(coordinator)),
  'board.thread': (coordinator: string, ticket: string) => boardThread({ dir, repo }, String(coordinator), ticket),
  'board.act': (coordinator: string, action: string, args?: Record<string, unknown>, who?: unknown) => boardAct({ dir, repo }, String(coordinator), String(action), args && typeof args === 'object' ? args : {}, who),
  'agent.newChat': (provider?: ChatProvider) => agent.newChat(provider),
  'agent.openChat': (id: string) => agent.openChat(id),
  'agent.createChat': (cwd: string, provider?: ChatProvider) => agent.createChat(cwd, provider),
  'agent.createAgent': (spec: NewAgentSpec, cwd: string) => madeWhereChatsRun('agent.createAgent', [spec, cwd], () => createAgent(agent.config, spec, cwd)),
  'groups.create': (name: string, cwd: string, members: (string | NewAgentSpec)[]) => madeWhereChatsRun('groups.create', [name, cwd, members], () => createGroup(agent.config, name, cwd, members)),
  'groups.view': (id: string) => groupViewOf(agent.config, agent.resolveChat(id)),
  'groups.skip': (id: string) => groupSkip(agent.config, agent.resolveChat(id)),
  'agent.claim': (id: string, cwd: string, fork: boolean, provider?: ChatProvider) => agent.claim(id, cwd, fork === true, provider),
  'agent.takeOver': async (id: string, cwd: string, text: string, nonce: string, open?: boolean) => {
    const found = await sessions.find('claude-code', id)
    if (!found) throw new Error('That session’s log wasn’t found')
    const chat = open ? agent.adopt(id, cwd, false).sessionId : agent.claim(id, cwd, false)
    if (!chat) throw new Error('That session couldn’t be opened here')
    const waits = sendWhenIdle(chat, found.path, () => agent.send(text, [], nonce, chat))
    return { chat, waits }
  },
  'agent.takeOverWaiting': (chat: string) => waitingCount(chat),
  'agent.adopt': (id: string, cwd: string, fork: boolean, provider?: ChatProvider) => agent.adopt(id, cwd, fork === true, provider),
  'agent.rewind': (chat: string, messageId: string) => agent.rewind(chat, messageId),
  'agent.forkFrom': (chat: string, messageId?: string, before?: boolean) => agent.forkFrom(chat, messageId, before),
  'agent.newProjectChat': (project: { id: string; name: string }, cwd: string, text: string, nonce?: string) => agent.newProjectChat(project, cwd, text, nonce),
  'agent.renameChat': (id: string, title: string) => agent.renameChat(id, title),
  'agent.archiveChat': (id: string, archived: boolean, by?: 'send') => agent.archiveChat(id, archived, by),
  'agent.archiveFinished': () => archiveFinished(),
  'agent.removal': (id: string) => agent.removal(id),
  'agent.removeOrchestrator': (id: string) => agent.removeOrchestrator(id),
  'agent.setRole': (id: string, role: string) => agent.setRole(id, role),
  'agent.setRuntime': (id: string, runtime: string) => agent.setRuntime(agent.resolveChat(id), runtime),
  'agent.setClaudeRunner': (id: string, runner: string) => agent.setClaudeRunner(agent.resolveChat(id), runner),
  'agent.setAgentName': (id: string, name: string) => nameAgent(dir, agent.resolveChat(id), name),
  'agent.setReports': (ref: string, reports: string[]) => {
    const id = agent.resolveChat(ref)
    const ids = [...new Set((Array.isArray(reports) ? reports : []).map((r) => agent.resolveChat(String(r))))]
    if (ids.includes(id)) throw new Error('An agent can’t report to itself')
    agent.registry.update(id, { reports: ids.length ? ids : undefined })
    return { id, reports: ids }
  },
  'agent.setDirs': (ref: string, dirs: string[]) => {
    const id = agent.resolveChat(ref)
    const cwd = agent.registry.get(id)?.cwd
    const list = [...new Set((Array.isArray(dirs) ? dirs : []).map((d) => String(d).trim().replace(/^~(?=\/|$)/, homedir())).filter((d) => d && d !== cwd))]
    const bad = list.find((d) => !d.startsWith('/'))
    if (bad) throw new Error(`${bad} isn’t an absolute path`)
    agent.registry.update(id, { dirs: list.length ? list : undefined })
    return { id, dirs: list }
  },
  'agent.setOwner': (ref: string, ownerRef: string) => {
    const id = agent.resolveChat(ref)
    const owner = agent.resolveChat(ownerRef)
    if (id === owner) throw new Error('An agent can’t own itself')
    agent.registry.update(id, { coordinator: owner })
    setTaskOwner(dir, id, owner)
    return agent.chats()
  },
  'chats.held': (client: string, chats: string[]) => reportHeld(dir, String(client), Array.isArray(chats) ? chats : []),
  'agent.closeCard': (id: string, stop?: boolean) => closeCard(id, stop === true),
  'cards.list': () => cardList(),
  'cards.dismissed': async () => (demo ? {} : settledDismissed(dir, await sessions.list())),
  'ui.run': async (action: string, args?: unknown[], inline?: boolean) => {
    const value = await uiQueue.run(String(action), args ?? [])
    if (action !== 'ui.screenshot') return value
    const saved = saveShot(value)
    return inline === true ? { ...saved, png: (value as { png: string }).png } : saved
  },
  'ui.next': (poller?: Partial<UiPoller>) => uiQueue.next(poller),
  'ui.done': (id: string, ok: boolean, value: unknown) => uiQueue.done(String(id), ok, value),
  'control.log': (limit?: number) => readControlLog(dir, Number(limit) || 50),
  'cards.dismiss': async (ids: string[], stop?: boolean) => {
    if (!Array.isArray(ids) || !ids.length) throw new Error('cards.dismiss takes a list of card ids')
    return dismissCards(await cardList(), ids.map(String), stop === true, closeCard)
  },
  'agent.searchChats': (query: string, includeArchived: boolean) => agent.searchChats(query, includeArchived),
  'agent.live': (chat?: string) => agent.live(chat ?? undefined),
  'agent.liveWait': (chat?: string, since?: string | null, waitMs?: number) => liveWait(chat ?? undefined, since ?? null, Number(waitMs) || LIVE_WAIT_MAX_MS),
  'agent.statusWait': (chat: string, since?: string | null, waitMs?: number) => statusWaits.wait(String(chat), since ?? null, Number(waitMs) || LIVE_WAIT_MAX_MS),
  'agent.stop': (chat?: string) => agent.stop(chat ?? undefined),
  'attachments.add': async (name: string, bytes: Uint8Array) => {
    const added = await agent.attachments.addConverted(name, bytes)
    if (!away) pushAhead(agent, added.id, name)
    return added
  },
  'attachments.missing': (ids: string[]) => (Array.isArray(ids) ? ids : []).filter((id) => !agent.attachments.has(String(id))),
  'attachments.read': (id: string) => agent.attachments.read(id),
  'attachments.export': async (ref: AttachmentRef, source?: { provider: Provider; id: string }) => exportCopy(ref, await attachmentBytes(ref.id, source)),
  'attachments.saveTo': async (id: string, path: string, source?: { provider: Provider; id: string }) => {
    writeFileSync(path, await attachmentBytes(id, source))
    return path
  },
  'sessions.attachment': (provider: Provider, id: string, attachmentId: string) => (demo ? null : sessions.attachment(provider, id, attachmentId)),
  'files.list': (root: string, path: string) => listDir(root, path),
  'files.read': (root: string, path: string, opts?: ReadOptions) => readFile(root, path, opts),
  'files.write': (root: string, path: string, text: string, was: string) => writeText(root, path, text, was),
  'files.search': (query: string, limit?: number) => searchFiles(query, Math.min(Math.max(Math.floor(Number(limit) || 40), 1), 500)),
  'files.git': (root: string) => gitInfo(root),
  'files.image': (path: string) => readImage(path),
  'files.reveal': (path: string) => revealFolder(path),
  'files.locate': (bases: string[], refs: string[], post?: string) => locateRefs([...postFolders(researchGroups.groups(), post), ...(Array.isArray(bases) ? bases : [])], refs),
  'files.away': (method: string, args: unknown[]) => onAway(method, args),
  'files.document': (path: string) => readDocument(path),
  'files.writeOn': (machine: string, root: string, path: string, text: string, was: string) => (machine === 'devbox' && process.platform === 'darwin' ? awayCall('files.writeOn', ['here', root, path, text, was], 30_000) : writeText(root, path, text, was)),
  'tex.build': (path: string, machine?: string) => texBuild(path, machine),
  'tex.export': (path: string, to?: string, machine?: string) => texExport(path, to, machine),
  'tex.synctex': (path: string, query: unknown, machine?: string) => texSynctex(path, query, machine),
  'tex.inputs': (path: string, machine?: string) => texInputs(path, machine),
  'pdfComments.list': (path: string, machine?: string) => pdfCommentsList(dir, path, machine),
  'pdfComments.add': (path: string, machine: string | undefined, input: unknown) => pdfCommentsAdd(dir, path, machine, input),
  'pdfComments.update': (path: string, machine: string | undefined, id: string, patch: unknown) => pdfCommentsUpdate(dir, path, machine, id, patch),
  'pdfComments.place': (path: string, machine: string | undefined, places: unknown) => pdfCommentsPlace(dir, path, machine, places),
  'speed.view': (range?: unknown) => (demo ? null : speed.view(isSpeedRange(range) ? range : '7d')),
  'sendTrace.lines': (filter?: { chat?: string; nonce?: string }) => traceLines(filter ?? {}),
  'sendTrace.list': async (chat?: string, limit?: number) => {
    const full = typeof chat === 'string' && chat ? (registry().get(chat) ? chat : (registry().read().find((c) => c.id.startsWith(chat))?.id ?? chat)) : undefined
    const f = { chat: full }
    const lines = [...traceLines(f), ...(full && !homeOf(full) ? [] : await homeLinesKept.get(`list:${full ?? ''}`, () => homeTraceLines(f)))]
    return mergeTraces(lines)
      .filter((t) => !full || t.chat.startsWith(full))
      .slice(0, Number(limit) || 20)
  },
  'speed.sends': (q?: SendsQuery) => measure.sends(q ?? {}),
  'speed.link': (q?: { since?: number | string }) => measure.link(q ?? {}),
  'speed.ram': (q?: { since?: number | string }) => measure.ram(q ?? {}),
  'speed.methods': (q?: { since?: number | string }) => measure.methods(q ?? {}),
  'speed.measure': (q?: { since?: number | string }) => measure.view(q ?? {}),
  'measure.local': (since?: unknown, parts?: unknown) => localMeasure(since, parts),
  'sendTrace.get': async (nonce: string) => {
    const local = traceLines({ nonce })
    const kept = homeHops.get(nonce)
    const settled = kept?.some((l) => l.k === 'stdin' || l.k === 'token')
    const there = settled ? kept! : local.some((l) => l.home) ? await homeLinesSoon(nonce) : []
    if (there.length && !settled) {
      homeHops.set(nonce, there)
      if (homeHops.size > 50) homeHops.delete(homeHops.keys().next().value!)
    }
    return mergeTraces([...local, ...(there.length ? there : (kept ?? []))])[0] ?? null
  },
  'sendTrace.mark': (nonce: string, chat: string, hop: SendHop, at?: number, extra?: { note?: string; text?: string }) =>
    traceHop(nonce, chat, hop, { at: Number(at) || undefined, w: 'window', note: extra?.note, text: extra?.text, home: homeOf(chat) ?? undefined }),
  'trace.list': async (q?: TraceQuery) => {
    const query = traceQuery(q)
    const there = cachedAway<TraceSummary[]>(`trace.list:${query.kind ?? ''}:${query.minMs ?? ''}:${query.name ?? ''}:${query.chat ?? ''}:${query.limit ?? ''}:${Math.round(((query.until ?? Date.now()) - (query.since ?? 0)) / 3600_000)}`, 'trace.list', [query])?.filter((t) => !query.since || t.start + t.dur >= query.since)
    const byId = new Map<string, TraceSummary>()
    for (const t of [...listTraces(query), ...sendSummaries(query), ...(there ?? [])]) {
      const had = byId.get(t.trace)
      if (!had) byId.set(t.trace, t)
      else byId.set(t.trace, { ...had, name: had.name.length >= t.name.length ? had.name : t.name, start: Math.min(had.start, t.start), dur: Math.max(had.start + had.dur, t.start + t.dur) - Math.min(had.start, t.start), spans: had.spans + t.spans, ok: had.ok || t.ok })
    }
    return [...byId.values()].sort((a, b) => b.start - a.start).slice(0, query.limit ?? 50)
  },
  'trace.get': async (id: string) => {
    const key = String(id ?? '')
    const m = /^([^:]+):\d+:\d+$/.exec(key)
    if (m) return m[1] === traceHost() ? traceSpans(key) : ((await fromAway<Span[]>('trace.get', [key], 8000)) ?? [])
    const nonce = key.replace(/^send:/, '')
    const kept = settledSends.get(nonce)
    if (kept) return kept
    if (away) return []
    const t = (await handlers['sendTrace.get'](nonce)) as SendTrace | null
    if (!t) return []
    const there = await fromAway<Span[]>('trace.nonce', [nonce, t.at], 4000)
    const turn = turnAfter(t.chat, t.at)
    const spans = sendWaterfall(t, [...nonceSpans(nonce, t.at), ...(there ?? [])], turn)
    const answered = t.hops.some((h) => h.k === 'shown' || h.k === 'token')
    if (answered && (turn.length || Date.now() - t.at > 600_000)) {
      settledSends.set(nonce, spans)
      if (settledSends.size > 200) settledSends.delete(settledSends.keys().next().value!)
    }
    return spans
  },
  'trace.nonce': (nonce: string, at: number) => nonceSpans(String(nonce), Number(at) || Date.now()),
  'trace.top': async (q?: TraceTopQuery) => {
    const x = (q && typeof q === 'object' ? q : {}) as Record<string, unknown>
    const query: TraceTopQuery = {
      ...traceQuery(q),
      by: ['total', 'p95', 'p50', 'max', 'n', 'caller'].includes(x.by as string) ? (x.by as TraceTopQuery['by']) : undefined,
      group: x.group === 'caller' ? 'caller' : undefined,
      names: Array.isArray(x.names) ? x.names.filter((n): n is string => typeof n === 'string').slice(0, 50) : typeof x.names === 'string' ? [x.names] : undefined
    }
    const sortBy = query.by && query.by !== 'caller' ? query.by : 'total'
    const here = query.host && query.host !== traceHost() ? [] : topSpans(query)
    const there = query.host === traceHost() ? null : await fromAway<TraceTopRow[]>('trace.top', [query])
    return [...here, ...(there ?? [])].sort((a, b) => b[sortBy] - a[sortBy]).slice(0, Math.min(query.limit ?? 30, 200))
  },
  'trace.stats': () => ({ here: traceStats(), away: away ? null : (cachedAway<{ here?: TraceStats }>('trace.stats', 'trace.stats', [], 8000, 60_000)?.here ?? null) }),
  'trace.ingest': (spans: unknown) => ingestWindowSpans(spans),
  'journal.write': (text: unknown) => (demo ? { ok: false, bytes: 0, reason: 'demo' } : journal.write(text)),
  'journal.context': () => journal.context(),
  'journal.pin': (text: unknown, note?: unknown, auto?: unknown) => {
    if (demo) throw new Error('The journal is off in demo mode')
    return journal.pin(text, note, auto)
  },
  'history.read': (query?: unknown) => {
    if (!demo && remoteHost() && syncedAgo() > 30_000) void syncHistory(awayCall)
    return readHistory(query)
  },
  'history.warm': () => {
    if (!demo && remoteHost() && syncedAgo() > 30_000) void syncHistory(awayCall)
    return null
  },
  'history.undo': (id: string) => undoEntry(id),
  'history.add': (entry: unknown) => addFromWindow(entry, { client: 'window' }),
  'history.since': (offset: number) => historySince(offset),
  'history.copy': (lines: string[]) => historyCopy(lines),
  'journal.view': () => (demo ? null : journal.view()),
  'journal.between': (from: unknown, to: unknown) => journal.between(Number(from) || 0, Number(to) || Date.now()),
  'journal.profile': (seconds: unknown) => profileBackend(Number(seconds) || 10),
  'journal.heapSnapshot': () => takeHeapSnapshot(),
  'journal.heapSnapshots': () => heapSnapshots(),
  'journal.heapDiff': (a?: unknown, b?: unknown) => heapDiff(a, b),
  'stats.view': (range?: unknown) => (demo ? null : usageStats.view(isSpeedRange(range) ? range : '7d')),
  'tools.view': async () => (demo ? null : slimTools(await toolsViewKept.get('', () => toolStats.view()))),
  'tools.calls': async (name: unknown) => (demo || typeof name !== 'string' ? null : toolCalls(await toolsViewKept.get('', () => toolStats.view()), name)),
  'discover.scan': (fresh?: unknown) => (demo ? null : discover.scan(fresh === true)),
  'discover.tools': () => discover.tools(),
  'discover.install': (name: unknown) => discover.install(name),
  'life.view': () => (demo ? null : lifeView()),
  'life.search': (q: unknown) => (demo ? [] : lifeSearch(q)),
  'life.get': (uids: unknown) => (demo ? [] : lifeGet(uids)),
  'life.sync': (feed?: unknown) => (demo ? [] : syncX(feed)),
  'life.importXArchive': (path: unknown) => (demo ? null : importXArchive(path)),
  'life.xSignIn': () => (demo ? null : xSignIn()),
  'life.useBraveSession': () => (demo ? null : useBraveSession()),
  'life.dashboard': () => (demo ? null : lifeDashboard.view()),
  'life.collect': () => (demo ? null : lifeDashboard.collect().then(() => lifeDashboard.view())),
  'life.writeRead': () => (demo ? null : lifeDashboard.writeRead()),
  'life.importHealth': (path?: unknown) => (demo ? null : importHealth(lifeStore(), path)),
  'lifeMetrics.local': () => (demo ? null : collectLocal()),
  'releases.view': (fresh?: unknown, offset?: unknown, limit?: unknown, headersOnly?: unknown) => releases.view(fresh === true, offset, limit, headersOnly),
  'releases.prs': (tag: unknown) => releases.prs(tag),
  'vision.commits': (days?: unknown) => (demo ? [] : remoteHost() ? awayRead(`vision.commits:${String(days ?? '')}`, () => awayCall('vision.commits', [days], 30_000) as Promise<unknown>) : projectCommits(days)),
  'snapshots.list': (pr: unknown) => releases.snapshots(pr),
  'snapshots.read': (pr: unknown, file: unknown) => releases.snapshotHtml(pr, file),
  'tools.local': async () => {
    await toolStats.index.refresh()
    return { name: hostname(), calls: toolStats.index.calls(), files: toolStats.index.files, names: chatNames() }
  },
  'speed.review': () => (demo ? null : speed.start('manual')),
  'speed.chat': () => speed.chat(dir),
  'link.path': () => linkPath(remoteHost()),
  'link.macRoute': () => (away ? (macRouter?.view() ?? null) : remoteHost() ? awayCall('link.macRoute', [], 15_000) : null),
  'sentinel.view': () => sentinel.view(),
  'sentinel.history': (opts: unknown) => sentinel.history(opts),
  'sentinel.chat': () => sentinel.chat(),
  'sentinel.test': (cls: unknown) => sentinel.test(cls),
  'sentinel.tick': async () => (await sentinel.tick(), sentinel.view()),
  'sentinel.ping': () => ({ pid: process.pid, at: new Date().toISOString() }),
  'sentinel.remote': () => sentinel.remote(),
  'sentinel.heal': async (what: unknown) => {
    if (what !== 'away') throw new Error('sentinel.heal takes "away"; restart the dev preview with preview.restart')
    return { started: await reviveAway('Sentinel asked') }
  },
  'speed.setAuto': (on: boolean) => speed.setAuto(on === true),
  'speed.setAct': (on: boolean) => speed.setAct(on === true),
  'speed.setLoop': (on: boolean) => speed.loop.setOn(on === true),
  'speed.sendSuggestion': (id: string, index: number) => speed.sendSuggestion(String(id), Number(index)),
  'lean.view': () => (demo ? null : lean.view()),
  'lean.chat': () => lean.chat(),
  'lean.loop': () => lean.loop(true),
  'lean.setLoop': (on: boolean) => lean.setLoop(on === true),
  'research.view': () => (demo ? null : onResearchHost('research.view', [], () => research.view())),
  'research.review': () => (demo ? null : onResearchHost('research.review', [], () => researchGroups.start('venture'), 180_000)),
  'research.groups': () => (demo ? null : onResearchHost('research.groups', [], () => researchGroups.view())),
  'research.reviewGroup': (id: string) => (demo ? null : onResearchHost('research.reviewGroup', [String(id)], () => researchGroups.start(String(id)), 180_000)),
  'research.setTheorist': (patch: { owner?: string; scope?: string[] | null }) => {
    if (demo) throw new Error('Theorist is not part of the demo')
    return onResearchHost('research.setTheorist', [patch], () => researchGroups.setTheorist(patch ?? {}))
  },
  'knowledge.summary': () => (demo ? null : knowledge.summary()),
  'knowledge.theory': (seq: number) => (demo ? null : knowledge.theory(Number(seq))),
  'kb.list': () => kbList(),
  'kb.read': (id: unknown) => kbReadPost(id, 'kb.read'),
  'kb.readView': (id: unknown) => kbReadPost(id, 'kb.readView'),
  'kb.readMany': (ids: unknown) => kbReadManyMirrored(ids),
  'kb.search': (query: unknown, limit?: unknown) => onKbHost([], 'kb.search', [query, limit], () => kb.search(query, Number(limit) || 30)),
  'kb.write': (id: unknown, content: unknown, author: unknown, reason: unknown, chat?: unknown) => onKbHost(noKbInDemo, 'kb.write', [id, content, author, reason, chat], () => kb.write(id, content, author, reason, chat)),
  'kb.remove': (id: unknown, author: unknown, reason: unknown) => onKbHost(noKbInDemo, 'kb.remove', [id, author, reason], () => kb.remove(id, author, reason)),
  'kb.history': (id?: unknown, limit?: unknown) => onKbHost([], 'kb.history', [id, limit], () => kb.history(id || undefined, Number(limit) || 100), 'kb.history'),
  'kb.diff': (sha: unknown, id?: unknown) => onKbHost('', 'kb.diff', [sha, id], () => kb.diff(sha, id || undefined), 'kb.diff'),
  'kb.at': (id: unknown, sha: unknown) => onKbHost(null, 'kb.at', [id, sha], () => kb.at(id, sha), 'kb.at'),
  'kb.revert': (id: unknown, sha: unknown, author: unknown, reason?: unknown) => onKbHost(noKbInDemo, 'kb.revert', [id, sha, author, reason], () => kb.revert(id, sha, author, reason)),
  'kb.data': (path: unknown) => kbDataRead(path),
  'kb.writeData': (path: unknown, content: unknown, author: unknown, reason: unknown) => onKbHost(noKbInDemo, 'kb.writeData', [path, content, author, reason], () => kb.writeData(path, content, author, reason)),
  'kb.asset': (id: unknown, path: unknown) => onKbHost(null, 'kb.asset', [id, path], () => kb.asset(id, path)),
  'kb.import': (source?: unknown) => onKbHost(noKbInDemo, 'kb.import', [source], () => kb.importFrontier(source, 'Owner')),
  'kb.bundle': () => (demo ? noKbInDemo() : kb.bundle()),
  'kb.comments': (post?: unknown) => kbCommentsRead(post),
  'kb.comment': (post: unknown, anchor: unknown, text: unknown, kind?: unknown, by?: unknown, chat?: unknown, to?: unknown) =>
    onCommentHost('kb.comment', [post, anchor, text, kind, by, chat, to], () => addComment(post, anchor, text, kind, by ?? 'Owner', chat ?? null, to)),
  'kb.commentReply': (post: unknown, id: unknown, text: unknown, by?: unknown, chat?: unknown, to?: unknown) =>
    onCommentHost('kb.commentReply', [post, id, text, by, chat, to], () => replyComment(post, id, text, by ?? 'Owner', chat ?? null, to)),
  'kb.commentResolve': (post: unknown, id: unknown, resolved?: unknown, by?: unknown) => onCommentHost('kb.commentResolve', [post, id, resolved, by], () => kbComments.resolve(post, id, resolved, by ?? 'Owner')),
  'kb.commentEdit': (post: unknown, id: unknown, reply: unknown, text: unknown, by?: unknown) => onCommentHost('kb.commentEdit', [post, id, reply, text, by], () => kbComments.edit(post, id, reply, text, by ?? 'Owner')),
  'kb.commentDelete': (post: unknown, id: unknown, by?: unknown, reply?: unknown) => onCommentHost('kb.commentDelete', [post, id, by, reply], () => kbComments.remove(post, id, by ?? 'Owner', reply)),
  'kb.commentRestore': (post: unknown, id: unknown, by?: unknown, reply?: unknown) => onCommentHost('kb.commentRestore', [post, id, by, reply], () => kbComments.restore(post, id, by ?? 'Owner', reply)),
  'tracks.list': () => (demo ? [] : tracks.list()),
  'tracks.view': (id: string, fresh?: boolean) => (demo ? null : tracks.view(id, fresh === true)),
  'tracks.evidence': (ref: string) => (demo ? null : tracks.evidence(ref)),
  'tracks.verdicts': (refs: string[]) => (demo ? {} : tracks.verdicts(refs)),
  'tracks.validate': (id: string, verdict: 'saturated' | 'not_saturated', note: string, by: string) => (demo ? noKbInDemo() : tracks.validate(id, 'internal', verdict, note, by)),
  'tracks.reopen': (id: string, reason: string, by: string) => (demo ? noKbInDemo() : tracks.reopen(id, reason, by)),
  'tracks.audit': (id: string) => (demo ? noKbInDemo() : tracks.audit(id)),
  'tracks.audits': (id: string) => (demo ? { audits: [] } : tracks.audits(id)),
  'tracks.mentions': (ref: string) => (demo ? [] : tracks.mentions(ref)),
  'repo.log': (from: string, to: string) => {
    if (![from, to].every((s) => /^[0-9a-f]{7,40}$/.test(s))) throw new Error('repo.log takes two commit hashes')
    const out = execFileSync('git', ['-C', repo, 'log', '--format=%H%x1f%s', '-n', '50', `${from}..${to}`], { encoding: 'utf8', timeout: 5000 })
    const slug = repositoryFromRemote(repo)
    return out
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [sha, subject] = l.split('\x1f')
        const pr = subject.match(/\(#(\d+)\)$/)
        const n = pr ? Number(pr[1]) : null
        return { sha, subject: pr ? subject.slice(0, pr.index).trim() : subject, pr: n, url: n !== null && slug ? `https://github.com/${slug}/pull/${n}` : null, chat: n !== null ? shipChatOf(n) : null }
      })
  },
  'repo.graph': (limit?: number) => gitGraph(repo, Number(limit) || 80),
  'repo.change': (target: { path?: string; sha?: string }) => gitChange(repo, target ?? {}),
  'repo.files': () => {
    if (tracked && Date.now() - tracked.at < 30_000) return tracked.files
    const files = execFileSync('git', ['-C', repo, 'ls-files'], { encoding: 'utf8', timeout: 5000, maxBuffer: 32 * 1024 * 1024 }).split('\n').filter(Boolean)
    tracked = { at: Date.now(), files }
    return files
  },
  'gridex.api': (path: string, unit?: string | null) => (demo ? null : gridex.api(String(path), unit == null ? null : String(unit))),
  'compute.config': () => (demo ? null : compute.config()),
  'compute.board': (path: string, query?: Record<string, unknown>) => (demo ? null : compute.board(String(path), query ?? {})),
  'skypilot.view': () => (demo ? null : skyView()),
  'r2.volumes': (force?: boolean) => (demo ? null : r2Volumes.view(force === true)),
  'skypilot.last': () => (demo ? null : skyHost() ? skyAwayLast : skypilot.last()),
  'skypilot.boxes': () => (demo ? {} : boxMetrics.view()),
  'skypilot.startServer': () => skyAct('skypilot.startServer', [], () => skypilot.startServer()),
  'skypilot.launch': (spec) => skyAct('skypilot.launch', [spec], () => skypilot.launch(spec)),
  'skypilot.launchJob': (spec) => skyAct('skypilot.launchJob', [spec], () => skypilot.launchJob(spec)),
  'skypilot.down': (name) => skyAct('skypilot.down', [name], () => skypilot.down(name)),
  'skypilot.cancelJob': (id) => skyAct('skypilot.cancelJob', [id], () => skypilot.cancelJob(id)),
  'resources.view': () => (demo ? null : resources.view()),
  'resources.headless': () => (demo ? null : headlessView()),
  'watchdog.view': () => (demo ? [] : watchdog.view()),
  'agent.restartRunner': (chat: string) => agent.restartRunner(chat),
  'agent.ensureRunner': (chat: string) => (demo || typeof chat !== 'string' || !chat ? undefined : ensureRunnerFor(agentCfg, chat, undefined, true)),
  'agent.held': () => (demo ? [] : heldView(agentCfg.dir)),
  'agent.releaseHeld': (chat?: string) => (demo ? [] : releaseHeld(agentCfg, typeof chat === 'string' && chat ? chat : 'all')),
  'boat.sync': () => (demo ? { ok: false, reason: 'Demo mode' } : boat.sync()),
  'venture.view': () => (demo ? null : ventureView(ventureRoot(), () => sessions.list(), () => ventureHealth.view())),
  'venture.flow': (force?: boolean) => (demo ? null : existsSync(ventureRoot()) ? { health: ventureHealth.view(), flow: ventureFlow.view(force === true), sources: ventureSources.view(force === true), site: ventureSite.view(force === true), r2: ventureR2.view(force === true), stats: ventureStats.view(), root: ventureRoot() } : null),
  'wsl.watch': (since?: number, full?: boolean) => (demo ? null : wslMonitor.watch(Number(since) || 0, full !== false)),
  'wsl.view': () => (demo ? null : wslMonitor.view()),
  'wsl.history': (range?: number) => (demo ? null : wslMonitor.history(Number(range) || 120)),
  'venture.log': (id: LogId) => (demo ? null : ventureHealth.log(id)),
  'venture.follow': (id: LogId) => {
    if (demo) throw new Error('Venture is not part of the demo')
    const cmd = ventureHealth.followCommand(id).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    execFileSync('osascript', ['-e', `tell application "Terminal" to do script "${cmd}"`, '-e', 'tell application "Terminal" to activate'])
    return true
  },
  'venture.terminal': (kind: LogId | 'shell', cols: number, rows: number) => {
    if (demo) throw new Error('Venture is not part of the demo')
    return terminals.open(ventureHealth.sshCommand, ventureHealth.terminalArgs(kind, cols, rows))
  },
  'terminal.local': (cols: number, rows: number, cwd?: string) => {
    if (demo) throw new Error('The terminal runs a real shell, so it isn’t part of the demo')
    return openLocalShell(terminals, Number(cols), Number(rows), typeof cwd === 'string' ? cwd : undefined)
  },
  'terminal.look': () => ghosttyLook(),
  'terminal.resize': (id: string, cols: number, rows: number) => terminals.resize(String(id), Number(cols), Number(rows)),
  'terminal.read': (id: string, from: number, wait?: number) => terminals.read(String(id), Number(from) || 0, Number(wait) || 0),
  'terminal.write': (id: string, data: string) => terminals.write(String(id), String(data)),
  'terminal.close': (id: string) => terminals.close(String(id)),
  'terminal.meta': (meta: TerminalMeta) => terminalContext.setMeta(meta),
  'terminal.list': () => terminalContext.list(),
  'terminal.tail': (tab?: string, lines?: number) => terminalContext.read(tab ?? undefined, lines ?? undefined),
  'venture.watchdog': () => (demo ? null : ventureWatchdog.view()),
  'agents.byName': (names: string[]): Record<string, string> => {
    const want = new Set((Array.isArray(names) ? names : []).map(String))
    const out: Record<string, string> = {}
    const named = agentNames(dir, repo)
    for (const c of agent.registry.read()) {
      const n = named[c.id]?.name
      if (!c.archived && n && want.has(n) && !out[n]) out[n] = c.id
    }
    return out
  },
  'venture.orchestrator': (): Orchestrator | null => {
    if (demo) return null
    const o = ensureOrchestrator(dir, ventureRoot())
    const tasks = readTasks(dir).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    return { id: o.id, root: ventureRoot(), members: o.members.map((c) => ({ id: c.id, title: c.title ?? c.id, repo: memberSpec(c)?.repo ?? null, tasks: tasks.filter((t) => t.coordinator === c.id).slice(0, 20).map((t) => t.id) })) }
  },
  'inbox.view': () => (demo ? null : inboxView(dir, repo, ensureJarvis(dir), isWorking, targets(), false, true)),
  'agents.notes': (ref: string) => {
    if (demo) return null
    const id = agentId(ref)
    return homeOf(id) ? awayNotes(id) : readNotes(dir, id)
  },
  'agents.setNotes': (ref: string, section: string, text: string, by?: string) => {
    if (demo) throw new Error('Demo mode changes nothing')
    const id = agentId(ref)
    const who = typeof by === 'string' && by.trim() ? by.trim().slice(0, 60) : 'Owner'
    if (!homeOf(id)) return writeNotes(dir, id, section, text, who)
    staleNotes(id)
    return awayCall('agents.setNotes', [id, section, text, who], 30_000)
  },
  'agents.restoreNotes': (ref: string, section: string, at: string) => {
    if (demo) throw new Error('Demo mode changes nothing')
    const id = agentId(ref)
    if (!homeOf(id)) return restoreNotes(dir, id, section, at, 'Owner')
    staleNotes(id)
    return awayCall('agents.restoreNotes', [id, section, at], 30_000)
  },
  'agents.goals': async () => {
    if (demo) return {}
    const here = allGoals(dir)
    if (!remoteHost()) return here
    const there = (await awayRead('agents.goals', () => awayCall('agents.goals', [], 30_000)).catch(() => ({}))) as Record<string, string>
    const reg = registry()
    const out: Record<string, string> = {}
    for (const [id, g] of Object.entries(here)) if (!reg.get(id)?.home) out[id] = g
    for (const [id, g] of Object.entries(there ?? {})) if (reg.get(id)?.home) out[id] = g
    return out
  },
  'waiting.backfill': async () => {
    if (demo) return { found: [] }
    const here = backfillWaiting(dir)
    const there = !away && remoteHost() ? (((await awayCall('waiting.backfill', [], 120_000).catch(() => null)) as { found?: typeof here } | null)?.found ?? []) : []
    for (const f of there) staleNotes(f.chat)
    return { found: [...here, ...there] }
  },
  'agents.profile': (ref: string, limit?: number) => (demo ? null : agentProfile(dir, repo, ensureJarvis(dir), isWorking, targets(), String(ref ?? ''), Number(limit) || undefined)),
  'projects.status': () =>
    demo
      ? null
      : projectsStatus({
          dir,
          chats: registry().read(),
          rows: inboxView(dir, repo, ensureJarvis(dir), isWorking, targets(), true).rows,
          tasks: readTasks(dir),
          messages: readMessages(dir),
          handled: readHandled(dir),
          working: isWorking,
          board: async (id) => (await handlers['tickets.list'](id)) as TicketView[],
          runlog: () => runlog.full()
        }),
  'projects.set': (id: string, patch: ProjectSettings) => (demo ? Promise.reject(new Error('Demo mode changes nothing')) : setProjectSettings(dir, String(id ?? ''), patch)),
  'projects.resolve': (id: string) => (demo ? Promise.reject(new Error('Demo mode changes nothing')) : resolveDecision(dir, String(id ?? ''))),
  'inbox.read': (chat: string) => (demo ? null : markRead(dir, chat)),
  'inbox.unread': (chat: string) => (demo ? null : markUnread(dir, chat)),
  'avatars.view': () => ({ icons: demo ? [] : iconNames(), picks: demo ? {} : readPicks(dir) }),
  'avatars.icons': (names: string[]) => (demo ? {} : iconData(Array.isArray(names) ? names : [])),
  'paper.document': (since?: number) => paperDocument(dir, typeof since === 'number' ? since : undefined),
  'paper.edit': (operations: unknown, actor?: string, strict?: boolean) => (demo ? Promise.reject(new Error('Demo mode changes nothing')) : paperEdit(dir, operations, actor, { strict: strict !== false })),
  'avatars.set': (name: string, icon: string | null) => {
    const picks = setPick(dir, name, icon)
    if (process.platform === 'darwin' && process.env.HARNESS_AWAY !== '1' && awayHost()) void awayCall('avatars.set', [name, icon]).catch(() => {})
    return picks
  },
  'avatars.me': () => (demo ? null : myPicture()),
  'themes.list': () => listThemes(),
  'themes.load': (id: string) => loadTheme(id),
  'jarvis.view': async () => {
    if (demo) return null
    const view = jarvisView(dir, repo, isWorking)
    if (!homeOf(view.id)) return view
    const there = (await awayRead('jarvis.view', () => awayCall('jarvis.view', [], 30_000))) as JarvisView
    return { ...view, memory: there.memory }
  },
  'jarvis.forget': (id: string) => {
    if (!homeOf(ensureJarvis(dir))) return forgetNote(dir, String(id))
    staleAwayReads((k) => k === 'jarvis.view')
    return awayCall('jarvis.forget', [String(id)])
  },
  'code.graph': () => (demo ? Promise.reject(new Error('the Code view reads the real repo, so demo mode doesn’t show it')) : code.view()),
  'code.live': () => (demo ? null : code.liveEdits()),
  'code.file': (path: string) => (demo ? [] : code.fileHistory(path)),
  'diagram.view': async () => {
    if (demo) return null
    const local = readTasks(dir)
    const done = ticketsOf(dir, (t) => t.column === 'done' && !!t.chat).map((t) => t.chat!)
    const homed = new Set([...new Set(local.map((t) => t.coordinator))].filter((c) => homeOf(c)))
    const theirs = new Map<string, Task>()
    await Promise.all(
      [...homed].map(async (c) => {
        const [ts, tk] = await Promise.all([
          Promise.resolve(handlers['coordinator.tasks'](c, true)).catch(() => null) as Promise<Task[] | null>,
          Promise.resolve(handlers['tickets.list'](c)).catch(() => null) as Promise<TicketView[] | null>
        ])
        for (const t of Array.isArray(ts) ? ts : []) theirs.set(t.id, t)
        for (const t of Array.isArray(tk) ? tk : []) if (t.column === 'done' && t.chat) done.push(t.chat)
      })
    )
    const tasks = local.map((t) => (homed.has(t.coordinator) && theirs.get(t.id)) || t)
    const ids = new Set(local.map((t) => t.id))
    for (const t of theirs.values()) if (!ids.has(t.id)) tasks.push(t)
    const doneTickets = new Set(tasks.filter((t) => done.some((c) => c && t.id.startsWith(c))).map((t) => t.id))
    const theorist = remoteHost()
      ? await Promise.resolve(onResearchHost('research.groups', [], () => null) as Promise<{ groups?: { reviews: JudgeReview[] }[] } | null>)
          .then((v) => mergedReviews((v?.groups ?? []).map((g) => g.reviews)))
          .catch(() => [])
      : researchGroups.reviews()
    return diagramView({ dir, repo, working: isWorking, logOf: (id) => sessionLog(id), judges: { speed: () => speed.reviews(), research: () => theorist }, tasks, doneTickets })
  },
  'companies.view': async () => {
    if (demo) return null
    const view = await diagramOnceAtATime()
    const chats = registry().read()
    const out = companiesFrom(view?.nodes ?? [], companyLeads(chats, harnessCoordinator(chats, repo)?.id ?? null), new Set(chats.filter((c) => c.archived).map((c) => c.id)))
    for (const c of out.companies) void companyHomeSoon(c.id).catch(() => undefined)
    return out
  },
  'companies.home': (id: string) => (demo ? null : companyHomeSoon(String(id ?? ''))),
  'jarvis.locateSend': (call: string) => (demo ? null : agent.locateSend(String(call))),
  'jarvis.locateCall': (chat: string, call: string) => (demo ? null : agent.locateCall(String(chat), String(call))),
  'agent.locateMessage': (to: string, text: string, after: string | null) => (demo ? null : agent.locateMessage(String(to), String(text ?? ''), after ? String(after) : null)),
  'agent.locateSender': (from: string, text: string) => (demo ? null : agent.locateSender(String(from), String(text ?? ''))),
  'messages.search': (q: MessageQuery) => (demo ? null : searchMessages(dir, repo, q && typeof q === 'object' ? q : {})),
  'transcripts.search': (raw: TranscriptQuery) => {
    if (demo) return null
    const q = raw && typeof raw === 'object' ? raw : { query: String(raw ?? '') }
    const here = () => searchHere(sessions, registry().read(), Object.fromEntries(Object.entries(agentNames(dir, repo)).map(([id, n]) => [id, n.name])), machineName, q)
    const host = remoteHost()
    const remote = away ? { name: 'mac', call: (r: TranscriptQuery) => macCall('transcripts.search', [r]) } : host ? { name: host, call: (r: TranscriptQuery) => awayCall('transcripts.search', [r], 60_000) } : null
    return searchEverywhere(here, machineName, remote, q)
  },
  'messages.asSent': (from: string, text: string) => (demo ? null : messageAsSent(dir, repo, String(from ?? ''), String(text ?? ''))),
  'agent.forward': (r: ForwardRequest) => (demo ? Promise.reject(new Error('Demo mode sends nothing')) : forwardFromWindow(agentCfg, sessions, r)),
  'iteration.get': () => {
    const s = readIteration(dir)
    return { all: s.all, chats: Object.keys(s.chats) }
  },
  'iteration.set': (chat: string, on: boolean) => (demo ? Promise.reject(new Error('Demo mode changes nothing')) : setIteration(dir, String(chat ?? ''), !!on)),
  'reactions.list': (chat: string) => reactionsOf(dir, String(chat ?? '')),
  'reactions.toggle': (r: ReactRequest) => (demo ? Promise.reject(new Error('Demo mode changes nothing')) : toggleReaction(dir, r)),
  'pins.list': (chat: string) => pinsOf(dir, String(chat ?? '')),
  'pins.set': (r: PinRequest) => (demo ? Promise.reject(new Error('Demo mode changes nothing')) : setPin(dir, r)),
  'applications.list': () => (demo ? Promise.reject(new Error('Venture applications aren’t part of the demo')) : listApplications(dir)),
  'applications.read': (id: string) => (demo ? Promise.reject(new Error('Venture applications aren’t part of the demo')) : readApplication(dir, String(id ?? ''))),
  'applications.add': (row: ApplicationInput) => (demo ? Promise.reject(new Error('Demo mode changes nothing')) : addApplication(dir, row)),
  'applications.update': (id: string, patch: unknown) => (demo ? Promise.reject(new Error('Demo mode changes nothing')) : updateApplication(dir, String(id ?? ''), patch)),
  'applications.remove': (id: string) => (demo ? Promise.reject(new Error('Demo mode changes nothing')) : removeApplication(dir, String(id ?? ''))),
  'applications.forms': () => (demo ? Promise.reject(new Error('Venture applications aren’t part of the demo')) : Promise.resolve(listForms(dir))),
  'applications.qa': () => (demo ? Promise.reject(new Error('Venture applications aren’t part of the demo')) : listQa(dir)),
  'applications.qaUpdate': (id: string, patch: unknown) => (demo ? Promise.reject(new Error('Demo mode changes nothing')) : updateQa(dir, String(id ?? ''), patch)),
  'applications.qaAdd': (input: unknown) => (demo ? Promise.reject(new Error('Demo mode changes nothing')) : addQa(dir, input)),
  'applications.qaRemove': (id: string) => (demo ? Promise.reject(new Error('Demo mode changes nothing')) : removeQa(dir, String(id ?? ''))),
  'applications.attach': (id: string, path: string | null) => (demo ? Promise.reject(new Error('Demo mode changes nothing')) : attachApplication(dir, String(id ?? ''), path)),
  'learnNotes.list': () => (demo ? normaliseNotes(null) : learnNotes.list(dir)),
  'learnNotes.rev': () => (demo ? 0 : learnNotes.rev(dir)),
  'learnNotes.pin': (r: PinNoteRequest) => (demo ? Promise.reject(new Error('Demo mode changes nothing')) : learnNotes.pin(dir, r)),
  'learnNotes.update': (c: NoteChange) => (demo ? Promise.reject(new Error('Demo mode changes nothing')) : learnNotes.update(dir, c)),
  'learnNotes.remove': (id: string) => (demo ? Promise.reject(new Error('Demo mode changes nothing')) : learnNotes.remove(dir, id)),
  'learnNotes.restore': (id: string) => (demo ? Promise.reject(new Error('Demo mode changes nothing')) : learnNotes.restore(dir, id)),
  'learnNotes.folder': (f: FolderOp) => (demo ? Promise.reject(new Error('Demo mode changes nothing')) : learnNotes.folder(dir, f)),
  'research.orchestrator': () => null,
  'compute.orchestrator': () => null,
  'venture.watchdogEnabled': (enabled: boolean) => (demo ? null : ventureWatchdog.setEnabled(enabled === true)),
  'agent.spawn': (parent: string, a: SpawnArgs) => {
    const { task, retry, warnings } = spawnAgent(agentCfg, String(parent), a ?? {})
    return { id: task.id, title: task.title, state: task.state, ...(retry ? { retry } : {}), ...(warnings.length ? { warnings } : {}) }
  },
  'agent.home': (id: string, home?: string | null) => (home === undefined ? { home: agent.registry.get(id)?.home ?? null } : agent.setHome(id, home)),
  'away.adopt': (entry: ManagedChat, started: boolean, task: Task | null, carried?: { jarvisMemory?: JarvisNote[] }) => agent.adoptMoved(entry, started === true, task ?? null, carried ?? {}),
  'away.takeTickets': (coordinator: string) => takeTickets(dir, (t) => t.coordinator === coordinator),
  'away.ticketTool': (coordinator: string, by: 'agent' | 'coordinator', self: string | null, name: string, a: Record<string, unknown>) => {
    const c = registry().get(String(coordinator))
    if (!c || c.home) throw new Error('That coordinator doesn’t live on this backend')
    return callTicketTool(dir, String(coordinator), by === 'agent' ? 'agent' : 'coordinator', self ? String(self) : null, String(name), a && typeof a === 'object' ? a : {})
  },
  'away.taskTool': (coordinator: string, name: string, a: Record<string, unknown>) => {
    if (name !== 'send_to_task' && name !== 'close_task') throw new Error(`${name} isn’t forwarded`)
    if (!away && name !== 'close_task') throw new Error('away.taskTool’s send_to_task runs on the away backend, for a task whose chat lives there')
    const args = a && typeof a === 'object' ? a : {}
    const task = readTasks(dir).find((t) => t.id === String(args.task ?? '') || t.id.startsWith(String(args.task ?? '-')))
    if (!task || registry().get(task.id)?.home) throw new Error('That task’s chat doesn’t live on this backend')
    return taskTool(agentCfg, String(coordinator), name, args)
  },
  'away.release': (id: string) => agent.releaseMoved(id),
  'away.startTask': (coordinator: string, a: { title?: unknown; brief?: unknown; folder?: unknown; model?: unknown; done?: unknown; effort?: unknown }) => {
    if (away) throw new Error('away.startTask runs on the Mac’s backend, not the away one')
    if (!registry().get(String(coordinator))?.home) throw new Error('that coordinator isn’t homed on the away backend, as far as the Mac knows')
    return startTask(agentCfg, String(coordinator), String(a?.title ?? ''), String(a?.brief ?? ''), typeof a?.folder === 'string' ? a.folder : undefined, [], 'mac', typeof a?.model === 'string' ? a.model : undefined, a?.done, typeof a?.effort === 'string' ? a.effort : undefined)
  },
  'away.announce': (entries: ManagedChat[], tasks: Task[]) => {
    const host = away ? null : awayHost()
    if (!host) return 0
    const started = Array.isArray(tasks) ? tasks : []
    upsertTasks(dir, started, `relay:${host}`)
    const leads = [...new Set(started.map((t) => t?.coordinator).filter((c): c is string => typeof c === 'string'))]
    const refresh = () => leads.forEach((c) => (staleAwayReads((k) => k.includes(JSON.stringify(c))), markHomedChanged(c)))
    for (const ms of [0, 400, 1500]) setTimeout(refresh, ms).unref()
    return upsertStubs(dir, Array.isArray(entries) ? entries : [], host)
  },
  'away.directory': (entries: ManagedChat[], home: string, moved?: { tasks?: Task[]; tickets?: Ticket[] }) => {
    upsertStubs(dir, Array.isArray(entries) ? entries : [], String(home))
    const pushed = Array.isArray(moved?.tasks) ? moved.tasks : []
    upsertTasks(dir, pushed, 'relay:mac')
    const seeded = seedTickets(dir, moved?.tickets ?? [])
    const own = ownChats()
    const ids = new Set(own.map((c) => c.id))
    const pushedOpen = new Set(pushed.flatMap((t) => (t?.state && t.state !== 'closed' ? [t.id] : [])))
    return { entries: own.map(shareable), tasks: readTasks(dir).filter((t) => ids.has(t.id) || (t.state === 'closed' && pushedOpen.has(t.id))), seeded }
  },
  'away.relayIn': (items: RelayItem[]) => applyRelayed(Array.isArray(items) ? items : []),
  'away.relayTake': () => pendingOut(dir),
  'away.relayAck': (ids: string[]) => ackOut(dir, Array.isArray(ids) ? ids.map(String) : []),
  'notify.send': (notice: Notice) => sendNotice(agentCfg, notice)
}

function applyRelayed(items: RelayItem[]): string[] {
  const done: string[] = []
  const reg = registry()
  const there = away ? MAC_HOME : awayHost()
  for (const it of items) {
    try {
      if (there && Array.isArray(it.senders) && it.senders.length) upsertStubs(dir, it.senders, there)
      if (it.kind === 'enqueue') {
        const here = reg.get(it.chat)
        if (!here || here.home) console.error(`relay: dropped a message for ${it.chat}, which isn’t this backend’s chat`)
        else {
          it.attachments.forEach((a, i) => it.files[i] && agent.attachments.add(a.name, Buffer.from(it.files[i], 'base64')))
          enqueue(agentCfg, it.chat, it.text, it.attachments, undefined, it.from, it.also ?? {})
        }
      } else if (it.kind === 'post') importMessage(dir, it.m)
      else if (it.kind === 'handled' && !away) markHandled(dir, Array.isArray(it.ids) ? it.ids.map(String) : [])
    } catch (e) {
      console.error(`relay: ${it.kind} ${it.id}: ${(e as Error).message}`)
    }
    done.push(it.id)
  }
  return done
}

let lastDirectory = ''
let lastDirectoryAt = 0

async function relayTick(withDirectory: boolean): Promise<void> {
  const host = remoteHost()
  if (!host) return
  const out = pendingOut(dir)
  if (out.length) ackOut(dir, (await awayCall('away.relayIn', [out], 120_000)) as string[])
  const incoming = (await awayCall('away.relayTake', [], 120_000)) as RelayItem[]
  if (incoming.length) await awayCall('away.relayAck', [applyRelayed(incoming)])
  if (!withDirectory) return
  const own = ownChats().map(shareable)
  const sum = createHash('sha1').update(JSON.stringify(own)).digest('hex')
  const same = sum === lastDirectory && Date.now() - lastDirectoryAt < 10 * 60_000
  const homed = new Set(registry().read().flatMap((c) => (c.home === host ? [c.id] : [])))
  const tasks = readTasks(dir).filter((t) => homed.has(t.id) || homed.has(t.coordinator))
  const tickets = ticketsOf(dir, (t) => homed.has(t.coordinator))
  const there = (await awayCall('away.directory', [same ? [] : own, MAC_HOME, { tasks, tickets }], 60_000)) as { entries: ManagedChat[]; tasks: Task[]; seeded?: string[] }
  const seeded = new Set(there.seeded ?? [])
  if (seeded.size) takeTickets(dir, (t) => seeded.has(t.id) && homed.has(t.coordinator))
  if (!same) lastDirectoryAt = Date.now()
  lastDirectory = sum
  upsertStubs(dir, there.entries, host)
  upsertTasks(dir, there.tasks ?? [], `relay:${host}`)
}

const AWAY_CHAT_ARG: Partial<Record<BackendMethod, number>> = {
  'agent.view': 1, 'agent.recalled': 0, 'agent.send': 3, 'agent.live': 0, 'agent.stop': 0, 'agent.context': 0, 'agent.prewarm': 0, 'agent.restartRunner': 0, 'agent.ensureRunner': 0, 'agent.releaseHeld': 0,
  'agent.takeOverWaiting': 0, 'agent.geminiQuota': 0, 'agent.claudeOptions': 0, 'agent.claudeModel': 0, 'agent.autoCompact': 0, 'agent.rewind': 0,
  'tickets.list': 0, 'tickets.create': 0, 'tickets.update': 0, 'tickets.remove': 0, 'tickets.restore': 0, 'coordinator.tasks': 0, 'sessions.running': 1,
  'board.view': 0, 'board.thread': 0, 'board.act': 0, 'groups.view': 0, 'groups.skip': 0
}
async function madeWhereChatsRun<T extends { entries: ManagedChat[] }>(method: BackendMethod, args: unknown[], here: () => T): Promise<T> {
  const host = away || demo ? null : remoteHost()
  if (!host) return here()
  const made = (await awayCall(method, args, 60_000)) as T
  upsertStubs(dir, made.entries, host)
  return made
}
const AWAY_MESSAGE = new Set<string>(['agent.remove', 'agent.update', 'agent.sendNow', 'agent.retry', 'agent.discard'])
const AWAY_READS = new Set<string>(['groups.view', 'agent.recalled', 'tickets.list', 'sessions.running', 'coordinator.tasks', 'agent.view', 'agent.live', 'agent.context', 'agent.claudeOptions'])
const FRESH_AFTER_WRITE_MS = 1500
type AwayCopy = { at?: number; value?: unknown; fetching?: Promise<unknown>; stale?: boolean; written?: boolean }
const awayReads = new Map<string, AwayCopy>()
const staleAwayReads = (pick: (key: string) => boolean) => {
  for (const [k, e] of awayReads)
    if (pick(k)) {
      e.stale = true
      if (k.startsWith('agent.claudeOptions:')) e.written = true
    }
}
function keptAway(key: string, here: Map<string, { at?: number; value?: unknown }>): { value: unknown; at: number } | null {
  const own = firstAnswers.copy(key)
  if (own || !key.startsWith('agent.context:')) return own
  const other = key.replace(/,(true|false)\]$/, (_, b: string) => `,${b === 'true' ? 'false' : 'true'}]`)
  if (other === key) return null
  const e = here.get(other)
  return e?.at !== undefined && e.value !== undefined ? { value: e.value, at: e.at } : firstAnswers.copy(other)
}
function awayRead(key: string, call: () => Promise<unknown>, answerWhileFirstFetch?: () => unknown): Promise<unknown> {
  const e: AwayCopy = awayReads.get(key) ?? {}
  awayReads.set(key, e)
  const fetch = () =>
    (e.fetching ??= call()
      .then((value) => {
        e.value = value
        e.at = Date.now()
        e.stale = false
        firstAnswers.keepCopy(key, value)
        return value
      })
      .finally(() => (e.fetching = undefined)))
  if (e.at === undefined && taken) {
    const kept = keptAway(key, awayReads)
    if (kept) {
      e.value = kept.value
      e.at = kept.at
      e.stale = true
    }
  }
  if (e.at !== undefined && e.written) {
    e.written = false
    const kept = e.value
    return Promise.race([fetch().catch(() => kept), new Promise((done) => setTimeout(() => done(kept), FRESH_AFTER_WRITE_MS))])
  }
  if (e.at !== undefined) {
    void fetch().catch(() => undefined)
    return Promise.resolve(e.value)
  }
  if (answerWhileFirstFetch && taken) {
    void fetch().catch(() => undefined)
    return Promise.resolve(answerWhileFirstFetch())
  }
  return fetch()
}
const NOTES_FIRST_MS = 80
function awayNotes(id: string): Promise<unknown> {
  const key = `agents.notes:${id}`
  const read = awayRead(key, () => awayCall('agents.notes', [id], 30_000))
  if (awayReads.get(key)?.at !== undefined) return read
  let timer: NodeJS.Timeout | undefined
  const local = new Promise((done) => (timer = setTimeout(() => done(readNotes(dir, id)), NOTES_FIRST_MS)))
  return Promise.race([read.catch(() => readNotes(dir, id)), local]).finally(() => clearTimeout(timer))
}
function warmAwayNotes(): void {
  if (demo || !remoteHost()) return
  const ids = registry().read().filter((c) => c.home).map((c) => c.id)
  const next = () => {
    const id = ids.shift()
    if (id) void awayRead(`agents.notes:${id}`, () => awayCall('agents.notes', [id], 30_000)).catch(() => undefined).finally(next)
  }
  for (let i = 0; i < 4; i++) next()
}
if (!demo) setTimeout(() => warmAwayNotes(), 10_000).unref?.()
const homeOf = (chat: unknown): string | null => (typeof chat === 'string' && remoteHost() ? (registry().get(chat)?.home ?? null) : null)
const homeHops = new Map<string, SendTraceLine[]>()

const archKept = swrCache<Awaited<ReturnType<typeof archView>>>(30_000, 8)
const archViewKept = (periodMs: number) =>
  archKept.get(String(periodMs), () =>
    Promise.resolve(
      archView(
        {
          remote: remoteHost,
          fromAway: (since, until) => fromAway<HostSamples>('architecture.samples', [since, until], 20_000),
          lines: (since) => measure.lines(since),
          links: (since) => measure.link({ since })
        },
        periodMs
      )
    )
  )
if (!demo) setTimeout(() => void archViewKept(86_400_000).catch(() => undefined), 8_000).unref?.()
const toolsViewKept = swrCache<Awaited<ReturnType<typeof toolStats.view>>>(5_000, 1)
const homeLinesKept = swrCache<SendTraceLine[]>(1500, 200)
const companyHomeKept = swrCache<unknown>(20_000, 100)
function companyHomeSoon(id: string): Promise<unknown> {
  return companyHomeKept.get(id, async () => {
    if (process.platform === 'darwin' && awayHost()) return awayCall('companies.home', [id], 30_000)
    const chats = registry().read()
    return companyHomeOf(chats, id, harnessCoordinator(chats, repo)?.id ?? null, (pid) => kb.read(pid))
  })
}
const diagramKept = swrCache<DiagramView | null>(10_000, 1)
const diagramOnceAtATime = () => diagramKept.get('view', () => handlers['diagram.view']() as Promise<DiagramView | null>)
if (!demo) setTimeout(() => void diagramOnceAtATime().catch(() => undefined), 5_000).unref?.()
function homeLinesSoon(nonce: string): Promise<SendTraceLine[]> {
  const key = `get:${nonce}`
  const load = () => homeTraceLines({ nonce }, 3000, 'send')
  const first = homeLinesKept.get(key, load)
  return Promise.race([first, new Promise<SendTraceLine[]>((r) => setTimeout(() => r([]), 30))])
}

async function homeTraceLines(filter: { chat?: string; nonce?: string }, waitMs = 4000, lane: 'away' | 'send' = 'away'): Promise<SendTraceLine[]> {
  if (away || !awayHost()) return []
  let timer: NodeJS.Timeout | undefined
  try {
    const call = awayCall('sendTrace.lines', [filter], waitMs, lane).then((v) => (v as SendTraceLine[] | null) ?? [])
    const late = new Promise<SendTraceLine[]>((r) => (timer = setTimeout(() => r([]), waitMs)))
    return await Promise.race([call.catch(() => []), late])
  } finally {
    clearTimeout(timer)
  }
}

const HOMED_VIEWS = new Set<string>(['agent.view', 'agent.live', 'agent.context'])
const HOMED_FRESH_MS = 8000
const HOMED_RUNNING_FRESH_MS = 1000
const HOMED_WAIT_MS = 4000
const HOMED_AGED_WAIT_MS = 150
type HomedEntry = { chat: string; at?: number; asked?: number; hash?: string; wire?: string; value?: unknown; bytes?: number; fetching?: Promise<void>; fetchingFrom?: number }
const homedPolls = new Map<string, HomedEntry>()
const homedChanged = new Map<string, number>()
const statusNews = new Map<string, { at: number; status: Partial<AgentStatus> }>()
const withStatus = (e: HomedEntry, key: string, status: Partial<AgentStatus>, at: number) => {
  if (!key.startsWith('agent.view:') || !e.value || typeof e.value !== 'object') return
  const old = (e.value as { status?: AgentStatus }).status
  if (old?.sessionId && status.sessionId && old.sessionId !== status.sessionId) return
  e.wire ??= e.hash
  e.value = { ...(e.value as object), status: { ...old, ...status } }
  e.hash = `s:${at}:${e.wire ?? ''}`
}
function homedStatusNews(chat: string, status: Partial<AgentStatus>): void {
  const at = Date.now()
  statusNews.set(chat, { at, status })
  if (statusNews.size > 50) statusNews.delete(statusNews.keys().next().value as string)
  for (const [key, e] of homedPolls)
    if (e.chat === chat && e.value !== undefined) {
      withStatus(e, key, status, at)
      e.asked = at
    }
}
const statusWatching = new Set<string>()
let awayStatusWait: boolean | null = null
function watchHomedStatus(chat: string): void {
  if (statusWatching.has(chat) || awayStatusWait === false || !remoteHost()) return
  statusWatching.add(chat)
  void (async () => {
    let since: string | null = null
    let misses = 0
    try {
      while (Date.now() - (hotHomed.get(chat) ?? 0) < HOT_MS && homeOf(chat)) {
        try {
          const r = (await awayCall('agent.statusWait', [chat, since, LIVE_WAIT_MAX_MS], LIVE_WAIT_MAX_MS + 15_000, 'send')) as LiveAnswer<Partial<AgentStatus>>
          awayStatusWait = true
          misses = 0
          if (r.value && r.hash !== since) homedStatusNews(chat, r.value)
          since = r.hash
        } catch (e) {
          if (/unknown backend method/.test((e as Error).message)) return void (awayStatusWait = false)
          await new Promise((r) => setTimeout(r, Math.min(10_000, 1000 * 2 ** misses++)))
        }
      }
    } finally {
      statusWatching.delete(chat)
    }
  })()
}
const HOT_MS = 3 * 60_000
const hotHomed = new Map<string, number>()
const homedLane = (chat: string): AwayLane => (Date.now() - (hotHomed.get(chat) ?? 0) < HOT_MS ? 'hot' : 'away')
const markHomedChanged = (chat: unknown) => {
  if (typeof chat === 'string') homedChanged.set(chat, Date.now())
  else for (const e of homedPolls.values()) homedChanged.set(e.chat, Date.now())
}
let awayPolls: boolean | null = null
function homedPoll(inner: string, args: unknown[], since: string | undefined): Promise<unknown> | null {
  const at = AWAY_CHAT_ARG[inner as BackendMethod]
  if (!HOMED_VIEWS.has(inner) || at === undefined || !homeOf(args[at])) return null
  const key = `${inner}:${JSON.stringify(args)}`
  const e = homedPolls.get(key) ?? { chat: String(args[at]) }
  homedPolls.set(key, e)
  const changed = () => homedChanged.get(e.chat) ?? 0
  const running = () => !!(e.value as { status?: { running?: boolean } } | undefined)?.status?.running
  const fresh = () => e.asked !== undefined && e.asked >= changed() && Date.now() - e.asked < (running() ? HOMED_RUNNING_FRESH_MS : HOMED_FRESH_MS)
  const fetchOnce = async (): Promise<void> => {
    const asked = Date.now()
    const lane: AwayLane = e.asked === undefined || asked - e.asked > HOMED_FRESH_MS ? 'hot' : homedLane(e.chat)
    if (awayPolls !== false) {
      try {
        let r = (await awayCall('poll.ifChanged', [inner, args, e.wire ?? e.hash, inner === 'agent.view'], 30_000, lane)) as { hash: string; bytes?: number; value?: unknown; patch?: ViewPatch }
        awayPolls = true
        if (r.patch) {
          const rebuilt = applyPatch(e.value, r.patch, r.hash)
          r = rebuilt === null ? ((await awayCall('poll.ifChanged', [inner, args, undefined], 30_000, lane)) as typeof r) : { hash: r.hash, bytes: r.bytes, value: rebuilt }
        }
        if ('value' in r) e.value = r.value
        if (r.bytes !== undefined) e.bytes = r.bytes
        e.hash = r.hash
        e.wire = undefined
        const news = statusNews.get(e.chat)
        if (news && news.at > asked) withStatus(e, key, news.status, news.at)
        e.at = Date.now()
        e.asked = Math.max(asked, e.asked ?? 0)
        return
      } catch (err) {
        if (!/unknown backend method/.test((err as Error).message)) throw err
        awayPolls = false
      }
    }
    const value = await (handlers[inner as BackendMethod] as (...a: unknown[]) => unknown)(...args)
    e.value = value
    e.hash = hash64(value)
    e.at = Date.now()
    e.asked = asked
  }
  const fetch = (): Promise<void> => {
    if (e.fetching && (e.fetchingFrom ?? 0) >= changed()) return e.fetching
    const p = (e.fetching ?? Promise.resolve()).catch(() => undefined).then(fetchOnce)
    e.fetching = p
    e.fetchingFrom = Date.now()
    void p
      .catch(() => undefined)
      .finally(() => {
        if (e.fetching === p) e.fetching = undefined
      })
    return p
  }
  const answer = () => (e.hash === since ? { hash: e.hash } : { hash: e.hash, bytes: e.bytes, value: e.value })
  const oldAnswer = () => {
    const value = inner === 'agent.view' && e.value && typeof e.value === 'object' ? { ...e.value, old: true } : e.value
    return { hash: `old:${e.hash}`, bytes: e.bytes, value }
  }
  const waitFresh = (): Promise<unknown> =>
    new Promise((done) => {
      const aged = (e.asked ?? 0) >= changed()
      const slow = setTimeout(() => done(oldAnswer()), aged ? HOMED_AGED_WAIT_MS : HOMED_WAIT_MS)
      fetch().then(
        () => {
          kept()
          clearTimeout(slow)
          done(answer())
        },
        () => {
          clearTimeout(slow)
          done(oldAnswer())
        }
      )
    })
  const kept = () => {
    if (e.value === undefined) return
    if (inner === 'agent.view') keepAwayView(args, e.value)
    else firstAnswers.keepCopy(key, e.value)
  }
  if (e.at === undefined && inner !== 'agent.view' && taken) {
    const saved = keptAway(key, homedPolls)
    if (saved) {
      e.value = saved.value
      e.hash = `saved:${hash64(saved.value)}`
      e.at = saved.at
    }
  }
  if (e.at !== undefined) {
    if (inner === 'agent.view' && !fresh()) return waitFresh()
    void fetch().then(kept, () => undefined)
    return Promise.resolve(answer())
  }
  if (inner === 'agent.view') {
    const wide = widerHomedView(e.chat, Number(args[0]) || SNAPSHOT_ITEMS)
    if (wide) {
      void fetch().then(kept, () => undefined)
      const hash = `wide:${hash64(wide)}`
      return Promise.resolve(hash === since ? { hash } : { hash, value: wide })
    }
  }
  if (inner === 'agent.view' && taken) {
    const saved = savedAwayView(args)
    if (saved) {
      void fetch().then(kept, () => undefined)
      const hash = `saved:${hash64(saved.value)}`
      return Promise.resolve(hash === since ? { hash } : { hash, bytes: saved.bytes, value: saved.value })
    }
  }
  return fetch().then(() => (kept(), answer()))
}

function widerHomedView(chat: string, want: number): unknown {
  for (const [key, o] of homedPolls) {
    if (o.chat !== chat || !key.startsWith('agent.view:') || !o.value || typeof o.value !== 'object') continue
    const v = o.value as { items?: unknown[]; omitted?: number }
    if (!Array.isArray(v.items) || v.items.length < want) continue
    const items = v.items.slice(-want)
    return { ...v, items, omitted: (v.omitted ?? 0) + v.items.length - items.length, old: true }
  }
  return null
}

async function warmChats(): Promise<void> {
  if (warmingChats) return
  warmingChats = true
  try {
    await warmChatsOnce()
  } finally {
    warmingChats = false
  }
}
let warmingChats = false
async function warmChatsOnce(): Promise<void> {
  const kept = (c: { id: string; home?: string | null }) => (c.home ? existsSync(awayViewFile([SNAPSHOT_ITEMS, c.id, true])) : sessions.hasSnapshot('claude-code', c.id))
  for (const c of chatsToWarm(agent.registry.read(), Date.now(), kept)) {
    try {
      if (c.home) await homedPoll('agent.view', [SNAPSHOT_ITEMS, c.id, true], undefined)
      else await agent.view(SNAPSHOT_ITEMS, c.id, true)
    } catch {
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
}

const AWAY_VIEWS = join(homedir(), '.neurath', 'cache', 'transcripts')
const awayViewFile = (args: unknown[]) => join(AWAY_VIEWS, `away-${String(args[1]).replace(/[^\w-]/g, '_')}-${Number(args[0]) || 0}${Number(args[3]) > 0 ? `-${Number(args[3])}` : ''}.json`)
const awayViewWritten = new Map<string, number>()
function keepAwayView(args: unknown[], value: unknown): void {
  if (demo || away) return
  const file = awayViewFile(args)
  if (Date.now() - (awayViewWritten.get(file) ?? 0) < 15_000) return
  awayViewWritten.set(file, Date.now())
  const tmp = `${file}.${process.pid}.tmp`
  void mkdir(AWAY_VIEWS, { recursive: true })
    .then(() => writeFile(tmp, JSON.stringify(value)))
    .then(() => rename(tmp, file))
    .catch(() => undefined)
}
function savedAwayView(args: unknown[]): { value: unknown; bytes: number } | null {
  if (demo || away) return null
  const read = (a: unknown[]) => {
    try {
      const text = readFileSync(awayViewFile(a), 'utf8')
      const v = JSON.parse(text) as { status?: unknown; items?: unknown[]; omitted?: number }
      return v && Array.isArray(v.items) ? { v: v as { items: unknown[]; omitted?: number }, bytes: text.length } : null
    } catch {
      return null
    }
  }
  const own = read(args)
  if (own) return { value: { ...own.v, snapshot: true, old: true }, bytes: own.bytes }
  const n = Number(args[0]) || 0
  const big = n > 0 && n < SNAPSHOT_ITEMS ? read([SNAPSHOT_ITEMS, ...args.slice(1)]) : null
  if (!big) return null
  const drop = Math.max(0, big.v.items.length - n)
  return { value: { ...big.v, items: big.v.items.slice(drop), omitted: (big.v.omitted ?? 0) + drop, snapshot: true, old: true }, bytes: Math.round((big.bytes * (big.v.items.length - drop)) / Math.max(1, big.v.items.length)) }
}
function fromHome(home: string, e: Error): Error {
  if (!(e instanceof AwayRefusal)) return new Error(`Couldn’t reach ${home}, where this chat runs (${e.message.replace(/\.$/, '')}). Try again once ${home} is back.`)
  if (/isn’t one Neurath (manages|runs)/.test(e.message)) return new Error(`This chat runs on ${home}, but ${home} has no record of it, so nothing was done. Ask an agent to move it back to this Mac.`)
  return new Error(e.message)
}
for (const [method, at] of Object.entries(AWAY_CHAT_ARG) as [BackendMethod, number][]) {
  const local = handlers[method]
  handlers[method] = async (...args: unknown[]) => {
    const home = homeOf(args[at])
    if (!home) return local(...args)
    const acts = !HOMED_VIEWS.has(method) && !AWAY_READS.has(method)
    if (acts) {
      const chat = JSON.stringify(args[at])
      staleAwayReads((k) => k.includes(chat))
      markHomedChanged(args[at])
    }
    if (method === 'agent.send') {
      traceHop(args[2], args[at], 'mac', { home })
      hotHomed.set(String(args[at]), Date.now())
      watchHomedStatus(String(args[at]))
      const sent = await sendHomed(agent, home, args, local, (e) => fromHome(home, e), (status) => {
        markHomedChanged(args[at])
        if (status) homedStatusNews(String(args[at]), status)
      }).finally(() => markHomedChanged(args[at]))
      if (agent.registry.get(args[at] as string)?.archived) agent.registry.update(args[at] as string, { archived: false })
      return sent
    }
    const call = () =>
      awayCall(method, args)
        .catch((e: Error) => {
          throw fromHome(home, e)
        })
        .finally(() => {
          if (!acts) return
          markHomedChanged(args[at])
          const chat = JSON.stringify(args[at])
          staleAwayReads((k) => k.includes(chat))
        })
    const notCountedYet = method === 'agent.context' ? () => ({ ...agent.chatContext(args[0] as string, false), breakdown: null, error: null }) : undefined
    if (method === 'agent.view' && awayPolls !== false) {
      const r = (await homedPoll(method, args, undefined)?.catch((e: Error) => {
        throw fromHome(home, e)
      })) as { value?: unknown } | null
      if (r && r.value !== undefined) return r.value
    }
    if (AWAY_READS.has(method)) return awayRead(`${method}:${JSON.stringify(args)}`, call, notCountedYet)
    return call()
  }
}
const ownerOf = (id: string): string | null => {
  const home = registry().get(id)?.home
  if (!home) return null
  return away ? (home === MAC_HOME ? home : null) : remoteHost() ? home : null
}
async function atOwner(home: string, id: string, method: string, args: unknown[]): Promise<unknown> {
  staleAwayReads((k) => k.includes(JSON.stringify(id)))
  markHomedChanged(id)
  try {
    return await (away ? macCall(method, args) : awayCall(method, args, 60_000))
  } catch (e) {
    const unreached = away && /needs the Mac|Can’t reach|took over a minute|refused the call/.test((e as Error).message)
    throw away && !unreached ? e : fromHome(home, e as Error)
  } finally {
    markHomedChanged(id)
  }
}
const openHere = (id: string) => !away && agent.status().sessionId === id
const unreachedOwner = new Map<string, number>()
async function archiveFinished(): Promise<{ archived: FinishedWorker[]; deferred: FinishedWorker[] }> {
  const archived: FinishedWorker[] = []
  const deferred: FinishedWorker[] = []
  for (const w of finishedWorkers(dir, isWorking)) {
    const home = ownerOf(w.id)
    if (agent.pending().some((e) => e.sessionId === w.id) || openHere(w.id) || (home && Date.now() - (unreachedOwner.get(w.id) ?? 0) < 600_000)) {
      deferred.push(w)
      continue
    }
    try {
      if (home) {
        await atOwner(home, w.id, 'agent.archiveChat', [w.id, true])
        agent.registry.update(w.id, { archived: true, keepOpen: undefined })
      } else if (!archiveUnlessHeld(dir, w.id)) {
        deferred.push(w)
        continue
      }
    } catch (e) {
      unreachedOwner.set(w.id, Date.now())
      console.error(`auto-archive ${w.id.slice(0, 8)}: ${(e as Error).message}`)
      deferred.push(w)
      continue
    }
    logEvent('agent.autoArchive', { chat: w.id, name: w.name, why: w.why })
    archived.push(w)
  }
  return { archived, deferred }
}
const OPEN_HERE = 'It is the open chat: open another chat first'
{
  const local = handlers['agent.archiveChat']
  handlers['agent.archiveChat'] = async (ref: string, archived: boolean, by?: 'send') => {
    const id = agent.resolveChat(ref)
    const home = ownerOf(id)
    if (!home) return local(id, archived, by)
    if (archived && openHere(id)) throw new Error('This chat is open; open another chat before archiving it')
    await atOwner(home, id, 'agent.archiveChat', [id, archived, by])
    agent.registry.update(id, { archived, keepOpen: archived || by === 'send' ? undefined : true })
    return agent.chats()
  }
  const removal = handlers['agent.removal']
  handlers['agent.removal'] = async (ref: string) => {
    const id = agent.resolveChat(ref)
    const home = ownerOf(id)
    if (!home) return removal(id)
    const r = (await atOwner(home, id, 'agent.removal', [id])) as { blocked: string | null }
    return r && !r.blocked && openHere(id) ? { ...r, blocked: OPEN_HERE } : r
  }
  const remove = handlers['agent.removeOrchestrator']
  handlers['agent.removeOrchestrator'] = async (ref: string) => {
    const id = agent.resolveChat(ref)
    const home = ownerOf(id)
    if (!home) return remove(id)
    if (openHere(id)) throw new Error(`It can’t be removed: ${OPEN_HERE}`)
    const done = await atOwner(home, id, 'agent.removeOrchestrator', [id])
    agent.registry.change((chats) => {
      for (const c of chats) {
        if (c.id === id) c.archived = true
        else if (c.members?.includes(id)) c.members = c.members.filter((m) => m !== id)
      }
    })
    return done
  }
  const rename = handlers['agent.renameChat']
  handlers['agent.renameChat'] = async (ref: string, title: string) => {
    const id = agent.resolveChat(ref)
    const home = ownerOf(id)
    if (!home) return rename(id, title)
    await atOwner(home, id, 'agent.renameChat', [id, title])
    agent.registry.update(id, { title: String(title).trim() })
    renameTask(dir, id, String(title))
    return agent.chats()
  }
  const setRole = handlers['agent.setRole']
  handlers['agent.setRole'] = async (ref: string, role: string) => {
    const id = agent.resolveChat(ref)
    const home = ownerOf(id)
    if (!home) return setRole(id, role)
    await atOwner(home, id, 'agent.setRole', [id, role])
    agent.registry.update(id, { roleTag: String(role).trim() || undefined })
    return agent.chats()
  }
  const setAgentName = handlers['agent.setAgentName']
  handlers['agent.setAgentName'] = async (ref: string, name: string) => {
    const id = agent.resolveChat(ref)
    const home = ownerOf(id)
    if (!home) return setAgentName(id, name)
    await atOwner(home, id, 'agent.setAgentName', [id, name])
    return nameAgent(dir, id, name)
  }
  const setOwner = handlers['agent.setOwner']
  handlers['agent.setOwner'] = async (ref: string, ownerRef: string) => {
    const id = agent.resolveChat(ref)
    const owner = agent.resolveChat(ownerRef)
    const home = ownerOf(id)
    if (!home) return setOwner(id, owner)
    await atOwner(home, id, 'agent.setOwner', [id, owner])
    agent.registry.update(id, { coordinator: owner })
    setTaskOwner(dir, id, owner)
    return agent.chats()
  }
  for (const method of ['agent.claudeModel', 'agent.autoCompact', 'agent.rewind'] as const) {
    const own = handlers[method]
    handlers[method] = async (ref: string, ...rest: unknown[]) => {
      const known = typeof ref === 'string' && !!registry().get(ref)
      const home = typeof ref === 'string' ? (ownerOf(ref) ?? (!away && !known ? awayHost() : null)) : null
      return home ? atOwner(home, ref, method, [ref, ...rest]) : own(ref, ...rest)
    }
  }
}
let awayLiveWait: boolean | null = null
async function liveWait(chat: string | undefined, since: string | null, waitMs: number): Promise<LiveAnswer> {
  const wait = Math.max(0, Math.min(LIVE_WAIT_MAX_MS, waitMs))
  const home = homeOf(chat)
  if (!home) return agent.liveWait(chat, since, wait)
  if (awayLiveWait !== false) {
    try {
      const r = (await awayCall('agent.liveWait', [chat, since, wait], wait + 20_000, 'send')) as LiveAnswer
      awayLiveWait = true
      return r
    } catch (e) {
      if (!/unknown backend method/.test((e as Error).message)) throw fromHome(home, e as Error)
      awayLiveWait = false
    }
  }
  const until = Date.now() + wait
  for (;;) {
    const value = (await handlers['agent.live'](chat)) as LiveReply | null
    const hash = hash64(value ?? null)
    if (hash !== since) return { hash, value }
    if (Date.now() >= until) return { hash }
    await new Promise((r) => setTimeout(r, 300))
  }
}
for (const method of AWAY_MESSAGE as Set<BackendMethod>) {
  const local = handlers[method]
  handlers[method] = async (...args: unknown[]) => {
    try {
      return await local(...args)
    } catch (e) {
      if (!remoteHost() || !/no longer|already been sent|isn’t queued|not queued/i.test((e as Error).message)) throw e
      staleAwayReads((k) => k.startsWith('agent.'))
      markHomedChanged(null)
      return awayCall(method, args).finally(() => markHomedChanged(null))
    }
  }
}
{
  const local = handlers['attachments.read']
  const missing = new Map<string, number>()
  handlers['attachments.read'] = async (id: string) => {
    const here = await local(id)
    if (here || !remoteHost() || Date.now() - (missing.get(id) ?? -Infinity) < 5 * 60_000) return here
    const there = await awayCall('attachments.read', [id]).catch(() => null)
    if (!there) missing.set(id, Date.now())
    return there
  }
}
{
  const local = handlers['sessions.attachment']
  const missing = new Map<string, number>()
  handlers['sessions.attachment'] = async (provider: Provider, id: string, attachmentId: string) => {
    const here = await local(provider, id, attachmentId)
    const key = `${id}:${attachmentId}`
    if (here || !remoteHost() || Date.now() - (missing.get(key) ?? -Infinity) < 5 * 60_000) return here
    const there = await awayCall('sessions.attachment', [provider, id, attachmentId]).catch(() => null)
    if (!there) missing.set(key, Date.now())
    return there
  }
}

cacheViews()
function cacheViews(): void {
  const kept = new Map<string, { at: number; value: unknown }>()
  const flights = new Map<string, Promise<unknown>>()
  let epoch = 0
  const load = (key: string, keepAs: string, run: () => unknown): Promise<unknown> => {
    const had = flights.get(key)
    if (had) return had
    const started = epoch
    const p = Promise.resolve()
      .then(run)
      .then((value) => {
        if (started === epoch && settled(value)) {
          kept.delete(keepAs)
          kept.set(keepAs, { at: Date.now(), value })
          keepNewest(kept, VIEW_CACHE_MAX)
        } else if (started === epoch) kept.delete(keepAs)
        return value
      })
      .finally(() => flights.delete(key))
    flights.set(key, p)
    p.catch(() => undefined)
    return p
  }
  const drop = () => {
    epoch++
    kept.clear()
  }
  for (const method of Object.keys(handlers) as BackendMethod[]) {
    const local = handlers[method]
    if (cachesView(method)) {
      handlers[method] = (...args: unknown[]) => {
        const run = () => local(...args)
        if (wantsFresh(method, args)) return load(`${viewKey(method, args)}#fresh`, viewKey(method, args.map((a, i) => (i === FRESH_ARG[method] ? false : a))), run)
        const key = viewKey(method, args)
        const k = kept.get(key)
        const step = viewStep(k?.at, Date.now())
        if (step === 'miss') return load(key, key, run)
        if (step === 'stale') void load(key, key, run).catch(() => undefined)
        return Promise.resolve(k!.value)
      }
    } else if (invalidatesViews(method, tierOf(method, []))) {
      handlers[method] = (...args: unknown[]) => {
        drop()
        const out = local(...args)
        return out instanceof Promise ? out.finally(drop) : out
      }
    }
  }
}

let chatsPoll: { at: number; key: string; value: Promise<ChatSummary[]> } | null = null
function polledChats(): Promise<ChatSummary[]> {
  const key = `${statKey(join(dir, 'chats.json'))}|${statKey(join(dir, 'state.json'))}`
  if (chatsPoll && chatsPoll.key === key && Date.now() - chatsPoll.at < 1000) return chatsPoll.value
  const value = agent.chats().then((list) => {
    const names = agentNames(dir, repo)
    const chains = rolloverChains(readTasks(dir))
    return list.map((c) => {
      const chain = chains.get(c.id)
      const head = chain?.[0]
      const agent = names[head ?? c.id]?.name ?? names[c.id]?.name
      return { ...c, ...(agent ? { agent } : {}), ...(chain ? (head === c.id ? { earlier: chain.slice(1) } : { rolledInto: head }) : {}) }
    })
  })
  const entry = { at: Date.now(), key, value }
  chatsPoll = entry
  value.catch(() => chatsPoll === entry && (chatsPoll = null))
  return value
}

async function closeCard(id: string, stop: boolean): Promise<unknown> {
  const managed = managedChat(id, await agent.chats())
  const chat = managed?.id
  const running = async () => !!chat && managedChat(id, await agent.chats())?.running === true
  if (stop && (await running())) {
    agent.stop(chat)
    for (let i = 0; i < 40 && (await running()); i++) await new Promise((r) => setTimeout(r, 250))
    if (await running()) throw new Error('It didn’t stop; try again')
  }
  const updatedAt = (await sessions.list()).find((s) => s.id === id)?.updatedAt
  let closed: unknown = null
  const task = chat ? readTasks(dir).find((t) => t.id === chat) : undefined
  if (task) closed = task.state === 'closed' ? null : await closeTaskLive(agentCfg, task.coordinator, task.id, 'Closed from its card')
  else if (managed && !managed.archived && !managed.active) await handlers['agent.archiveChat'](managed.id, true)
  recordDismissed(dir, [{ id, updatedAt }])
  return closed
}

async function cardList() {
  if (demo) return []
  const [list, chats, load] = await Promise.all([sessions.list(), polledChats(), resources.view().catch(() => null)])
  return listCards(dir, withNeurathTitles(list, agent.registry.read()), chats, load, readTasks(dir))
}

async function attachmentBytes(id: string, source?: { provider: Provider; id: string }): Promise<Buffer> {
  const stored = agent.attachments.bytes(id)
  if (stored) return stored
  const logged = source && !demo ? await sessions.attachment(source.provider, source.id, id) : null
  if (logged) return Buffer.from(logged.data, 'base64')
  throw new Error('This file isn’t in Neurath’s attachment store or the session log any more')
}

const argAfter = (flag: string) => process.argv[process.argv.indexOf(flag) + 1]
const exitAfter = (run: Promise<unknown>, brief: boolean) =>
  run.then(
    () => process.exit(0),
    (e) => {
      console.error(brief && e instanceof Error ? e.message : e)
      process.exit(1)
    }
  )
if (process.argv.includes('--trajectory')) exitAfter(trajectoryCommand(process.argv.slice(process.argv.indexOf('--trajectory') + 1).join(' ')), true)
else if (process.argv.includes('--speed')) exitAfter(speedCommand(argAfter('--speed')), true)
else if (process.argv.includes('--tasks-mcp')) exitAfter(serveTasksMcp(argAfter('--tasks-mcp'), agentConfig()), false)
else if (process.argv.includes('--agent-runner')) exitAfter(runAgentQueue(argAfter('--agent-runner')), false)
else {
  if (!demo) logEvent('backend.start', { pid: process.pid, ppid: process.ppid, bundle: process.argv[1] ?? null, loadMs: Math.round(performance.now()) })
  serve()
}

const testDelays = new Map(
  (process.env.HARNESS_TEST_DELAYS ?? '')
    .split(',')
    .filter(Boolean)
    .map((d) => [d.split('=')[0], Number(d.split('=')[1])] as const)
)

function parentPort(): Pick<Electron.ParentPort, 'postMessage'> & { on(event: 'message', fn: (e: { data: unknown }) => void): unknown } {
  if (process.parentPort) return process.parentPort
  if (away) return { on: () => undefined, postMessage: () => undefined }
  if (!process.send) throw new Error('the backend runs as a child of Neurath, not on its own')
  process.on('disconnect', () => process.exit(0))
  return { on: (_event, fn) => process.on('message', (data) => fn({ data })), postMessage: (msg) => process.send!(msg) }
}

function leaveWhenReplaced(): void {
  if (!process.parentPort) return
  const file = join(homedir(), '.neurath', `backend-${process.ppid}.pid`)
  try {
    writeFileSync(file, String(process.pid))
  } catch {
    return
  }
  setInterval(() => {
    let current = ''
    try {
      current = readFileSync(file, 'utf8').trim()
    } catch {
      return
    }
    if (current && current !== String(process.pid)) {
      console.error(`backend ${process.pid}: backend ${current} replaced it, so it leaves`)
      process.exit(0)
    }
  }, 5000).unref()
}

const warmup = (() => {
  const first = new Map<string, number>()
  const early: number[] = []
  let logged = false
  return {
    done(method: string, ms: number): void {
      if (logged) return
      const at = performance.now()
      if (!first.has(method)) first.set(method, ms)
      if (at < 10_000) early.push(ms)
      if (at < 60_000) return
      logged = true
      const sorted = [...early].sort((a, b) => a - b)
      const slow = [...first].sort((a, b) => b[1] - a[1]).slice(0, 12)
      if (!demo) logEvent('backend.warm', { pid: process.pid, first: Object.fromEntries(slow), calls10s: early.length, p50ms10s: sorted[Math.floor(sorted.length / 2)] ?? null, maxMs10s: sorted[sorted.length - 1] ?? null })
    }
  }
})()

const UNCHANGED_KEEP_MS = 10
const unchanged = (v: unknown) => !!v && typeof v === 'object' && 'hash' in v && !('value' in v) && !('patch' in v) && !('items' in v)
function traceCall(method: string, args: unknown[], caller: HistoryCaller | undefined, run: () => Promise<unknown>): Promise<unknown> {
  if (!traceEnabled()) return run()
  const t0 = performance.now()
  if (caller?.client === 'headless') return run().finally(() => countCall('rpc', `headless ${method}`, performance.now() - t0))
  const inner = method === 'poll.ifChanged' && typeof args[0] === 'string' ? args[0] : null
  const name = inner ? `poll ${inner}` : method
  const chatAt = AWAY_CHAT_ARG[(inner ?? method) as BackendMethod]
  const callArgs = inner ? (Array.isArray(args[1]) ? args[1] : []) : args
  const chat = chatAt !== undefined && typeof callArgs[chatAt] === 'string' ? (callArgs[chatAt] as string) : undefined
  const attrs: SpanAttrs = { argB: approxBytes(args, 16_384) }
  if (chat) attrs.ch = chat
  if (method === 'agent.send' && typeof args[2] === 'string') attrs.n = args[2]
  if (caller?.agent) attrs.ag = caller.agent
  else if (caller?.client && caller.client !== 'window') attrs.c = caller.client
  return traced('rpc', name, attrs, run, (v, ms): SpanAttrs | null => {
    if (method === 'poll.batch') {
      const items = Array.isArray(v) ? (v as { ok: boolean; value?: unknown }[]) : []
      if (ms < UNCHANGED_KEEP_MS && items.every((i) => i.ok && unchanged(i.value))) return null
      return { items: items.length, changed: items.filter((i) => !unchanged(i.value)).length }
    }
    if (inner) {
      if (unchanged(v)) return ms < UNCHANGED_KEEP_MS ? null : { changed: 0 }
      const bytes = (v as { bytes?: unknown }).bytes
      return { changed: 1, ...(typeof bytes === 'number' ? { replyB: bytes } : {}) }
    }
    return { replyB: approxBytes(v) }
  })
}

const settledSends = new Map<string, Span[]>()
const warmTried = new Map<string, { at: number; tries: number }>()
let warming = false
async function warmSends(): Promise<void> {
  if (warming) return
  warming = true
  try {
    const now = Date.now()
    const due = sendSummaries({ kind: 'send', since: now - 3600_000, limit: 50 }).filter((s) => {
      const tried = s.nonce ? warmTried.get(s.nonce) : undefined
      return s.nonce && s.ok && !settledSends.has(s.nonce) && now - s.start > 20_000 && (!tried || (tried.tries < 2 && now - tried.at > 120_000))
    })
    for (const s of due.slice(0, 3)) {
      warmTried.set(s.nonce!, { at: now, tries: (warmTried.get(s.nonce!)?.tries ?? 0) + 1 })
      await (handlers['trace.get'] as (id: string) => Promise<unknown>)(s.trace).catch(() => undefined)
    }
    if (warmTried.size > 500) for (const k of [...warmTried.keys()].slice(0, 250)) warmTried.delete(k)
  } finally {
    warming = false
  }
}
const traceQuery = (q: unknown): TraceQuery => {
  const x = (q && typeof q === 'object' ? q : {}) as Record<string, unknown>
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
  return { kind: SPAN_KINDS.includes(x.kind as SpanKind) ? (x.kind as SpanKind) : undefined, name: str(x.name), chat: str(x.chat), host: str(x.host), since: num(x.since), until: num(x.until), minMs: num(x.minMs), limit: num(x.limit) }
}

const awayCache = new Map<string, { at: number; v: unknown }>()
const awayLoading = new Set<string>()
function cachedAway<T>(key: string, method: string, args: unknown[], ms = 8000, freshMs = 15_000): T | null {
  const hit = awayCache.get(key)
  if ((!hit || Date.now() - hit.at > freshMs) && !awayLoading.has(key) && remoteHost()) {
    awayLoading.add(key)
    void fromAway<T>(method, args, ms)
      .then((v) => {
        if (v === null) return
        awayCache.delete(key)
        awayCache.set(key, { at: Date.now(), v })
        if (awayCache.size > 40) awayCache.delete(awayCache.keys().next().value!)
      })
      .finally(() => awayLoading.delete(key))
  }
  return (hit?.v as T | undefined) ?? null
}

async function fromAway<T>(method: string, args: unknown[], ms = 3000): Promise<T | null> {
  if (!remoteHost()) return null
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([awayCall(method, args, ms) as Promise<T>, new Promise<null>((r) => (timer = setTimeout(() => r(null), ms)))])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

const traceLogs = new Map<string, { path: string | null; at: number }>()
function chatLogs(): { chat: string; path: string }[] {
  const out: { chat: string; path: string }[] = []
  const now = Date.now()
  for (const c of agent.registry.read()) {
    if (c.archived) continue
    let hit = traceLogs.get(c.id)
    if (!hit || (!hit.path && now - hit.at > 300_000)) traceLogs.set(c.id, (hit = { path: sessionLog(c.id), at: now }))
    if (hit.path) out.push({ chat: c.id, path: hit.path })
  }
  return out
}

const chatsVersions = new WeakMap<object, Versioned>()

function serve() {
  const port = parentPort()
  let active = false
  const dispatch = (method: string, args: unknown[], caller?: HistoryCaller): Promise<unknown> => traceCall(method, args, caller, () => dispatchCall(method, args, caller))
  const dispatchCall = async (method: string, args: unknown[], caller?: HistoryCaller): Promise<unknown> => {
    if (method === 'poll.batch') {
      const items = (Array.isArray(args[0]) ? args[0] : []) as unknown[]
      return Promise.all(
        items.map((a) =>
          dispatch('poll.ifChanged', Array.isArray(a) ? a : [], caller).then(
            (value) => ({ ok: true, value }),
            (e: unknown) => ({ ok: false, error: e instanceof Error ? e.message : String(e) })
          )
        )
      )
    }
    if (method === 'poll.ifChanged') {
      const [inner, innerArgs, since, patchable] = args as [string, unknown[], string | undefined, boolean | 'list' | undefined]
      if (inner === 'poll.ifChanged') throw new Error('poll.ifChanged asks another method')
      const homed = homedPoll(inner, Array.isArray(innerArgs) ? innerArgs : [], since)
      if (homed) return homed
      const began = performance.now()
      const value = await dispatch(inner, Array.isArray(innerArgs) ? innerArgs : [], caller)
      if (patchable === 'list' && Array.isArray(value)) return listAnswer(`${inner}:${JSON.stringify(innerArgs)}`, value, since)
      const versioned = versionOf(value, inner === 'agent.chats' ? chatsVersions : new WeakMap())
      const { json, hash } = versioned
      if (hash === since || patchable !== true) {
        const reply = ifChangedReply(versioned, since, value)
        return inner === 'agent.view' ? { ...reply, ms: Math.round(performance.now() - began) } : reply
      }
      const key = `${inner}:${JSON.stringify(innerArgs)}`
      const patch = since ? patchFrom(key, since, value) : null
      keepSent(key, hash, value)
      return patch ? { hash, bytes: json.length, patch } : { hash, bytes: json.length, value }
    }
    if (method === 'history.add') return addFromWindow(args[0], caller ?? { client: 'window' })
    const handler = handlers[method as BackendMethod]
    if (!handler) throw new Error(`unknown backend method ${method}`)
    const delay = testDelays.get(method)
    if (delay) await new Promise((r) => setTimeout(r, delay))
    const start = performance.now()
    try {
      return await (demo ? handler(...args) : recorded(method, args, caller ?? { client: 'window' }, () => firstAnswers.run(method, args, async () => handler(...args), taken)))
    } finally {
      const ms = method === 'agent.liveWait' ? Math.round(agent.liveWaitWork()) : Math.round(performance.now() - start)
      if (taken) journal.callDone(method, ms, callSource(caller))
      if (method !== 'agent.liveWait') warmup.done(method, ms)
    }
  }
  const transcriptSkipsPollGate = (method: string, args: unknown[]) => method === 'poll.ifChanged' && args[0] === 'agent.view'
  const gated = (method: string, args: unknown[], caller?: HistoryCaller): Promise<unknown> =>
    isPoll(method) && !transcriptSkipsPollGate(method, args) ? inPollSlot(() => dispatch(method, args, caller)) : dispatch(method, args, caller)
  const activate = () => {
    if (active) return
    active = true
    taken = true
    startLoops(gated)
  }
  port.on('message', async (e) => {
    const data = e.data as BackendRequest | BackendControl
    if ('activate' in data) {
      activate()
      return port.postMessage({ active: true })
    }
    if ('retire' in data) {
      await stopBridge().catch(() => {})
      return port.postMessage({ retired: true })
    }
    const req = data
    rendererCalled()
    let reply: BackendReply
    try {
      reply = { id: req.id, ok: true, value: await gated(req.method, req.args, req.from === 'float' ? { client: 'window', window: 'float' } : undefined) }
    } catch (err) {
      reply = { id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) }
    }
    port.postMessage(reply)
  })
  port.postMessage({ ready: true, standby })
  booted(away ? 'away backend start' : 'backend start', { standby: standby ? 1 : 0 })
  if (!standby) activate()
}

function seedDefaultAgents(): void {
  safe('icons:', () => installBundledIcons(join(__dirname, '..', '..')))
  safe('jarvis:', () => ensureJarvis(dir))
  safe('harness:', () => ensureHarness(dir, repo))
  if (!registry().read().some((c) => c.judge === 'speed' && !c.archived)) void speed.chat(dir).catch((e) => console.error('speed:', e))
  safe('lean:', () => lean.chat())
}

function startLoops(dispatch:(method: string, args: unknown[], caller?: HistoryCaller) => Promise<unknown>): void {
  initHistory({
    call: (m, a) => (handlers[m as BackendMethod] as (...x: unknown[]) => Promise<unknown>)(...a),
    chatName: (id) => agentNames(dir, repo)[id]?.name ?? null,
    chatTitle: (id) => registry().get(id)?.title ?? null,
    chatRole: (id) => registry().get(id)?.roleTag ?? ''
  })
  if (!away && !demo) setInterval(() => void (awayHost() && syncHistory(awayCall)), 120_000).unref()
  if (!away) leaveWhenReplaced()
  if (process.env.HARNESS_BRIDGE !== '0') {
    safe('browser bridge:', () => startBridge(dispatch))
    if (!demo && !away) safe('phone:', startPhone)
  }
  if (!demo) {
    safe('board:', () => startBoard(agentCfg))
    safe('neon timers:', () => startNeonTimers(agentCfg))
    if (!away) safe('life sync:', startLifeSync)
    if (!away) safe('life dashboard:', () => lifeDashboard.start())
    if (!away) setTimeout(() => void discover.installOnStart().catch((e) => console.error('search tools:', e)), 20_000).unref()
    if (!away) safe('default agents:', seedDefaultAgents)
    setInterval(() => safe('held wakes:', () => releaseHeld(agentCfg)), 5_000).unref()
    const spool = () => safe('notify spool:', () => drainSpool(agentCfg))
    setTimeout(spool, 10_000).unref()
    setInterval(spool, 60_000).unref()
    const defaults = () => safe('default sweep:', () => sweepDefaults(agentCfg))
    setTimeout(defaults, 20_000).unref()
    setInterval(defaults, 60_000).unref()
    const stalls = () => safe('stall sweep:', () => { for (const m of postStalls(dir, isWorking)) shareWithJarvis(agentCfg, m) })
    setInterval(stalls, 60_000).unref()
    const cloud = () => void pollCloud(agentCfg).catch((e) => console.error('cloud tasks:', e))
    setTimeout(cloud, 30_000).unref()
    setInterval(cloud, 60_000).unref()
  }
  if (!demo && !away) setTimeout(() => void warmChats(), 45_000).unref()
  if (!demo && !away) setInterval(() => void warmChats(), 5 * 60_000).unref()
  if (!demo && !away) new TurnIngest(chatLogs).start()
  if (!demo && !away) new RunIngest((since) => tracker.endedRuns(since)).start()
  if (!demo && !away) setInterval(() => void warmSends(), 30_000).unref()
  if (!demo && !away) setTimeout(() => void (handlers['trace.stats'] as () => unknown)(), 20_000).unref()
  if (!demo) {
    const bootAt = Date.now()
    const running = readTasks(dir).filter((t) => t.state === 'running').map((t) => t.id)
    if (running.length) setTimeout(() => safe('restart digest:', () => restartDigest(agentCfg, bootAt, running)), RESTART_DIGEST_MS).unref()
  }
  const sweep = () => safe('turn sweep:', () => sweepTurns(agentCfg))
  const sweepEvery = Number(process.env.HARNESS_SWEEP_TICK_MS) || 30_000
  const logMessages = () => void scanMessages(dir, repo).catch((e) => console.error('message log:', e))
  if (!demo) {
    let archiving = false
    const tick = () => {
      if (archiving) return
      archiving = true
      void archiveFinished()
        .catch((e: Error) => console.error(`auto-archive: ${e.message}`))
        .finally(() => (archiving = false))
    }
    setTimeout(tick, 60_000).unref()
    setInterval(tick, 60_000).unref()
  }
  if (away) {
    sweep()
    setInterval(sweep, sweepEvery)
    setInterval(logMessages, 60_000)
    watchdog.start()
    sentinel.startAway()
    macRouter?.start()
    meter?.start()
    if (process.env.HARNESS_RESEARCH_GROUPS !== '0') {
      const theorist = () => void researchGroups.tick().catch((e) => console.error('research groups:', e))
      setTimeout(theorist, 90_000)
      setInterval(theorist, 60_000)
    }
    console.log(`${new Date().toISOString()} away backend ${process.pid} serving ${dir}`)
  } else if (!demo) {
    sessions.watch()
    resources.start()
    watchdog.start()
    sentinel.start()
    meter?.start()
    const remeasure = () => void measure.view({ since: '6h' }).catch((e) => console.error('speed measure:', e))
    setTimeout(remeasure, 90_000).unref()
    setInterval(remeasure, 5 * 60_000).unref()
    speed.measured = () => measureText(measure.latest)
    speed.measuredView = () => measure.latest
    void syncNativeFlags()
    boxMetrics.start()
    const devInstructions = () => safe('dev instructions:', () => useDevInstructions(repo))
    devInstructions()
    setInterval(devInstructions, 60_000).unref()
    sweep()
    setInterval(sweep, sweepEvery).unref()
    let pullingLogs = false
    setInterval(idleSlowed(() => {
      const host = awayHost()
      if (!host || pullingLogs) return
      const chats = registry().read().flatMap((c) => {
        if (c.archived) return []
        const working = (c.home === host || c.host === host) && isWorking(c.id)
        return working || c.home === host ? [{ id: c.id, working }] : []
      })
      chats.sort((a, b) => Number(b.working) - Number(a.working))
      const logs = chats.map((c) => ({ id: c.id, log: sessionLog(c.id) }))
      const pull = async ({ id, log }: (typeof logs)[number]) => {
        if (log) return pullLog(host, log)
        const d = await remoteLogDir(host, id)
        return d ? pullLog(host, join(homedir(), '.claude', 'projects', d, `${id}.jsonl`)) : 0
      }
      pullingLogs = true
      const have = logs.flatMap((l) => (l.log ? [l.log] : []))
      void grownLogs(host, have)
        .then((grown) => new Set(grown), () => new Set(have))
        .then((grown) => {
          const queue = logs.filter((l) => !l.log || grown.has(l.log))
          const next = async (): Promise<void> => {
            for (let c = queue.shift(); c; c = queue.shift()) await pull(c).catch(() => 0)
          }
          return Promise.all([next(), next(), next(), next()])
        })
        .finally(() => (pullingLogs = false))
    }), 15_000).unref()
    const tend = () => void tendHomed(agent).catch((e: Error) => console.error(`homed sends: ${e.message}`))
    for (const ms of ORPHANS_AFTER_HANDOVER_MS) setTimeout(tend, ms).unref()
    setInterval(tend, 20_000).unref()
    let relaying = false
    let ticks = 0
    setInterval(() => {
      if (relaying || !awayHost()) return
      relaying = true
      void relayTick(ticks++ % 6 === 0)
        .catch((e) => {
          console.error(`relay: ${(e as Error).message}`)
          void reviveAway((e as Error).message)
        })
        .finally(() => (relaying = false))
    }, 5_000).unref()
    setInterval(() => safe('deferred archives:', () => settleDeferred(dir)), 30_000).unref()
    setTimeout(logMessages, 20_000).unref()
    setInterval(logMessages, 60_000).unref()
    let lastTick = Date.now()
    setInterval(() => {
      const now = Date.now()
      const slept = now - lastTick > 60_000
      const since = lastTick
      lastTick = now
      if (!slept) return
      safe('resume after wake:', () => {
        const resumed = resumeAfterWake(agentCfg, since)
        if (resumed.length) console.log(`${new Date(now).toISOString()} woke after ${Math.round((now - since) / 60_000)} min; resumed ${resumed.length} paused task(s): ${resumed.map((id) => id.slice(0, 8)).join(', ')}`)
      })
    }, 10_000).unref()
    startPhoneSync(dir, async () => {
      const jarvis = ensureJarvis(dir)
      return homeOf(jarvis) ? ((await awayRead('jarvis.view', () => awayCall('jarvis.view', [], 30_000))) as JarvisView).memory : null
    })
    void sessions.cloud.sync()
    setInterval(() => void sessions.cloud.sync(), Number(process.env.HARNESS_CLOUD_TICK_MS) || 60_000).unref()
    speed.refresh(true).catch((e) => console.error('speed ledger:', e))
    setInterval(
      idleSlowed(() => {
        const last = agent.status().lastRun
        speed.tick(last?.outcome === 'completed' ? last.at : null).catch((e) => console.error('speed review:', e))
        lean.tick().catch((e) => console.error('lean loop:', e))
      }),
      Number(process.env.HARNESS_SPEED_TICK_MS) || 15_000
    ).unref()
  }
}

async function speedCommand(cmd: string | undefined): Promise<void> {
  if (cmd === 'ledger') {
    const { ledger, calls } = await speed.ledgerReader.ledger()
    console.log(await speed.digest(ledger, calls))
    return
  }
  if (cmd !== 'review') throw new Error('usage: npm run speed -- ledger | review')
  let r = await speed.start('manual')
  console.error(`Reviewing (${r.id}); Opus 5.5 usually takes a minute or two…`)
  while (r.state === 'running') {
    await new Promise((done) => setTimeout(done, 3000))
    r = speed.reviews().find((x) => x.id === r.id) ?? r
  }
  if (r.state === 'failed') throw new Error(`The review failed: ${r.error}`)
  console.log(r.markdown)
  r.suggestions.forEach((s, i) => console.log(`\n${i + 1}. ${s.title}\n   ${s.why}\n   → ${s.message}`))
  if (r.costUsd !== null) console.error(`\n$${r.costUsd.toFixed(2)}`)
}

async function trajectoryCommand(query: string): Promise<void> {
  const q = query.trim().toLowerCase()
  if (!q) throw new Error('usage: npm run trajectory -- <session id or words of its title>')
  const found = (await sessions.list())
    .filter((s) => s.provider === 'claude-code' && (s.id.startsWith(q) || s.title.toLowerCase().includes(q)))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  if (!found.length) throw new Error(`No Claude Code session with an id or title matching “${query}”`)
  if (found.length > 1) console.error(`${found.length} sessions match; showing the newest. Others: ${found.slice(1, 6).map((s) => `${s.id.slice(0, 8)} ${s.title}`).join(' · ')}`)
  console.log((await readTrajectory(found[0].path, found[0])).text)
}
