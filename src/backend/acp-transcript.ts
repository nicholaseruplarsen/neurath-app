import { randomUUID } from 'node:crypto'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ACP_AGENT_NAME, acpAgentOf, type AcpStep } from './acp-core'

export const NEON_MODELS = [{ id: 'gemini-4-neon-high', name: 'Gemini 4 Neon' }]
export const NEON_DEFAULT = NEON_MODELS[0].id
export const isNeonModel = (model: string | null | undefined): boolean => !!model && /^gemini-/.test(model)

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}… [${s.length - n} more characters]` : s)

const textOf = (content: unknown): string =>
  typeof content === 'string' ? content
  : Array.isArray(content) ? content.map((b: any) => (b?.type === 'text' ? b.text : typeof b?.content === 'string' ? b.content : Array.isArray(b?.content) ? textOf(b.content) : '')).filter(Boolean).join('\n')
  : ''

export function transcriptSince(log: string | null, since: string | undefined, budget = 60_000): string {
  if (!log) return ''
  let lines: string[]
  try {
    lines = readFileSync(log, 'utf8').split('\n')
  } catch {
    return ''
  }
  const out: string[] = []
  for (const line of lines) {
    let o: any
    try { o = JSON.parse(line) } catch { continue }
    if ((o.type !== 'user' && o.type !== 'assistant') || o.isSidechain || o.isMeta || (since && !(o.timestamp > since))) continue
    const content = o.message?.content
    if (o.type === 'user') {
      if (typeof content === 'string') {
        if (!/^<(command|local-command|system-reminder)/.test(content.trim())) out.push(`User: ${clip(content, 6000)}`)
        continue
      }
      for (const b of Array.isArray(content) ? content : []) {
        if (b?.type === 'text' && !/^<(command|local-command|system-reminder)/.test(b.text.trim())) out.push(`User: ${clip(b.text, 6000)}`)
        else if (b?.type === 'tool_result') out.push(`  → ${clip(textOf(b.content).replace(/\s+/g, ' '), 400)}`)
      }
      continue
    }
    const who = o.message?.model ? `Assistant (${o.message.model})` : 'Assistant'
    for (const b of Array.isArray(content) ? content : []) {
      if (b?.type === 'text' && b.text.trim()) out.push(`${who}: ${clip(b.text, 6000)}`)
      else if (b?.type === 'tool_use') out.push(`  [${b.name} ${clip(JSON.stringify(b.input ?? {}), 300)}]`)
    }
  }
  let text = out.join('\n\n')
  if (text.length > budget) text = `[earlier part left out]\n…${text.slice(-budget)}`
  return text
}

export function acpPrompt(o: { message: string; persona: string | null; catchUp: string; fresh: boolean; model: string }): string {
  const agent = acpAgentOf(o.model) ?? 'agy'
  const who = o.model === NEON_DEFAULT ? 'Gemini Neon' : agent === 'codex' ? `Codex (${o.model})` : o.model
  const head = o.fresh
    ? `You are ${who}, answering in a Neurath chat (Owner's app that runs his agent chats). This chat can switch between Claude Opus and other models mid-conversation; the transcript so far is below. Your Neurath tools are the "neurath" MCP server's: messaging other agents, the knowledge base, tickets, profiles, app_call and the rest. If your shell commands run in a sandbox with no network: for Runlog (platform predict/resolve) or the MLflow tracker use the neurath tool local_api, and for gpu-server or rented boxes the neurath tool compute (the compute CLI), instead of curl, ssh or a sandbox bypass.${o.persona ? `\n\n${o.persona}` : ''}`
    : ''
  const past = o.catchUp ? `${o.fresh ? 'The chat so far' : 'Since your last turn, another model answered in this chat'}:\n<transcript>\n${o.catchUp}\n</transcript>` : ''
  return [head, past, `${past || head ? 'The new message:\n' : ''}${o.message}`].filter(Boolean).join('\n\n')
}

function lastUuid(log: string): string | null {
  let fd: number | null = null
  try {
    const size = statSync(log).size
    const n = Math.min(size, 512 * 1024)
    const buf = Buffer.alloc(n)
    fd = openSync(log, 'r')
    readSync(fd, buf, 0, n, size - n)
    const lines = buf.toString('utf8').split('\n').reverse()
    for (const line of lines) {
      try {
        const o = JSON.parse(line)
        if (typeof o.uuid === 'string' && !o.isSidechain) return o.uuid
      } catch {
      }
    }
  } catch {
  } finally {
    if (fd !== null) closeSync(fd)
  }
  return null
}

export const claudeProjectDir = (cwd: string) => cwd.replace(/[^A-Za-z0-9]/g, '-')

export function appendAcpTurn(o: { log: string | null; claudeDir: string; sessionId: string; cwd: string; model: string; message: string; steps: AcpStep[]; userUuid?: string; at?: string; userWritten?: boolean }): string {
  const log = o.log ?? join(o.claudeDir, 'projects', claudeProjectDir(o.cwd), `${o.sessionId}.jsonl`)
  mkdirSync(dirname(log), { recursive: true })
  let parent = existsSync(log) ? lastUuid(log) : null
  const tag = acpAgentOf(o.model) === 'codex' ? 'neurath-codex-acp' : 'neurath-neon'
  const base = { isSidechain: false, userType: 'external', cwd: o.cwd, sessionId: o.sessionId, version: tag, entrypoint: tag }
  const t0 = Date.parse(o.at ?? '') || Date.now()
  let tick = o.userWritten ? 1 : 0
  const time = () => new Date(t0 + tick++).toISOString()
  const lines: unknown[] = []
  const push = (type: 'user' | 'assistant', message: unknown) => {
    const uuid = !lines.length && !o.userWritten && o.userUuid ? o.userUuid : randomUUID()
    lines.push({ ...base, type, uuid, parentUuid: parent, timestamp: time(), message })
    parent = uuid
  }
  const said = (content: unknown[], stop: string) => push('assistant', { id: `msg_acp_${randomUUID().replace(/-/g, '')}`, type: 'message', role: 'assistant', model: o.model, content, stop_reason: stop, usage: { input_tokens: 0, output_tokens: 0 } })
  if (!o.userWritten) push('user', { role: 'user', content: o.message })
  for (const s of o.steps) {
    if (s.kind === 'thought') continue
    if (s.kind === 'text') {
      if (s.text.trim()) said([{ type: 'text', text: s.text.trim() }], 'end_turn')
      continue
    }
    const id = `toolu_acp_${randomUUID().replace(/-/g, '').slice(0, 20)}`
    said([{ type: 'tool_use', id, name: s.name, input: s.input ?? {} }], 'tool_use')
    push('user', { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: clip(s.output || (s.done ? '(no output)' : '(stopped before it finished)'), 20_000), ...(s.error || !s.done ? { is_error: true } : {}) }] })
  }
  if (!lines.length) return o.at ?? new Date().toISOString()
  appendFileSync(log, lines.map((l) => `${JSON.stringify(l)}\n`).join(''))
  return (lines.at(-1) as { timestamp: string }).timestamp
}

export const modelSwitchText = (from: string, to: string): string => `Model · ${from} → ${to}`

export function modelSwitchRecord(o: { sessionId: string; cwd: string; from: string; to: string; parent: string | null; at: string; uuid: string }): Record<string, unknown> {
  return {
    type: 'system',
    subtype: 'local_command',
    level: 'info',
    content: `<local-command-stdout>${modelSwitchText(o.from, o.to)}</local-command-stdout>`,
    neurathModelSwitch: { from: o.from, to: o.to },
    isSidechain: false,
    isMeta: false,
    userType: 'external',
    cwd: o.cwd,
    sessionId: o.sessionId,
    uuid: o.uuid,
    parentUuid: o.parent,
    timestamp: o.at
  }
}

export function appendModelSwitch(log: string, o: { sessionId: string; cwd: string; from: string; to: string }): void {
  const rec = modelSwitchRecord({ ...o, parent: lastUuid(log), at: new Date().toISOString(), uuid: randomUUID() })
  appendFileSync(log, `${JSON.stringify(rec)}\n`)
}

export const isAgyCompact = (text: string): boolean => /^\/compact\s*$/.test(text.trim())

export const AUTO_COMPACT_TOKENS = 200_000
export const autoCompactDue = (used: number | null | undefined, limit = AUTO_COMPACT_TOKENS): boolean => typeof used === 'number' && used >= limit

export function acpCompactRecords(o: { sessionId: string; cwd: string; parent: string | null; at: string; userUuid: string; uuid: string; preTokens: number | null; auto?: boolean }): Record<string, unknown>[] {
  const base = { isSidechain: false, userType: 'external', cwd: o.cwd, sessionId: o.sessionId, version: 'neurath-neon', entrypoint: 'neurath-neon' }
  const t = Date.parse(o.at)
  if (o.auto) return [{ ...base, type: 'system', subtype: 'compact_boundary', level: 'info', content: 'Conversation compacted', uuid: o.uuid, parentUuid: o.parent, timestamp: o.at, compactMetadata: { trigger: 'auto', ...(o.preTokens !== null ? { preTokens: o.preTokens } : {}) } }]
  return [
    { ...base, type: 'user', uuid: o.userUuid, parentUuid: o.parent, timestamp: o.at, message: { role: 'user', content: '<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args></command-args>' } },
    { ...base, type: 'system', subtype: 'compact_boundary', level: 'info', content: 'Conversation compacted', uuid: o.uuid, parentUuid: o.userUuid, timestamp: new Date(t + 1).toISOString(), compactMetadata: { trigger: 'manual', ...(o.preTokens !== null ? { preTokens: o.preTokens } : {}) } }
  ]
}

export function appendAcpCompact(o: { log: string | null; claudeDir: string; sessionId: string; cwd: string; userUuid?: string; at?: string; preTokens: number | null; auto?: boolean }): string {
  const log = o.log ?? join(o.claudeDir, 'projects', claudeProjectDir(o.cwd), `${o.sessionId}.jsonl`)
  mkdirSync(dirname(log), { recursive: true })
  const recs = acpCompactRecords({ ...o, parent: existsSync(log) ? lastUuid(log) : null, at: o.at ?? new Date().toISOString(), userUuid: o.userUuid ?? randomUUID(), uuid: randomUUID() })
  appendFileSync(log, recs.map((r) => `${JSON.stringify(r)}\n`).join(''))
  return recs.at(-1)!.timestamp as string
}

export const acpAgentName =(model: string | null | undefined): string => ACP_AGENT_NAME[acpAgentOf(model) ?? 'agy']
