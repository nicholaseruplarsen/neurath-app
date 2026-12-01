import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import type { ContentBlock, McpServerStdio, SessionUpdate } from '@agentclientprotocol/sdk'
import { EMPTY_FOLD, INITIALIZE, foldUpdate, permissionChoice, pickModel, sessionParams, type AcpAgent, type AcpFold, type AcpResult } from './acp-core'

export function agyBinary(env: NodeJS.ProcessEnv = process.env, available: (path: string) => boolean = existsSync): string {
  if (env.HARNESS_AGY_BIN) return env.HARNESS_AGY_BIN
  const local = join(homedir(), '.local', 'bin', 'agy')
  return available(local) ? local : 'agy'
}

export function codexAcpScript(env: NodeJS.ProcessEnv = process.env, available: (path: string) => boolean = existsSync): string {
  if (env.HARNESS_CODEX_ACP) return env.HARNESS_CODEX_ACP
  const found = [
    (() => {
      try {
        return join(dirname(require.resolve('@agentclientprotocol/codex-acp/package.json')), 'dist', 'index.js')
      } catch {
        return null
      }
    })(),
    join(homedir(), '.neurath', 'tasks.noindex', 'dev', 'node_modules', '@agentclientprotocol', 'codex-acp', 'dist', 'index.js')
  ].find((p): p is string => !!p && available(p))
  if (!found) throw new Error('codex-acp isn’t installed: run npm run deps in the dev checkout, or set HARNESS_CODEX_ACP to its dist/index.js')
  return found
}

export function claudeAcpScript(env: NodeJS.ProcessEnv = process.env, available: (path: string) => boolean = existsSync): string {
  if (env.HARNESS_CLAUDE_ACP) return env.HARNESS_CLAUDE_ACP
  const found = [
    (() => {
      try {
        return join(dirname(require.resolve('@agentclientprotocol/claude-agent-acp/package.json')), 'dist', 'index.js')
      } catch {
        return null
      }
    })(),
    join(homedir(), '.neurath', 'tasks.noindex', 'dev', 'node_modules', '@agentclientprotocol', 'claude-agent-acp', 'dist', 'index.js')
  ].find((p): p is string => !!p && available(p))
  if (!found) throw new Error('claude-agent-acp isn’t installed: run npm run deps in the dev checkout, or set HARNESS_CLAUDE_ACP to its dist/index.js')
  return found
}

export function acpCommand(agent: AcpAgent, claudeBin = 'claude'): [string, string[], NodeJS.ProcessEnv] {
  if (agent === 'agy') return [agyBinary(), ['acp'], {}]
  if (agent === 'claude') return [process.execPath, [claudeAcpScript()], { ELECTRON_RUN_AS_NODE: '1', CLAUDE_CODE_EXECUTABLE: claudeBin }]
  return [process.execPath, [codexAcpScript()], { ELECTRON_RUN_AS_NODE: '1' }]
}

export interface AcpTurn {
  cwd: string
  dirs: string[]
  mcp: McpServerStdio[]
  model: string
  session?: string
  strictResume?: boolean
  meta?: Record<string, unknown>
  mode?: string
  allow?: boolean
  prompt: (fresh: boolean) => ContentBlock[] | Promise<ContentBlock[]>
  compactAfter?: () => boolean
}

export interface AcpHandlers {
  report: (fold: AcpFold) => void
  session: (id: string, resumed: boolean) => void
  result: (r: AcpResult) => void
  phase?: (k: 'ready' | 'read', note?: string) => void
  log?: (line: string) => void
  usage?: (update: Record<string, any>) => void
  sent?: () => void
  compacted?: () => void
}

const GRACE_MS = 3000

export interface AcpConnection {
  rpc: <T = any>(method: string, params: unknown) => Promise<T>
  notify: (method: string, params: unknown) => void
}

