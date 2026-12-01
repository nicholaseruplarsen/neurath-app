import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { INITIALIZE, permissionChoice } from './acp-core'
import { claudeAcpScript, connectAcp } from './acp-client'
import { NO_UUIDS, acpPromptOf, adapterEnv, chatOfArgs, claudeAcpOptions, exitCodeOf, sentPrompt, translateFrame } from './claude-acp'

const QUIET_EXIT_MS = 120_000

export function serveAcpStream(args: string[]): Promise<number> {
  return new Promise((resolve) => {
    const err = (line: string) => process.stderr.write(`${line}\n`)
    const chat = chatOfArgs(args)
    const plan = chat ? claudeAcpOptions(args, chat) : { error: 'no --session-id or --resume' }
    if ('error' in plan) {
      err(`acp-stream: ${plan.error}`)
      return resolve(2)
    }
    const agent = spawn(process.execPath, [claudeAcpScript()], { env: adapterEnv(process.env, plan), stdio: ['pipe', 'pipe', 'pipe'] })
    agent.stderr.on('data', (d) => process.stderr.write(d))
    agent.stdin.on('error', () => undefined)
    let uuids = NO_UUIDS
    let session: string | null = null
    let inflight = 0
    let ownTurnRunning = false
    let inputEnded = false
    let exiting = false
    let lastFrame = Date.now()
    let resultSince = 0
    const queued: any[] = []
    const out = (m: unknown) => process.stdout.write(`${JSON.stringify(m)}\n`)
    const exit = (code: number) => {
      if (exiting) return
      exiting = true
      agent.stdin.end()
      const kill = setTimeout(() => agent.kill('SIGTERM'), 3000)
      agent.once('close', () => {
        clearTimeout(kill)
        resolve(code)
      })
      if (agent.exitCode !== null || agent.signalCode !== null) agent.emit('close')
    }
    const { rpc, notify } = connectAcp(agent, {
      request: (method, params) => {
        if (method !== 'session/request_permission') return { error: { code: -32601, message: `Neurath doesn’t offer ${method}` } }
        err(`acp-stream: refused a permission request (${params?.toolCall?.title ?? 'a tool'}), as claude -p does`)
        return { result: { outcome: permissionChoice(params?.options ?? [], false) } }
      },
      notified: (method, params) => {
        if (method !== '_claude/sdkMessage' || !params?.message) return
        lastFrame = Date.now()
        if (params.message.type === 'system' && params.message.subtype === 'session_state_changed') {
          ownTurnRunning = params.message.state === 'running'
          if (!ownTurnRunning) setImmediate(settle)
        }
        const t = translateFrame(uuids, params.message)
        uuids = t.uuids
        for (const m of t.out) {
          if ((m as any)?.type === 'result') resultSince++
          out(m)
        }
      }
    })
    agent.on('close', (code, signal) => {
      if (exiting) return
      err(`acp-stream: claude-agent-acp exited (${signal ?? code})`)
      exiting = true
      resolve(code === 0 ? 1 : (code ?? 1))
    })
    const settle = () => {
      if (!inputEnded || inflight > 0 || ownTurnRunning || exiting || (!session && queued.length)) return
      exit(0)
    }
    const send = (line: any) => {
      const prompt = acpPromptOf(line.message?.content)
      if (!prompt.length) return
      const uuid = typeof line.uuid === 'string' ? line.uuid : null
      if (uuid) uuids = sentPrompt(uuids, uuid)
      inflight++
      const results = resultSince
      rpc('session/prompt', { sessionId: session, prompt })
        .catch((e: Error) => {
          const died = exitCodeOf(e.message)
          err(`acp-stream: ${e.message}`)
          if (died !== null) return exit(died)
          if (resultSince === results) out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: e.message, session_id: chat })
        })
        .finally(() => {
          inflight--
          settle()
        })
    }
    createInterface({ input: process.stdin }).on('line', (text) => {
      let line: any
      try {
        line = JSON.parse(text)
      } catch {
        return err('acp-stream: a stdin line isn’t JSON')
      }
      if (line?.type !== 'user') return err(`acp-stream: ignored a ${line?.type ?? 'typeless'} line`)
      if (session) send(line)
      else queued.push(line)
    })
    process.stdin.on('end', () => {
      inputEnded = true
      settle()
      const quiet = setInterval(() => {
        if (exiting) return clearInterval(quiet)
        if (Date.now() - lastFrame > QUIET_EXIT_MS) {
          err('acp-stream: input ended and the agent went quiet; exiting')
          exit(0)
        }
      }, 1000)
    })
    for (const sig of ['SIGTERM', 'SIGINT'] as const)
      process.once(sig, () => {
        if (session) notify('session/cancel', { sessionId: session })
        exit(sig === 'SIGTERM' ? 143 : 130)
      })
    void (async () => {
      const init = await rpc('initialize', INITIALIZE)
      const caps = init?.agentCapabilities?.sessionCapabilities ?? {}
      const cwd = process.cwd()
      const meta = { _meta: { claudeCode: { options: plan.options, emitRawSDKMessages: true } } }
      let opened: any
      if (plan.resume) {
        if (!caps.resume) throw new Error('claude-agent-acp can’t resume a session')
        opened = await rpc('session/resume', { sessionId: plan.resume, cwd, mcpServers: [], ...meta })
        session = plan.resume
      } else {
        opened = await rpc('session/new', { cwd, mcpServers: [], ...meta })
        session = opened?.sessionId
        if (!session) throw new Error('session/new returned no session id')
      }
      if (plan.mode && opened?.modes?.currentModeId !== plan.mode) await rpc('session/set_mode', { sessionId: session, modeId: plan.mode })
      for (const line of queued.splice(0)) send(line)
      settle()
    })().catch((e: Error) => {
      err(`acp-stream: ${e.message}`)
      exit(exitCodeOf(e.message) ?? 1)
    })
  })
}
