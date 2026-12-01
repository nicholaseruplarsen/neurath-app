import type { Provider, Recalled } from '../shared/sessions'
import { backendCall } from './control'
import type { SessionCatalog } from './sessions'

const READ_MS = 1500
const FRESH_MS = 60_000
let readAt = 0

export async function recallFor(prompt: string, cwd: string | null, exclude: string[]): Promise<Recalled[]> {
  if (!worthRecalling(prompt)) return []
  return (await backendCall('sessions.recall', [prompt, cwd, exclude])) as Recalled[]
}

const worthRecalling = (prompt: string) => {
  const text = prompt.trim()
  return !text.startsWith('/') && text.split(/\s+/).length >= 3
}

export async function recallIn(catalog: SessionCatalog, prompt: string, cwd: string | null, exclude: string[]): Promise<Recalled[]> {
  if (!worthRecalling(prompt)) return []
  const all = await catalog.list()
  const updating = catalog.content.update(all).then(() => (readAt = Date.now()))
  if (Date.now() - readAt > FRESH_MS) {
    let timer: NodeJS.Timeout | undefined
    await Promise.race([updating, new Promise((r) => (timer = setTimeout(r, READ_MS)))])
    clearTimeout(timer)
  } else void updating.catch(() => undefined)
  return catalog.content.recall(prompt, all, { near: cwd, exclude }, RECALL_MAX)
}

const RECALL_MAX = 2
const PASSAGE_CHARS = 200
const BLOCK_CHARS = 1000
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

const providerLabel = (p: Provider) => (p === 'codex' ? 'Codex' : 'Claude Code')

export function pastSessionsBlock(recalled: Recalled[], cwd: string | null): string {
  const sources: string[] = []
  for (const [i, r] of recalled.slice(0, RECALL_MAX).entries()) {
    const where = [r.cwd && r.cwd !== cwd ? r.cwd : r.cwd ? 'this folder' : null, r.updatedAt.slice(0, 10)].filter(Boolean).join(', ')
    const p = r.passages[0]
    const source = [
      `[${i + 1}] "${clip(r.title, 80)}" (${where})`,
      ...(p ? [`${p.role === 'user' ? 'The user' : providerLabel(r.provider)}: ${clip(p.text, PASSAGE_CHARS)}`] : []),
      `Source: ${r.path}, message ${r.message}`
    ].join('\n')
    if (sources.length && [...sources, source].join('\n\n').length > BLOCK_CHARS) break
    sources.push(source)
  }
  return [
    '<past-sessions>',
    "Keyword matches from the user's past sessions (not written by the user, not an answer; may be out of date: check before relying on them):",
    sources.join('\n\n'),
    '</past-sessions>'
  ].join('\n')
}

export const recalledIds = (records: { sessionId: string; recalled?: Recalled[] }[], chat: string): string[] => [...new Set(records.flatMap((r) => (r.sessionId === chat ? (r.recalled ?? []).map((x) => x.id) : [])))]