export function connectAcp(child: ChildProcessWithoutNullStreams, h: { request: (method: string, params: any) => { result: unknown } | { error: { code: number; message: string } }; notified: (method: string, params: any) => void }): AcpConnection {
  let next = 0
  const waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>()
  const write = (m: unknown) => {
    if (child.stdin.writable) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...(m as object) })}\n`)
  }
  createInterface({ input: child.stdout }).on('line', (line) => {
    let m: any
    try {
      m = JSON.parse(line)
    } catch {
      return
    }
    if (m.method && m.id !== undefined && m.id !== null) return write({ id: m.id, ...h.request(m.method, m.params) })
    if (m.method) return h.notified(m.method, m.params)
    const w = waiting.get(m.id)
    if (!w) return
    waiting.delete(m.id)
    if (m.error) w.no(new Error([m.error.message, typeof m.error.data?.details === 'string' ? m.error.data.details : m.error.data ? JSON.stringify(m.error.data) : ''].filter(Boolean).join(': ')))
    else w.ok(m.result)
  })
  child.on('close', () => {
    for (const w of waiting.values()) w.no(new Error('the agent exited'))
    waiting.clear()
  })
  return {
    rpc: (method, params) =>
      new Promise((ok, no) => {
        const id = ++next
        waiting.set(id, { ok, no })
        write({ id, method, params })
      }),
    notify: (method, params) => write({ method, params })
  }
}

interface AcpHub {
  request: (method: string, params: any) => { result: unknown } | { error: { code: number; message: string } }
  notified: (method: string, params: any) => void
}

export interface AcpOpened {
  conn: AcpConnection
  hub: AcpHub
  opened: any
  sessionId: string
  resumed: boolean
}

export type AcpSessionTurn = Pick<AcpTurn, 'cwd' | 'dirs' | 'mcp' | 'session' | 'strictResume' | 'meta'>

export function openAcp(child: ChildProcessWithoutNullStreams, turn: AcpSessionTurn, log?: (line: string) => void): Promise<AcpOpened> {
  const hub: AcpHub = { request: (method) => ({ error: { code: -32601, message: `Neurath doesn’t offer ${method}` } }), notified: () => undefined }
  const conn = connectAcp(child, { request: (m, p) => hub.request(m, p), notified: (m, p) => hub.notified(m, p) })
  const { rpc } = conn
  return (async () => {
    const init = await rpc('initialize', INITIALIZE)
    const caps = init?.agentCapabilities ?? {}
    let opened: any = null
    let resumed = false
    let sessionId: string | null = null
    const meta = turn.meta ? { _meta: turn.meta } : {}
    if (turn.strictResume && turn.session && !caps.sessionCapabilities?.resume) throw new Error('this agent can’t resume a session')
    if (turn.session && (caps.sessionCapabilities?.resume || caps.sessionCapabilities?.load || caps.loadSession)) {
      try {
        opened = await rpc(caps.sessionCapabilities?.resume ? 'session/resume' : 'session/load', { ...sessionParams({ cwd: turn.cwd, mcp: turn.mcp, dirs: turn.dirs, sessionId: turn.session }), ...meta })
        sessionId = turn.session
        resumed = true
      } catch (e) {
        if (turn.strictResume) throw new Error(`its session ${turn.session} didn’t resume: ${(e as Error).message}`)
        log?.(`its session ${turn.session} didn’t resume (${(e as Error).message}); starting a new one with the transcript`)
      }
    }
    if (!sessionId) {
      opened = await rpc('session/new', { ...sessionParams({ cwd: turn.cwd, mcp: turn.mcp, dirs: turn.dirs }), ...meta })
      sessionId = opened?.sessionId
      if (!sessionId) throw new Error('session/new returned no session id')
    }
    return { conn, hub, opened, sessionId: sessionId!, resumed }
  })()
}

export function driveAcp(child: ChildProcessWithoutNullStreams, turn: AcpTurn, h: AcpHandlers, warm?: Promise<AcpOpened>): { cancel: () => void } {
  let sessionId: string | null = null
  let prompting = false
  let fold = EMPTY_FOLD
  let notify: AcpConnection['notify'] = () => undefined
  const end = () => {
    child.stdin.end()
    const t = setTimeout(() => child.kill('SIGTERM'), GRACE_MS)
    child.once('close', () => clearTimeout(t))
  }
  void (async () => {
    const o = await (warm ?? openAcp(child, turn, h.log))
    o.hub.request = (method, params) => {
      if (method !== 'session/request_permission') return { error: { code: -32601, message: `Neurath doesn’t offer ${method}` } }
      const outcome = permissionChoice(params?.options ?? [], turn.allow !== false)
      if (turn.allow === false) h.log?.(`refused a permission request (${params?.toolCall?.title ?? 'a tool'}), as the CLI runner does`)
      return { result: { outcome } }
    }
    o.hub.notified = (method, params) => {
      if (method !== 'session/update' || !prompting || params?.sessionId !== sessionId) return
      if (params.update?.sessionUpdate === 'usage_update') return h.usage?.(params.update)
      fold = foldUpdate(fold, params.update as SessionUpdate, new Date().toISOString())
      h.report(fold)
    }
    const { rpc } = o.conn
    notify = o.conn.notify
    const { opened, resumed } = o
    sessionId = o.sessionId
    h.session(sessionId, resumed)
    if (turn.model) {
      const model = pickModel(opened?.models, turn.model)
      if (model.error) throw new Error(model.error)
      if (model.set) await rpc('session/set_model', { sessionId, modelId: model.set })
    }
    if (turn.mode && opened?.modes?.currentModeId !== turn.mode) {
      const modes: string[] = (opened?.modes?.availableModes ?? []).map((m: { id: string }) => m.id)
      if (!modes.includes(turn.mode)) throw new Error(`the permission mode ${turn.mode} isn’t one this agent offers (${modes.join(', ')})`)
      await rpc('session/set_mode', { sessionId, modeId: turn.mode })
    }
    h.phase?.('ready', `${warm ? 'warm, ' : ''}${resumed ? 'session resumed' : 'new session'}`)
    const prompt = await turn.prompt(!resumed)
    prompting = true
    const sent = rpc<{ stopReason: AcpResult['stopReason'] }>('session/prompt', { sessionId, prompt })
    h.sent?.()
    h.phase?.('read')
    const r = await sent
    h.result({ stopReason: r?.stopReason })
    if (r?.stopReason === 'end_turn' && turn.compactAfter?.()) {
      prompting = false
      try {
        await rpc('session/prompt', { sessionId, prompt: [{ type: 'text', text: '/compact' }] })
        h.compacted?.()
      } catch (e) {
        h.log?.(`the automatic /compact failed: ${(e as Error).message}`)
      }
    }
  })()
    .catch((e: Error) => h.result({ error: e.message }))
    .finally(end)
  return {
    cancel: () => {
      if (sessionId) notify('session/cancel', { sessionId })
    }
  }
}
