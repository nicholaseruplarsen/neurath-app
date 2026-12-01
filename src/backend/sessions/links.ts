import type { SessionSummary } from '../../shared/sessions'
import { eachLine, parse } from './jsonl'

const INVOKE = '(?:^|[;&|(]\\s*|\\n\\s*)'

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g

export interface ClaudeSignals {
  traxNames: Map<string, string>
  bridgedIds: Set<string>
}

export interface CodexSignals {
  traxNames: Set<string>
}

export async function claudeSignals(path: string): Promise<ClaudeSignals> {
  const traxNames = new Map<string, string>()
  const bridgedIds = new Set<string>()
  const bridgeCalls = new Set<string>()

  await eachLine(path, (line) => {
    if (!line.includes('trax') && !line.includes('codex')) return
    const o = parse(line)
    const content = o?.message?.content
    if (!Array.isArray(content)) return
    for (const block of content) {
      if (block.type === 'tool_use' && typeof block.input?.command === 'string') {
        const cmd: string = block.input.command
        for (const m of cmd.matchAll(new RegExp(`${INVOKE}trax\\s+run\\s+codex\\b[^\\n;&|]*?--as\\s+@?([\\w-]+)`, 'g'))) {
          traxNames.set(m[1], `trax run codex --as ${m[1]}`)
        }
        for (const m of cmd.matchAll(new RegExp(`${INVOKE}trax\\s+send\\s+@?([\\w-]+)`, 'g'))) {
          if (m[1] !== 'help' && !traxNames.has(m[1])) traxNames.set(m[1], `trax send @${m[1]}`)
        }
        if (/codex-chat|codex\s+(resume|exec)\b/.test(cmd)) {
          bridgeCalls.add(block.id)
          for (const id of cmd.match(UUID) ?? []) bridgedIds.add(id)
        }
      } else if (block.type === 'tool_result' && bridgeCalls.has(block.tool_use_id)) {
        const text = typeof block.content === 'string' ? block.content : JSON.stringify(block.content ?? '')
        for (const id of text.match(UUID) ?? []) bridgedIds.add(id)
      }
    }
  })
  return { traxNames, bridgedIds }
}

export async function codexSignals(path: string): Promise<CodexSignals> {
  const traxNames = new Set<string>()
  await eachLine(path, (line) => {
    if (!/"role":\s*"user"/.test(line) || !line.includes('You')) return
    const o = parse(line)
    if (o?.type !== 'response_item') return
    const text = (o.payload?.content ?? []).map((c: any) => c?.text ?? '').join('')
    for (const m of text.matchAll(/You(?:'re| are) "([\w-]+)"/g)) traxNames.add(m[1])
  })
  return { traxNames }
}

export function linkEvidence(lead: ClaudeSignals, worker: SessionSummary, signals: CodexSignals): string | null {
  for (const name of signals.traxNames) {
    const cmd = lead.traxNames.get(name)
    if (cmd) return `Inferred from trax: Claude ran \`${cmd}\`, and this thread was told it is "${name}".`
  }
  if (lead.bridgedIds.has(worker.id)) return 'Inferred from codex-bridge: Claude called codex-chat with this thread’s id.'
  return null
}
