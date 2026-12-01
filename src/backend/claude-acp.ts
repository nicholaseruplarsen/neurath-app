export interface ClaudeAcpOptions {
  options: Record<string, unknown>
  resume: string | null
  mode: string | null
  model: string | null
}

const VALUED = new Set(['--permission-mode', '--input-format', '--output-format', '--resume', '--session-id', '--resume-session-at', '--model', '--tools', '--mcp-config', '--settings', '--append-system-prompt', '--add-dir', '--effort'])
const SWITCHES = new Set(['-p', '--verbose', '--include-partial-messages', '--strict-mcp-config', '--disable-slash-commands', '--fork-session'])

export function claudeAcpOptions(args: string[], chat: string): ClaudeAcpOptions | { error: string } {
  const one = new Map<string, string>()
  const dirs: string[] = []
  const allowed: string[] = []
  const on = new Set<string>()
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--allowedTools') {
      while (i + 1 < args.length && !args[i + 1].startsWith('-')) allowed.push(args[++i])
      continue
    }
    if (SWITCHES.has(a)) {
      on.add(a)
      continue
    }
    if (!VALUED.has(a)) return { error: `the flag ${a} has no ACP equivalent` }
    if (i + 1 >= args.length) return { error: `${a} has no value` }
    const v = args[++i]
    if (a === '--add-dir') dirs.push(v)
    else one.set(a, v)
  }
  const resume = one.get('--resume') ?? null
  const fork = on.has('--fork-session')
  if (fork && !resume) return { error: 'a fork needs the session it forks' }
  if ((!resume || fork) && one.get('--session-id') !== chat) return { error: 'its session id isn’t the chat’s' }
  const json = (flag: string): Record<string, any> | { error: string } | null => {
    const v = one.get(flag)
    if (v === undefined) return null
    try {
      return JSON.parse(v)
    } catch {
      return { error: `${flag} isn’t JSON` }
    }
  }
  const mcp = json('--mcp-config')
  const settings = json('--settings')
  for (const x of [mcp, settings]) if (x && typeof x.error === 'string') return { error: x.error }
  const servers = (mcp as Record<string, any> | null)?.mcpServers
  const options: Record<string, unknown> = {
    ...(one.has('--model') ? { model: one.get('--model') } : {}),
    ...(one.has('--effort') ? { effort: one.get('--effort') } : {}),
    ...(one.has('--tools') ? { tools: one.get('--tools')!.split(',').map((t) => t.trim()).filter(Boolean) } : {}),
    ...(mcp ? { mcpServers: servers ?? {} } : {}),
    ...(on.has('--strict-mcp-config') ? { strictMcpConfig: true } : {}),
    settings: { ...(settings ?? {}), idleCompaction: false },
    ...(dirs.length ? { additionalDirectories: dirs } : {}),
    ...(allowed.length ? { allowedTools: allowed } : {}),
    ...(one.has('--append-system-prompt') ? { systemPrompt: { type: 'preset', preset: 'claude_code', append: one.get('--append-system-prompt') } } : {}),
    ...(one.has('--resume-session-at') ? { resumeSessionAt: one.get('--resume-session-at') } : {}),
    ...(fork ? { forkSession: true } : {}),
    extraArgs: { ...(on.has('--disable-slash-commands') ? { 'disable-slash-commands': null } : {}), ...(!resume || fork ? { 'session-id': chat } : {}) }
  }
  return { options, resume, mode: one.get('--permission-mode') ?? null, model: one.get('--model') ?? null }
}

export function adapterEnv(base: Record<string, string | undefined>, plan: ClaudeAcpOptions): Record<string, string | undefined> {
  return { ...base, ELECTRON_RUN_AS_NODE: '1', ...(plan.model ? { ANTHROPIC_MODEL: plan.model } : {}) }
}

export function newTaskRunner(asked: 'acp' | 'cli' | undefined, s: { claudeAcp: boolean; claudeAcpTasks: boolean }, acpModel: boolean): 'acp' | 'cli' | undefined {
  if (asked) return asked
  return !acpModel && s.claudeAcp && s.claudeAcpTasks ? 'acp' : undefined
}

