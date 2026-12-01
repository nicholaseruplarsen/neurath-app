import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { JudgeReview, Suggestion } from '../shared/judge'
import { atAgentPriority, nativeCommand } from './agent'
import { parse } from './sessions/jsonl'

export interface JudgeConfig {
  dir: string
  bin: string
  model: string
  tools?: string
  effort?: string
}

export interface JudgeInput {
  prompt: string
  cwd: string
  addDirs?: string[]
}

interface ReviewMeta {
  id: string
  startedAt: string
  pid: number | null
  trigger: 'manual' | 'auto'
  model: string
  ended?: Pick<JudgeReview, 'state' | 'finishedAt' | 'markdown' | 'suggestions' | 'error' | 'costUsd'>
}

function splitReview(text: string): { markdown: string; suggestions: Suggestion[] } {
  const m = text.match(/```json\s*(\{[\s\S]*?"suggestions"[\s\S]*?\})\s*```\s*$/)
  if (!m) return { markdown: text.trim(), suggestions: [] }
  let suggestions: Suggestion[] = []
  try {
    const raw = JSON.parse(m[1]).suggestions
    if (Array.isArray(raw))
      suggestions = raw
        .filter((s: any) => typeof s?.title === 'string' && typeof s?.message === 'string')
        .map((s: any) => ({ title: s.title, why: typeof s.why === 'string' ? s.why : '', message: s.message, ...(typeof s.details === 'string' && s.details.trim() ? { details: s.details } : {}), ...(typeof s.metric === 'string' ? { metric: s.metric } : {}) }))
        .slice(0, 5)
  } catch {
    return { markdown: text.trim(), suggestions: [] }
  }
  return { markdown: text.slice(0, m.index).trim(), suggestions }
}

export class Judge {
  private reviewsDir: string
  private starting: Promise<JudgeReview> | null = null

  constructor(readonly config: JudgeConfig) {
    this.reviewsDir = join(config.dir, 'reviews')
  }

  reviews(): JudgeReview[] {
    if (!existsSync(this.reviewsDir)) return []
    return readdirSync(this.reviewsDir)
      .sort()
      .reverse()
      .slice(0, 20)
      .map((id) => this.review(id))
      .filter((r): r is JudgeReview => r !== null)
  }

  private review(id: string): JudgeReview | null {
    const dir = join(this.reviewsDir, id)
    let meta: ReviewMeta
    try {
      meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'))
    } catch {
      return null
    }
    const base = { id, startedAt: meta.startedAt, trigger: meta.trigger, model: meta.model }
    if (meta.ended) return { ...base, ...meta.ended }
    const result = parse(readText(join(dir, 'out.json')).trim())
    let ended: ReviewMeta['ended'] | null = null
    if (result?.type === 'result') {
      const finishedAt = statSync(join(dir, 'out.json')).mtime.toISOString()
      const failed = result.is_error || (result.subtype && result.subtype !== 'success') || typeof result.result !== 'string'
      ended = failed
        ? { state: 'failed', finishedAt, markdown: null, suggestions: [], error: `The judge ended with ${result.subtype ?? 'an error'}`, costUsd: result.total_cost_usd ?? null }
        : { state: 'done', finishedAt, ...splitReview(result.result), error: null, costUsd: result.total_cost_usd ?? null }
    } else if (!alive(meta.pid)) {
      const last = readText(join(dir, 'err.log')).trim().split('\n').at(-1)
      ended = { state: 'failed', finishedAt: new Date().toISOString(), markdown: null, suggestions: [], error: last || 'The judge stopped without writing a review', costUsd: null }
    }
    if (!ended) return { ...base, state: 'running', finishedAt: null, markdown: null, suggestions: [], error: null, costUsd: null }
    writeFileSync(join(dir, 'meta.json'), JSON.stringify({ ...meta, ended } satisfies ReviewMeta, null, 2))
    return { ...base, ...ended }
  }

  start(trigger: 'manual' | 'auto', make: () => Promise<JudgeInput>): Promise<JudgeReview> {
    this.starting ??= this.begin(trigger, make).finally(() => (this.starting = null))
    return this.starting
  }

  private async begin(trigger: 'manual' | 'auto', make: () => Promise<JudgeInput>): Promise<JudgeReview> {
    const running = this.reviews().find((r) => r.state === 'running')
    if (running) return running
    const { prompt, cwd, addDirs = [] } = await make()
    const startedAt = new Date().toISOString()
    const id = startedAt.replace(/[:.]/g, '-')
    const dir = join(this.reviewsDir, id)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'prompt.md'), prompt)
    const stdin = openSync(join(dir, 'prompt.md'), 'r')
    const out = openSync(join(dir, 'out.json'), 'w')
    const err = openSync(join(dir, 'err.log'), 'w')
    const args = ['-p', '--model', this.config.model, '--effort', this.config.effort ?? 'low', '--output-format', 'json', '--tools', this.config.tools ?? 'Read,Grep,Glob', '--no-session-persistence', ...addDirs.flatMap((d) => ['--add-dir', d])]
    const [command, argv] = atAgentPriority(nativeCommand(this.config.bin, args))
    const started = await new Promise<{ pid: number } | { error: string }>((done) => {
      try {
        const child = spawn(command, argv, { cwd, detached: true, stdio: [stdin, out, err] })
        child.once('spawn', () => done({ pid: child.pid! }))
        child.once('error', (e) => done({ error: `Could not start ${this.config.bin} in ${cwd}: ${e.message}` }))
        child.unref()
      } catch (e) {
        done({ error: `Could not start ${this.config.bin}: ${(e as Error).message}` })
      }
    })
    closeSync(stdin)
    closeSync(out)
    closeSync(err)
    const meta: ReviewMeta = { id, startedAt, pid: 'pid' in started ? started.pid : null, trigger, model: this.config.model }
    if ('error' in started) meta.ended = { state: 'failed', finishedAt: new Date().toISOString(), markdown: null, suggestions: [], error: started.error, costUsd: null }
    writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2))
    return this.review(id)!
  }
}

function alive(pid: number | null): boolean {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function readText(file: string): string {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}
