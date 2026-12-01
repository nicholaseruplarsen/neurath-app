import type { ContentBlock, McpServerStdio, PermissionOption, PromptResponse, SessionUpdate, ToolCall, ToolCallUpdate } from '@agentclientprotocol/sdk'
import type { LiveReply } from '../shared/agent'
import type { ToolItem } from '../shared/sessions'
import { claudeTool } from './sessions/claude'

export type AcpAgent = 'agy' | 'codex' | 'claude'

export const acpAgentOf = (model: string | null | undefined): 'agy' | 'codex' | null => (!model ? null : /^gemini-/.test(model) ? 'agy' : /^gpt-/.test(model) ? 'codex' : null)
export const isAcpModel = (model: string | null | undefined): boolean => acpAgentOf(model) !== null
export const ACP_AGENT_NAME: Record<AcpAgent, string> = { agy: 'Gemini Neon', codex: 'Codex', claude: 'Claude Code (ACP)' }

export interface AcpStep {
  kind: 'text' | 'tool' | 'thought'
  text: string
  id?: string
  name?: string
  input?: Record<string, unknown>
  output?: string
  error?: boolean
  done?: boolean
  started?: string
  ended?: string
}

export interface AcpFold {
  steps: AcpStep[]
  skipped: string[]
}

export const EMPTY_FOLD: AcpFold = { steps: [], skipped: [] }

export const INITIALIZE = {
  protocolVersion: 1,
  clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
  clientInfo: { name: 'neurath', title: 'Neurath', version: '1' }
}

export function acpMcpServer(server: { command: string; args: string[]; env?: Record<string, string> }, name = 'neurath'): McpServerStdio {
  return { name, command: server.command, args: server.args, env: Object.entries(server.env ?? {}).map(([k, value]) => ({ name: k, value })) }
}

export function sessionParams(o: { cwd: string; mcp: McpServerStdio[]; dirs: string[]; sessionId?: string }): Record<string, unknown> {
  return { ...(o.sessionId ? { sessionId: o.sessionId } : {}), cwd: o.cwd, mcpServers: o.mcp, ...(o.dirs.length ? { additionalDirectories: o.dirs } : {}) }
}

const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }
export const imageType = (path: string): string => IMAGE_TYPES[/\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ''] ?? 'image/png'

export function promptBlocks(text: string, images: { mimeType: string; data: string }[] = []): ContentBlock[] {
  return [{ type: 'text', text }, ...images.map((i) => ({ type: 'image' as const, mimeType: i.mimeType, data: i.data }))]
}

export function pickModel(models: { availableModels?: { modelId: string }[]; currentModelId?: string } | null | undefined, want: string): { set: string | null; error: string | null } {
  const ids = models?.availableModels?.map((m) => m.modelId) ?? []
  if (models?.currentModelId === want) return { set: null, error: null }
  if (!ids.length || ids.includes(want)) return { set: want, error: null }
  return { set: null, error: `${want} isn’t one of this agent’s models (${ids.slice(0, 12).join(', ')}${ids.length > 12 ? ', …' : ''})` }
}

export function permissionChoice(options: PermissionOption[], allow = true): { outcome: 'selected'; optionId: string } | { outcome: 'cancelled' } {
  const pick = allow ? (options.find((o) => o.kind === 'allow_once') ?? options.find((o) => o.kind === 'allow_always')) : (options.find((o) => o.kind === 'reject_once') ?? options.find((o) => o.kind === 'reject_always'))
  return pick ? { outcome: 'selected', optionId: pick.optionId } : { outcome: 'cancelled' }
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {})

export function agyTool(name: string | undefined, p: Record<string, any>): { name: string; input: Record<string, unknown> } {
  switch (name) {
    case 'call_mcp_tool': return { name: `mcp__${p.ServerName}__${p.ToolName}`, input: p.Arguments ?? {} }
    case 'run_command': return { name: 'Bash', input: { command: p.CommandLine, ...(p.Cwd ? { cwd: p.Cwd } : {}) } }
    case 'read_file': case 'view_file': return { name: 'Read', input: { file_path: p.Path ?? p.AbsolutePath, ...(p.StartLine ? { offset: p.StartLine } : {}) } }
    case 'write_to_file': return { name: 'Write', input: { file_path: p.TargetFile ?? p.Path, content: p.CodeContent ?? p.Content ?? '' } }
    case 'grep_search': return { name: 'Grep', input: { pattern: p.Query ?? p.Pattern, path: p.SearchPath ?? p.Path } }
    default: return { name: name ?? 'tool', input: p }
  }
}

