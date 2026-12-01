import {
  runlogTarget,
  scoreTables,
  type ExperimentRecord,
  type ExperimentResult,
  type ExperimentsFull,
  type ExperimentsResult,
  type RelatedInquiry,
  type RunlogStatus
} from '../shared/runlog'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { swr } from './swr'

const PAGE = 200
const DEFAULT_LIMIT = 200

export class RunlogClient {
  readonly url: string
  private readonly token: string | undefined
  private readonly scored = new WeakMap<ExperimentRecord, boolean>()

  constructor(env: NodeJS.ProcessEnv = process.env, private readonly ready: (url: string, stalled?: boolean) => Promise<void> = () => Promise.resolve()) {
    const target = runlogTarget(env)
    this.url = target.url
    this.token = target.token
  }

  private async get<T>(path: string): Promise<T> {
    await this.ready(this.url)
    const res = await fetch(`${this.url}${path}`, {
      headers: this.token ? { Authorization: `Bearer ${this.token}` } : {},
      signal: AbortSignal.timeout(8000)
    })
    if (!res.ok) throw new Error(`${res.status} ${res.statusText} from ${path.split('?')[0]}`)
    return (await res.json()) as T
  }

  private async all(query: string): Promise<any[]> {
    const out: any[] = []
    for (let offset = 0; ; offset += PAGE) {
      const page = await this.get<any[]>(`/api/inquiries?${query}&limit=${PAGE}&offset=${offset}`)
      out.push(...page)
      if (page.length < PAGE) return out
    }
  }

  full(): Promise<ExperimentsFull> {
    const key = `runlog.experiments ${this.url}`
    const persist = join(homedir(), '.neurath', 'cache', `runlog-experiments-${createHash('sha1').update(key).digest('hex').slice(0, 12)}.json`)
    return swr.get(key, 2 * 60_000, () => this.loadExperiments(), { persist }).catch((e: unknown) => ({ ok: false as const, url: this.url, error: describe(e) }))
  }

  async experiments(limit = DEFAULT_LIMIT, offset = 0): Promise<ExperimentsResult> {
    const all = await this.full()
    if (!all.ok) return all
    const from = Math.max(0, Number(offset) || 0)
    const n = Math.max(0, Number(limit) || DEFAULT_LIMIT)
    const experiments = all.experiments.slice(from, from + n).map((e) => {
      let scored = this.scored.get(e)
      if (scored === undefined) this.scored.set(e, (scored = scoreTables(e.config).length > 0))
      return { id: e.id, seq: e.seq, title: e.title, status: e.status, created: e.created, modified: e.modified, scored }
    })
    return { ok: true, url: all.url, total: all.experiments.length, experiments }
  }

  async experiment(seq: number): Promise<ExperimentResult> {
    const all = await this.full()
    if (!all.ok) return all
    const e = all.experiments.find((x) => x.seq === Number(seq))
    if (!e) return { ok: false, url: all.url, error: `no Experiment#${seq}` }
    const related: Record<string, RelatedInquiry> = {}
    for (const id of [...e.producedBy, ...e.favors, ...e.proves]) if (all.related[id]) related[id] = all.related[id]
    return { ok: true, url: all.url, experiment: e, related }
  }

  status(): Promise<RunlogStatus> {
    return swr.get(`runlog.status ${this.url}`, 20_000, () => this.loadStatus())
  }

  private async loadExperiments(): Promise<ExperimentsFull> {
    {
      const fields = 'fields=id&fields=kind&fields=seq&fields=title&fields=status'
      const [rows, issues, beliefs] = await Promise.all([
        this.all('kind=Experiment'),
        this.all(`kind=Issue&${fields}`),
        this.all(`kind=Belief&${fields}`)
      ])
      const related = [...issues, ...beliefs]
      const ids = (xs: unknown) => (Array.isArray(xs) ? xs.map((x: any) => x?.id).filter(Boolean) : [])
      const experiments: ExperimentRecord[] = rows.map((r) => ({
        id: r.id,
        seq: r.seq,
        title: r.title,
        status: r.status ?? null,
        owner: r.owner ?? null,
        created: r.created,
        modified: r.modified ?? null,
        description: r.description ?? null,
        outcome: r.outcome ?? null,
        labels: Array.isArray(r.labels) ? r.labels : [],
        config: r.config ?? null,
        producedBy: ids(r.produced_by),
        favors: ids(r.favors),
        proves: ids(r.proves),
        codeChanges: Array.isArray(r.codechanges) ? r.codechanges.length : 0
      }))
      experiments.sort((a, b) => b.created.localeCompare(a.created) || b.seq - a.seq)
      const byId: Record<string, RelatedInquiry> = {}
      for (const r of related) if (r.id) byId[r.id] = { kind: r.kind ?? 'Issue', seq: r.seq, title: r.title, status: r.status ?? null }
      return { ok: true, url: this.url, experiments, related: byId }
    }
  }

  async recheck(): Promise<RunlogStatus> {
    const s = await this.loadStatus()
    swr.invalidate(`runlog.status ${this.url}`)
    return s
  }

  private async loadStatus(stalled = false): Promise<RunlogStatus> {
    try {
      await this.ready(this.url, stalled)
      await fetch(`${this.url}/trax/`, { redirect: 'manual', signal: AbortSignal.timeout(4000) })
      return { reachable: true, url: this.url }
    } catch (e) {
      if (!stalled && describe(e) === 'timed out') return this.loadStatus(true)
      return { reachable: false, url: this.url, error: describe(e) }
    }
  }
}

function describe(e: unknown): string {
  const err = e as { cause?: { code?: string }; name?: string; message?: string }
  if (err?.cause?.code === 'ECONNREFUSED') return 'connection refused'
  if (err?.name === 'TimeoutError') return 'timed out'
  return err?.message ?? String(e)
}
