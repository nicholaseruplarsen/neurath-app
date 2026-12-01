import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import type { LiveReply, QueuedMessage } from '../shared/agent'
import type { ToolItem } from '../shared/sessions'
import { codexToolView } from '../shared/tools'
import { AttachmentStore } from './attachments'

export function codexBinary(env: NodeJS.ProcessEnv = process.env, platform = process.platform, available: (path: string) => boolean = existsSync): string {
  if (env.HARNESS_CODEX_BIN) return env.HARNESS_CODEX_BIN
  if (env.CODEX_CLI_PATH && available(env.CODEX_CLI_PATH)) return env.CODEX_CLI_PATH
  const bundled = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
  return platform === 'darwin' && available(bundled) ? bundled : 'codex'
}

export function codexTurnError(code: number | null, result: { is_error?: boolean; subtype?: string } | null, stderr: string): string | null {
  if (code === 0 && result && !result.is_error) return null
  let detail = result?.subtype || stderr.trim().slice(-1000)
  try {
    const parsed = JSON.parse(detail)
    detail = parsed.error?.message || parsed.message || detail
  } catch { }
  const reason = result?.is_error ? 'Codex failed to complete the turn' : code !== 0 ? `Codex exited with code ${code}` : 'Codex exited without finishing the turn'
  return `${reason}${detail ? `: ${detail}` : ''}`
}

export function codexInput(entry: Pick<QueuedMessage, 'text' | 'attachments'>, store: AttachmentStore, dir: string): { input: string; images: string[] } {
  const parts = [entry.text]
  const images: string[] = []
  for (const a of entry.attachments) {
    const bytes = store.bytes(a.id)
    if (!bytes) throw new Error(`Attachment missing: ${a.name}`)
    const path = join(dir, a.id)
    if (a.kind === 'image') images.push(path)
    else if (a.kind === 'text') parts.push(`Attached file ${JSON.stringify(a.name)}:\n${bytes.toString('utf8')}`)
    else parts.push(`Attached PDF ${JSON.stringify(a.name)} is stored at ${JSON.stringify(path)}. Read it with your file tools.`)
  }
  return { input: parts.join('\n\n'), images }
}

export function streamCodexReply(
  out: NodeJS.ReadableStream,
  report: (reply: LiveReply) => void,
  onThread: (id: string) => void,
  onResult: (result: { is_error: boolean; subtype?: string }) => void,
  cwd: string
): void {
  let text = ''
  let textAfter = 0
  let tools: ToolItem[] = []
  createInterface({ input: out }).on('line', (line) => {
    let event: any
    try { event = JSON.parse(line) } catch { return }
    if (event.type === 'thread.started' && typeof event.thread_id === 'string') onThread(event.thread_id)
    if (event.type === 'turn.completed') onResult({ is_error: false })
    if (event.type === 'turn.failed' || event.type === 'error') {
      onResult({ is_error: true, subtype: event.error?.message || event.message })
      text = event.error?.message || event.message || 'Codex failed to complete the turn'
    }
    const item = event.item
    if (item && /^item\.(started|updated|completed)$/.test(event.type)) {
      if (item.type === 'agent_message') {
        text = item.text ?? ''
        textAfter = tools.length
      } else if (['command_execution', 'file_change', 'mcp_tool_call', 'web_search'].includes(item.type)) {
        const prior = tools.find((t) => t.id === item.id)
        const name = item.type === 'command_execution' ? 'exec_command' : item.type === 'mcp_tool_call' ? `mcp__${item.server}__${item.tool}` : item.type
        const args = item.type === 'command_execution' ? JSON.stringify({ cmd: item.command }) : JSON.stringify(item.arguments ?? item.changes ?? { query: item.query })
        const ended = event.type === 'item.completed'
        const tool: ToolItem = {
          kind: 'tool', id: item.id, name, args, cwd,
          time: prior?.time ?? new Date().toISOString(),
          status: ended ? (item.status === 'failed' || item.exit_code > 0 || item.error ? 'error' : 'ok') : 'pending',
          output: item.aggregated_output ?? (item.error ? JSON.stringify(item.error) : item.result ? JSON.stringify(item.result) : ''),
          ...(ended ? { ended: new Date().toISOString() } : {}),
          view: codexToolView(name, args)
        }
        tools = [...tools.filter((t) => t.id !== item.id), tool].slice(-20)
      }
    }
    report({ text, tools, textAfter })
  })
}

export function codexModels(): { id: string; name: string }[] {
  try {
    const dir = process.env.HARNESS_CODEX_DIR || process.env.CODEX_HOME || join(homedir(), '.codex')
    const cache = JSON.parse(readFileSync(join(dir, 'models_cache.json'), 'utf8'))
    return (cache.models ?? [])
      .filter((m: any) => m.visibility === 'list' && typeof m.slug === 'string')
      .sort((a: any, b: any) => (a.priority ?? 100) - (b.priority ?? 100))
      .map((m: any) => ({ id: m.slug, name: m.display_name || m.slug }))
  } catch { return [] }
}