type Call = Partial<ToolCall & ToolCallUpdate> & { name?: string; args?: unknown; _meta?: Record<string, any> | null }

export function acpTool(u: Call): { name: string; input: Record<string, unknown> } {
  const raw = obj(u.rawInput)
  const claude = obj(u._meta?.claudeCode)
  if (typeof claude.toolName === 'string') return { name: claude.toolName, input: raw }
  if (typeof raw.server === 'string' && typeof raw.tool === 'string') return { name: `mcp__${raw.server}__${raw.tool}`, input: obj(raw.arguments) }
  const args = { ...obj(u.args ?? u.rawInput) }
  delete args.toolSummary
  const mcp = /^mcp_(neurath|[^_]+)_(.+)$/.exec(u.name ?? '')
  if (mcp) return { name: `mcp__${mcp[1]}__${mcp[2]}`, input: args }
  if (u.name && u.name !== 'exec_command') return agyTool(u.name, args)
  const file = u.locations?.[0]?.path
  switch (u.kind) {
    case 'execute': return { name: 'Bash', input: { command: Array.isArray(raw.command) ? raw.command.join(' ') : (str(raw.command) ?? u.title ?? ''), ...(raw.cwd ? { cwd: raw.cwd } : {}) } }
    case 'read': return { name: 'Read', input: { file_path: file ?? raw.path ?? u.title } }
    case 'edit': case 'delete': case 'move': return { name: 'Edit', input: { file_path: file ?? raw.path ?? u.title, ...raw } }
    case 'search': return { name: 'Grep', input: { pattern: raw.query ?? raw.pattern ?? u.title, ...raw } }
    case 'fetch': return { name: 'WebFetch', input: { url: raw.url ?? u.title, ...raw } }
    default: return { name: u.title || 'tool', input: raw }
  }
}

export function acpOutput(u: Call): string {
  const parts: string[] = []
  for (const c of u.content ?? []) {
    if (c.type === 'content' && c.content.type === 'text') parts.push(c.content.text)
    else if (c.type === 'diff') parts.push(`Edited ${c.path}`)
  }
  if (parts.length) return parts.join('\n')
  const r = u.rawOutput as any
  if (typeof r === 'string') return r
  if (r && typeof r === 'object') {
    if (typeof r.output === 'string') return r.output
    if (typeof r.error === 'string') return r.error
    const content = r.result?.content ?? r.content
    if (Array.isArray(content)) return content.map((b: any) => (typeof b?.text === 'string' ? b.text : '')).filter(Boolean).join('\n')
    if (typeof r.error?.message === 'string') return r.error.message
  }
  return ''
}

const skip = (u: Call) => u.kind === 'think' || /^guardian_assessment:/.test(u.toolCallId ?? '')