export function claudeAcpBlocked(o: { box?: string; host?: string; cloud?: boolean; sharedRuntime?: boolean }): string | null {
  if (o.box) return `it runs on the box ${o.box}`
  if (o.host) return `it runs on ${o.host}`
  if (o.cloud) return 'it is a cloud session'
  if (o.sharedRuntime) return 'it runs in the shared runtime'
  return null
}

export function chatOfArgs(args: string[]): string | null {
  const at = (flag: string) => {
    const i = args.indexOf(flag)
    return i >= 0 && i + 1 < args.length ? args[i + 1] : null
  }
  return at('--session-id') ?? at('--resume')
}

type Block = { type: string; [k: string]: unknown }

export function acpPromptOf(content: unknown): Block[] {
  if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : []
  if (!Array.isArray(content)) return []
  return content.flatMap((b: any): Block[] => {
    if (b?.type === 'text' && typeof b.text === 'string') return [{ type: 'text', text: b.text }]
    const src = b?.source
    const uri = `file:///${encodeURIComponent(typeof b?.title === 'string' ? b.title : 'attachment')}`
    if (b?.type === 'image' && src?.type === 'base64') return [{ type: 'image', mimeType: src.media_type, data: src.data }]
    if (b?.type === 'document' && src?.type === 'base64') return [{ type: 'resource', resource: { uri, mimeType: src.media_type, blob: src.data } }]
    if (b?.type === 'document' && src?.type === 'text') return [{ type: 'resource', resource: { uri, mimeType: src.media_type ?? 'text/plain', text: src.data } }]
    return []
  })
}

export interface Uuids {
  waiting: string[]
  ours: Record<string, string>
}

export const NO_UUIDS: Uuids = { waiting: [], ours: {} }

export const sentPrompt = (u: Uuids, uuid: string): Uuids => ({ ...u, waiting: [...u.waiting, uuid] })

export function translateFrame(u: Uuids, msg: any): { uuids: Uuids; out: unknown[] } {
  let uuids = u
  const bound: unknown[] = []
  const ours = (theirs: unknown): unknown => (typeof theirs === 'string' && uuids.ours[theirs]) || theirs
  const bind = (theirs: unknown) => {
    if (typeof theirs !== 'string' || uuids.ours[theirs] || !uuids.waiting.length) return
    const [mine, ...rest] = uuids.waiting
    uuids = { waiting: rest, ours: { ...uuids.ours, [theirs]: mine } }
    bound.push({ type: 'system', subtype: 'neurath_uuid', uuid: mine, transcript: theirs })
  }
  if (msg?.type === 'command_lifecycle' && typeof msg.command_uuid === 'string') {
    bind(msg.command_uuid)
    return { uuids, out: [...bound, { ...msg, command_uuid: ours(msg.command_uuid) }] }
  }
  if (msg?.type === 'user' && msg.isReplay) {
    bind(msg.uuid)
    return { uuids, out: bound }
  }
  if (msg && (Array.isArray(msg.user_message_uuids) || typeof msg.user_message_uuid === 'string')) {
    const out = { ...msg }
    if (Array.isArray(msg.user_message_uuids)) out.user_message_uuids = msg.user_message_uuids.map(ours)
    if (typeof msg.user_message_uuid === 'string') out.user_message_uuid = ours(msg.user_message_uuid)
    return { uuids, out: [out] }
  }
  return { uuids, out: [msg] }
}

const SIGNALS: Record<string, number> = { SIGHUP: 1, SIGINT: 2, SIGKILL: 9, SIGTERM: 15 }

export function exitCodeOf(error: string): number | null {
  const code = error.match(/exited with code (\d+)/)
  if (code) return Number(code[1])
  const signal = error.match(/terminated by signal (SIG[A-Z]+)/)
  if (signal) return 128 + (SIGNALS[signal[1]] ?? 0)
  return /ProcessTransport|terminated process|Failed to write to process stdin|session has ended/i.test(error) ? 1 : null
}
