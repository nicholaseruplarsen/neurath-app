import { execFile } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { agyBinary } from './acp-client'

export const WEB_SEARCH_MODEL = 'Gemini 3.8 Flash (Low)'
const TIMEOUT_MS = 90_000

export const WEB_SEARCH_TOOL = {
  name: 'web_search',
  description: 'Search the web (Google, via a cheap Gemini Flash model on the existing subscription) and get a concise answer with the source URLs it came from. The default way to search: use it before guessing at versions, APIs, prices, docs, papers or recent events. About 5-15 s per call. Fetch a source yourself when the exact wording matters.',
  inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'What to find out, as a question or search terms' } }, required: ['query'] }
}

export const WEB_SEARCH_LINE = 'Search before you guess: web_search (cited answers) for versions, APIs, docs, papers and recent facts.'

export type WebSearchResult = { answer: string; sources: string[]; model: string; ms: number; tokens: number | null }

export function searchPrompt(query: string): string {
  return `Search the web with Google to answer this, then reply concisely (at most about 150 words) with only facts the sources support, followed by a "Sources:" list of the URLs you used, one per line. Do not read or change any local files.\n\nQuery: ${query}`
}

const URL_RE = /https?:\/\/[^\s<>()"'`\]]+/g

export function parseAgy(stdout: string): { answer: string; sources: string[]; tokens: number | null } {
  let j: any
  try {
    j = JSON.parse(stdout.trim().split('\n').filter((l) => l.startsWith('{')).pop() ?? '')
  } catch {
    throw new Error(`agy gave no JSON result: ${stdout.trim().slice(-300) || '(empty output)'}`)
  }
  if (j.status !== 'SUCCESS') throw new Error(`agy search failed: ${String(j.error || j.finished_reason || j.status).split('\n')[0]}`)
  const text = String(j.response ?? '').trim()
  if (!text) throw new Error('agy answered with an empty response')
  const sources = [...new Set((text.match(URL_RE) ?? []).map((u) => u.replace(/[.,;:]+$/, '')))]
  const answer = text.replace(/\n+\**Sources:?\**:?[\s\S]*$/i, '').trim() || text
  return { answer, sources, tokens: typeof j.usage?.total_tokens === 'number' ? j.usage.total_tokens : null }
}

function log(dir: string, entry: Record<string, unknown>): void {
  try {
    appendFileSync(join(dir, 'web-search.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`)
  } catch {}
}

export async function webSearch(dir: string, query: unknown, by: string): Promise<WebSearchResult> {
  const q = typeof query === 'string' ? query.trim() : ''
  if (!q) throw new Error('web_search needs a query')
  const cwd = join(dir, 'web-search')
  mkdirSync(cwd, { recursive: true })
  const started = Date.now()
  try {
    const stdout = await new Promise<string>((resolve, reject) =>
      execFile(agyBinary(), ['--model', WEB_SEARCH_MODEL, '--output-format', 'json', '-p', searchPrompt(q)], { cwd, timeout: TIMEOUT_MS, maxBuffer: 4 << 20 }, (err, out, errOut) => {
        if (err && !out) {
          const e = err as NodeJS.ErrnoException & { killed?: boolean }
          reject(new Error(e.code === 'ENOENT' ? 'agy isn’t installed on this machine, so web_search is unavailable here' : e.killed ? `agy didn’t answer within ${TIMEOUT_MS / 1000} s` : `agy failed: ${(errOut || e.message).trim().slice(-300)}`))
        } else resolve(out)
      })
    )
    const r = { ...parseAgy(stdout), model: WEB_SEARCH_MODEL, ms: Date.now() - started }
    log(dir, { by, query: q, ok: true, ms: r.ms, tokens: r.tokens, sources: r.sources.length })
    return r
  } catch (e) {
    log(dir, { by, query: q, ok: false, ms: Date.now() - started, error: (e as Error).message })
    throw e
  }
}
