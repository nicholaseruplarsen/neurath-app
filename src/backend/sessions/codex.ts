import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { SessionItem, SessionSummary, ToolItem } from '../../shared/sessions'
import type { FullTranscript } from './present'
import { codexToolView } from '../../shared/tools'
import { oneLine } from './claude'
import { eachLine, parse } from './jsonl'

export async function listCodexFiles(codexDir: string): Promise<string[]> {
  const files: string[] = []
  async function walk(dir: string, depth: number): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      const p = join(dir, e.name)
      if (e.isDirectory() && depth < 3) await walk(p, depth + 1)
      else if (e.isFile() && e.name.startsWith('rollout-') && e.name.endsWith('.jsonl')) files.push(p)
    }
  }
  await walk(join(codexDir, 'sessions'), 0)
  return files
}

export async function readCodexIndex(codexDir: string): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  await eachLine(join(codexDir, 'session_index.jsonl'), (line) => {
    const o = parse(line)
    if (o?.id && o.thread_name) names.set(o.id, o.thread_name)
  }).catch(() => undefined)
  return names
}

export function isInjected(text: string): boolean {
  return /^(<[a-z_]+>|<(environment_context|user_instructions|skills_instructions|permissions|turn_aborted|user_shell_command)|# AGENTS\.md instructions|Here is a list of (plugins|skills|apps))/.test(text.trimStart())
}

export function messageText(payload: any): string {
  return (Array.isArray(payload?.content) ? payload.content : [])
    .map((c: any) => (typeof c?.text === 'string' ? c.text : ''))
    .join('')
}

export async function summarizeCodex(path: string, names: Map<string, string>): Promise<SessionSummary> {
  const st = await stat(path)
  let meta: any = null
  let firstPrompt: string | null = null

  await eachLine(path, (line) => {
    if (!meta) {
      const o = parse(line)
      if (o?.type === 'session_meta') meta = o.payload
    }
    if (line.includes('"role":"user"')) {
      const o = parse(line)
      if (o?.type === 'response_item' && o.payload?.type === 'message' && o.payload.role === 'user') {
        const text = messageText(o.payload)
        if (text && !isInjected(text)) firstPrompt = text
      }
    }
    return !(meta && firstPrompt)
  })

  const fromName = path.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/)?.[1]
  const id: string = meta?.id ?? fromName ?? path
  return {
    provider: 'codex',
    id,
    title: names.get(id) ?? (firstPrompt ? oneLine(firstPrompt) : 'Untitled thread'),
    cwd: meta?.cwd ?? null,
    branch: meta?.git?.branch ?? null,
    updatedAt: st.mtime.toISOString(),
    startedAt: meta?.timestamp ?? null,
    cliVersion: meta?.cli_version ?? null,
    path,
    sizeBytes: st.size
  }
}

export async function readCodex(path: string, summary: SessionSummary): Promise<FullTranscript> {
  const items: SessionItem[] = []
  const calls = new Map<string, ToolItem>()
  let cwd = summary.cwd

  await eachLine(path, (line) => {
    const o = parse(line)
    if (!o) return
    const time: string | null = o.timestamp ?? null
    if (o.type === 'compacted') {
      items.push({ kind: 'event', time, text: 'Context compacted' })
      return
    }
    if (o.type === 'turn_context' && typeof o.payload?.cwd === 'string') cwd = o.payload.cwd
    if (o.type !== 'response_item') return
    const p = o.payload ?? {}

    if (p.type === 'message' && (p.role === 'user' || p.role === 'assistant')) {
      const text = messageText(p)
      if (text.trim() && !isInjected(text)) items.push({ kind: 'message', role: p.role, time, text })
    } else if (p.type === 'function_call' || p.type === 'custom_tool_call' || p.type === 'local_shell_call') {
      const raw = p.arguments ?? p.input ?? (p.action ? JSON.stringify({ action: p.action }) : '')
      const args = typeof raw === 'string' ? raw : JSON.stringify(raw)
      let workdir: unknown
      try {
        workdir = JSON.parse(args)?.workdir
      } catch {
      }
      const tool: ToolItem = {
        kind: 'tool',
        id: p.call_id,
        name: p.namespace ? `${p.namespace}.${p.name}` : p.name ?? p.type,
        args,
        time,
        status: 'pending',
        output: '',
        cwd: typeof workdir === 'string' && workdir.startsWith('/') ? workdir : cwd,
        view: codexToolView(p.namespace ? '' : p.name ?? p.type, args)
      }
      if (p.call_id) calls.set(p.call_id, tool)
      items.push(tool)
    } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output' || p.type === 'local_shell_call_output') {
      const tool = calls.get(p.call_id)
      if (!tool) return
      const out = typeof p.output === 'string' ? p.output : Array.isArray(p.output) ? p.output.map((c: any) => c?.text ?? '').join('') : JSON.stringify(p.output ?? '')
      tool.output = codexOutput(out)
      tool.status = /"exit_code":\s*[1-9]|Process exited with code [1-9]|^Error\b/m.test(out) ? 'error' : 'ok'
      tool.ended = time
    }
  })

  return { summary, items, resumeCommand: `codex resume ${summary.id}` }
}

function codexOutput(out: string): string {
  const records = [...out.matchAll(/^\{"chunk_id".*\}$/gm)].flatMap((m) => {
    try {
      const r = JSON.parse(m[0])
      return typeof r.output === 'string' ? [r.output] : []
    } catch {
      return []
    }
  })
  if (records.length) return records.join('\n').replace(/\n$/, '')
  const body = out.match(/^(?:Exit code: \d+\n)?(?:Chunk ID: .*\n)?(?:Wall time: .*\n)?(?:Process exited with code \d+\n)?(?:Original token count: .*\n)?Output:\n([\s\S]*)$/)
  return body ? body[1].replace(/\n$/, '') : out
}