export function foldUpdate(fold: AcpFold, update: SessionUpdate, now: string): AcpFold {
  const steps = fold.steps.slice()
  if (update.sessionUpdate === 'agent_message_chunk' || update.sessionUpdate === 'agent_thought_chunk') {
    if (update.content.type !== 'text' || !update.content.text) return fold
    const kind = update.sessionUpdate === 'agent_message_chunk' ? 'text' : 'thought'
    const last = steps.at(-1)
    if (last?.kind === kind) steps[steps.length - 1] = { ...last, text: last.text + update.content.text }
    else steps.push({ kind, text: update.content.text })
    return { ...fold, steps }
  }
  if (update.sessionUpdate !== 'tool_call' && update.sessionUpdate !== 'tool_call_update') return fold
  const u = update as Call
  const id = u.toolCallId!
  if (fold.skipped.includes(id)) return fold
  if (skip(u)) return { ...fold, skipped: [...fold.skipped, id] }
  const at = steps.findIndex((s) => s.kind === 'tool' && s.id === id)
  const prior = at >= 0 ? steps[at] : null
  const named = u.title !== undefined || u.rawInput !== undefined || u.name !== undefined || u.kind !== undefined
  const tool = named || !prior ? acpTool({ ...(prior ? { name: prior.name } : {}), ...u }) : { name: prior.name!, input: prior.input ?? {} }
  const delta = str(obj(u._meta?.terminal_output_delta).data) ?? ''
  const said = acpOutput(u)
  const ended = u.status === 'completed' || u.status === 'failed'
  const step: AcpStep = {
    kind: 'tool',
    text: '',
    id,
    name: prior && !named ? prior.name : tool.name,
    input: prior && !named ? prior.input : tool.input,
    output: said || (prior?.output ?? '') + delta,
    error: u.status === 'failed' || !!prior?.error,
    done: ended || !!prior?.done,
    started: prior?.started ?? now,
    ...(ended ? { ended: now } : prior?.ended ? { ended: prior.ended } : {})
  }
  if (at >= 0) steps[at] = step
  else steps.push(step)
  return { ...fold, steps }
}

export function acpReply(steps: AcpStep[], cwd: string, keep = 20): LiveReply {
  const tools: ToolItem[] = []
  let text = ''
  let textAfter = 0
  for (const s of steps) {
    if (s.kind === 'thought') continue
    if (s.kind === 'text') {
      if (s.text.trim()) {
        text = s.text.trim()
        textAfter = tools.length
      }
      continue
    }
    const tool = claudeTool({ id: s.id, name: s.name!, input: s.input }, s.started ?? null, cwd)
    if (s.done) {
      tool.status = s.error ? 'error' : 'ok'
      tool.output = s.output ?? ''
      tool.ended = s.ended ?? null
    }
    tools.push(tool)
  }
  const cut = Math.max(0, tools.length - keep)
  return { text, tools: tools.slice(-keep), textAfter: Math.max(0, textAfter - cut) }
}

export interface AcpResult {
  stopReason?: PromptResponse['stopReason']
  error?: string
}

export function acpTurnError(agent: AcpAgent, result: AcpResult | null, code: number | null, stderr: string): string | null {
  const who = ACP_AGENT_NAME[agent]
  if (result?.stopReason === 'end_turn') return null
  if (result?.error) return `${who} didn’t finish the turn: ${result.error}`
  if (result?.stopReason) return `${who} stopped the turn early (${result.stopReason === 'max_tokens' ? 'it ran out of output tokens' : result.stopReason === 'max_turn_requests' ? 'it hit its limit of model requests in a turn' : result.stopReason})`
  const tail = stderr.trim().slice(-1000)
  return `${agent === 'agy' ? 'agy' : agent === 'codex' ? 'codex-acp' : 'claude-agent-acp'} ${code === null ? 'was stopped' : `exited with code ${code}`} before the turn finished${tail ? `: ${tail}` : ''}`
}

export interface AcpSpareShape {
  command: string
  argv: string[]
  cwd: string
  dirs: string[]
  mcp: McpServerStdio[]
  model: string
  session?: string
}

export const acpSpareKey = (s: AcpSpareShape): string => JSON.stringify([s.command, s.argv, s.cwd, s.dirs, s.mcp, s.model, s.session ?? null])

export const ACP_SPARE_MAX_MS = 30 * 60_000

export function acpSpareUsable(spare: { key: string; alive: boolean; failed: boolean; at: number }, key: string, now: number): boolean {
  return spare.alive && !spare.failed && spare.key === key && now - spare.at < ACP_SPARE_MAX_MS
}

export function codexMenuModels(cache: unknown): { id: string; name: string }[] {
  const list = Array.isArray(obj(cache).models) ? (obj(cache).models as unknown[]) : []
  return list
    .map(obj)
    .filter((m) => typeof m.slug === 'string' && /^gpt-/.test(m.slug) && m.visibility === 'list')
    .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100))
    .map((m) => ({ id: `${m.slug}[${typeof m.default_reasoning_level === 'string' ? m.default_reasoning_level : 'medium'}]`, name: `${m.display_name ?? m.slug} (Codex)` }))
}
