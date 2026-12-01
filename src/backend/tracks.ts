import type { KbCommit, KbIndex, KbPost, KbPostInfo } from '../shared/kb'
import { PLATFORM_PROJECTS } from '../shared/platform'
import {
  EMPTY_TRACK,
  beliefVerdict,
  coverageVerdict,
  kindOfRef,
  REF_RE,
  refOfMatch,
  refsIn,
  type BeliefRow,
  type TrackMention,
  type Evidence,
  type EvidenceLite,
  type Outcome,
  type PredictionRow,
  type RunRow,
  type TrackChart,
  type TrackIdea,
  type TrackNotice,
  type TrackRecord,
  type TrackSummary,
  type TrackView,
  type ValidatorRole,
  type Verdict
} from '../shared/tracks'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { JudgeReview } from '../shared/judge'
import type { TrackAudit, TrackAudits } from '../shared/tracks'
import type { Judge } from './judge'
import { trackAuditPrompt } from './research'
import { swr } from './swr'

const AUDIT_JSON = /```json\s*(\{[\s\S]*?"saturation"[\s\S]*?\})\s*```\s*$/
const MAX_AUDIT_REFS = 150

function auditOf(r: JudgeReview): TrackAudit {
  const m = r.markdown ? AUDIT_JSON.exec(r.markdown) : null
  let verdict: TrackAudit['verdict'] = null
  if (m) {
    try {
      const s = JSON.parse(m[1]).saturation
      if (s && (s.verdict === 'saturated' || s.verdict === 'not_saturated')) verdict = { verdict: s.verdict, confidence: typeof s.confidence === 'number' ? s.confidence : null, note: String(s.note ?? '').trim() }
    } catch {
      verdict = null
    }
  }
  const markdown = r.markdown && m ? r.markdown.slice(0, m.index).trim() : r.markdown
  return { id: r.id, state: r.state, startedAt: r.startedAt, finishedAt: r.finishedAt, markdown, error: r.error ?? (r.state === 'done' && !verdict ? 'The audit ended without a saturation verdict' : null), costUsd: r.costUsd, verdict }
}

export interface TrackDeps {
  auditJudge(id: string): Judge
  auditDir(id: string): string
  index(): Promise<KbIndex>
  readMany(ids: string[]): Promise<Record<string, KbPost>>
  data(path: string): Promise<{ text: string }>
  writeData(path: string, content: string, author: string, reason: string): Promise<unknown>
  history(id: string): Promise<KbCommit[]>
  api(path: string): Promise<unknown>
  raw(path: string): Promise<unknown>
}

const P = '/api/addons/platform'
const MAX_CHARTS = 12
const MAX_OUTCOMES = 1500
const PAGE = 500

interface Card {
  run_id: string
  project: string
  effort: string | null
  title: string
  status: string
  started: number | null
  ended: number | null
  cost_usd?: number | null
  machine?: string | null
  source?: { sweep?: string | string[] } | null
  gates?: { a?: { pass?: boolean } } | null
  predictions?: { seq: number; coord_id: string | null; quantity_key: string | null; quantiles: Record<string, number> | null; status?: string; observed: number | null }[] | null
}

interface Belief {
  id: string
  seq: number
  title: string
  description: string | null
  judgement: string | null
  confidence: number | null
}

interface Law {
  quantity: string
  project: string
  theories: { seq: number; title: string; registered: { seq: number; x: number; q05: number; q50: number; q95: number; observed: number | null; status: string; axis: string }[] }[]
}

interface RawPrediction {
  seq: number | string
  title?: string
  labels?: string[]
  quantity?: { sweep_id?: string; metric?: string; quantity?: string; key?: string } | null
  quantiles?: Record<string, number> | null
  resolution?: { status?: string; observed?: number | null; cover90?: number | null; resolved?: string | null } | null
}

interface PlatformIndex {
  runs: RunRow[]
  byRun: Map<string, RunRow>
  runPreds: Map<string, PredictionRow[]>
  bySeq: Map<number, PredictionRow>
  byCoord: Map<string, PredictionRow>
  bySweep: Map<string, PredictionRow[]>
  preds: PredictionRow[]
  beliefs: Belief[]
  laws: Law[]
  whyGate: Record<string, { open?: number; overdue?: unknown[] }>
  whyAt: string | null
  errors: string[]
}

const sweepsOf = (c: Card): string[] => {
  const s = c.source?.sweep
  return Array.isArray(s) ? s.map(String) : s ? [String(s)] : []
}

const inside = (p: { q05: number | null; q95: number | null; observed: number | null }) =>
  p.observed === null || p.q05 === null || p.q95 === null ? null : p.observed >= Math.min(p.q05, p.q95) && p.observed <= Math.max(p.q05, p.q95)

const iso = (t: number | null) => (t ? new Date(t < 1e12 ? t * 1000 : t).toISOString() : null)
const fin = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function slim(p: RawPrediction): PredictionRow {
  const labels = p.labels ?? []
  const label = (k: string) => labels.find((l) => l.startsWith(`${k}:`))?.slice(k.length + 1) ?? null
  const effort = label('effort')
  const q = p.quantiles ?? {}
  const res = p.resolution ?? {}
  const resolved = res.status === 'resolved'
  const observed = resolved ? fin(res.observed) : null
  const row: PredictionRow = {
    seq: Number(p.seq),
    id: label('coord'),
    quantity: p.quantity?.metric ?? p.quantity?.quantity ?? p.title?.replace(/^[^:]*:\s*/, '') ?? null,
    q05: fin(q.q05),
    q50: fin(q.q50),
    q95: fin(q.q95),
    observed,
    status: res.status ?? null,
    inside90: null,
    run: null,
    sweep: p.quantity?.sweep_id ?? null,
    project: label('project') ?? (effort ? 'venture' : null),
    effort,
    resolvedAt: resolved ? (res.resolved ?? null) : null
  }
  row.inside90 = resolved && typeof res.cover90 === 'number' ? res.cover90 === 1 : inside(row)
  return row
}

export class Tracks {
  constructor(private deps: TrackDeps) {}

  private platform(fresh = false): Promise<PlatformIndex> {
    return swr.get('tracks.platform', 60_000, () => this.loadPlatform(fresh), { fresh })
  }

  private predictions(fresh = false): Promise<PredictionRow[]> {
    return swr.get(
      'tracks.predictions',
      5 * 60_000,
      async () => {
        const out: PredictionRow[] = []
        for (let off = 0; off < 50_000; off += PAGE) {
          const page = (await this.deps.raw(`/api/inquiries?kind=Prediction&limit=${PAGE}&offset=${off}`)) as RawPrediction[]
          if (!Array.isArray(page) || !page.length) break
          for (const p of page) out.push(slim(p))
          if (page.length < PAGE) break
        }
        return out
      },
      { fresh }
    )
  }

  private async loadPlatform(fresh: boolean): Promise<PlatformIndex> {
    const errors: string[] = []
    const soft = <T,>(p: Promise<unknown>, what: string, empty: T): Promise<T> =>
      p.then(
        (v) => v as T,
        (e: Error) => {
          errors.push(`${what}: ${e.message}`)
          return empty
        }
      )
    const list = await soft<{ runs?: { run_id: string }[] }>(this.deps.api(`${P}/runs?limit=500`), 'run cards', { runs: [] })
    const [cards, beliefs, laws, summary] = await Promise.all([
      Promise.all((list.runs ?? []).map((r) => soft<Card | null>(this.deps.api(`${P}/runs/${encodeURIComponent(r.run_id)}`), `card ${r.run_id}`, null))),
      soft<Belief[]>(this.deps.api('/api/inquiries?kind=Belief&limit=500'), 'Beliefs', []),
      soft<Law[]>(this.deps.api(`${P}/laws`), 'laws', []),
      soft<{ at?: string; why_gate?: PlatformIndex['whyGate'] }>(this.deps.api(`${P}/summary`), 'summary', {})
    ])
    const preds = await soft<PredictionRow[]>(this.predictions(fresh), 'Predictions', [])
    const bySeq = new Map(preds.map((p) => [p.seq, p]))
    const byCoord = new Map(preds.filter((p) => p.id).map((p) => [p.id!, p]))
    const bySweep = new Map<string, PredictionRow[]>()
    for (const p of preds) if (p.sweep) bySweep.set(p.sweep, [...(bySweep.get(p.sweep) ?? []), p])
    const runs: RunRow[] = []
    const runPreds = new Map<string, PredictionRow[]>()
    for (const c of cards) {
      if (!c || c.project === 'platform') continue
      const rows: PredictionRow[] = (c.predictions ?? []).map((p) => {
        const known = bySeq.get(p.seq)
        if (known) {
          known.run = c.run_id
          return known
        }
        const q = p.quantiles ?? {}
        const row: PredictionRow = { seq: p.seq, id: p.coord_id, quantity: p.quantity_key, q05: q.q05 ?? null, q50: q.q50 ?? null, q95: q.q95 ?? null, observed: p.status === 'resolved' ? (p.observed ?? null) : null, status: p.status ?? null, inside90: null, run: c.run_id, project: c.project, effort: c.effort }
        row.inside90 = inside(row)
        return row
      })
      runPreds.set(c.run_id, rows)
      const resolved = rows.filter((r) => r.inside90 !== null)
      runs.push({
        run_id: c.run_id,
        project: c.project,
        effort: c.effort,
        title: c.title.replace(new RegExp(`^${c.run_id}:\\s*`), ''),
        status: c.status,
        started: c.started,
        ended: c.ended,
        cost_usd: c.cost_usd ?? null,
        machine: c.machine ?? null,
        sweeps: sweepsOf(c),
        n_predictions: rows.length,
        resolved: resolved.length,
        inside90: resolved.filter((r) => r.inside90).length,
        gate_a: c.gates?.a?.pass ?? null
      })
    }
    runs.sort((a, b) => (b.started ?? 0) - (a.started ?? 0))
    return { runs, byRun: new Map(runs.map((r) => [r.run_id, r])), runPreds, bySeq, byCoord, bySweep, preds, beliefs: Array.isArray(beliefs) ? beliefs : [], laws: Array.isArray(laws) ? laws : [], whyGate: summary.why_gate ?? {}, whyAt: summary.at ?? null, errors }
  }

  private inquiry(kind: 'Experiment' | 'Theory', seq: number): Promise<Record<string, unknown> | null> {
    return this.deps.api(`/api/inquiries/${kind}/${seq}`).then(
      (v) => v as Record<string, unknown>,
      () => null
    )
  }

  async record(id: string): Promise<TrackRecord> {
    try {
      const { text } = await this.deps.data(`data/tracks/${id}.json`)
      const r = JSON.parse(text) as Partial<TrackRecord>
      return { ...EMPTY_TRACK, ...r, validators: { internal: r.validators?.internal ?? null, external: r.validators?.external ?? null }, log: Array.isArray(r.log) ? r.log : [] }
    } catch {
      return { ...EMPTY_TRACK, validators: { internal: null, external: null }, log: [] }
    }
  }

  private async topLevel(id: unknown): Promise<{ post: KbPostInfo; posts: KbPostInfo[] }> {
    const key = String(id ?? '').trim()
    const idx = await this.deps.index()
    const post = idx.posts.find((p) => p.id === key)
    if (!post) throw new Error(`No post ${key}; a track is a top-level post (kb.list has the ids)`)
    if (post.parent) throw new Error(`${key} is a deeper post; its track is ${key.split('/')[0]}`)
    return { post, posts: idx.posts.filter((p) => p.id === key || p.id.startsWith(`${key}/`)) }
  }

  private loadList = async (): Promise<TrackSummary[]> => {
    const idx = await this.deps.index()
    return Promise.all(
      idx.posts.filter((p) => !p.parent).map(async (p) => ({ id: p.id, title: p.title, summary: p.summary, record: await this.record(p.id), posts: idx.posts.filter((x) => x.id === p.id || x.id.startsWith(`${p.id}/`)).length }))
    )
  }

  list(): Promise<TrackSummary[]> {
    return swr.get('tracks.list', 30_000, this.loadList)
  }

  async mentions(ref: unknown): Promise<TrackMention[]> {
    const r = String(ref ?? '').trim()
    if (!kindOfRef(r)) throw new Error(`${r || 'An empty ref'} is not a sweep, run, prediction, Experiment, Belief or Theory id`)
    const all = await swr.get('tracks.mentions', 5 * 60_000, async () => {
      const idx = await this.deps.index()
      const ids = idx.posts.map((p) => p.id)
      const out: Record<string, { track: string; post: string; title: string }[]> = {}
      for (let i = 0; i < ids.length; i += 80) {
        const bodies = await this.deps.readMany(ids.slice(i, i + 80))
        for (const p of Object.values(bodies))
          for (const x of refsIn(`${p.summary ?? ''}\n${p.body}`)) (out[x] ??= []).push({ track: p.id.split('/')[0], post: p.id, title: p.title })
      }
      return out
    })
    const hits = all[r] ?? []
    const tracks = await this.list()
    const byTrack = new Map<string, TrackMention>()
    for (const h of hits) {
      const t = tracks.find((x) => x.id === h.track)
      if (!t) continue
      const m = byTrack.get(t.id) ?? { track: t.id, title: t.title, state: t.record.state, posts: [] }
      m.posts.push({ id: h.post, title: h.title })
      byTrack.set(t.id, m)
    }
    return [...byTrack.values()]
  }

  private async write(id: string, rec: TrackRecord, by: string, why: string) {
    await this.deps.writeData(`data/tracks/${id}.json`, `${JSON.stringify(rec, null, 2)}\n`, by, `Track ${id}: ${why}`)
    await swr.get('tracks.list', 30_000, this.loadList, { fresh: true }).catch(() => undefined)
  }

  async validate(id: unknown, role: unknown, verdict: unknown, note: unknown, by: unknown, external = false, review?: string): Promise<TrackRecord> {
    const { post } = await this.topLevel(id)
    const r = role === 'internal' || role === 'external' ? (role as ValidatorRole) : null
    if (!r) throw new Error('role is internal or external')
    if (r === 'external' && !external) throw new Error('The external validator is the research-quality judge’s adversarial audit, not a call')
    if (verdict !== 'saturated' && verdict !== 'not_saturated') throw new Error('verdict is saturated or not_saturated')
    const who = String(by ?? '').trim() || 'Unknown'
    const text = String(note ?? '').trim()
    if (!text) throw new Error('Say why in note: what was checked, and what is or isn’t left to learn')
    const rec = await this.record(post.id)
    const at = new Date().toISOString()
    rec.validators[r] = { verdict, by: who, at, note: text.slice(0, 4000), ...(review ? { review } : {}) }
    const both = rec.validators.internal?.verdict === 'saturated' && rec.validators.external?.verdict === 'saturated'
    let what = `${r} validator: ${verdict === 'saturated' ? 'saturated' : 'not saturated'}`
    if (both && rec.state !== 'saturated') {
      Object.assign(rec, { state: 'saturated', since: at, by: who, reason: 'The internal and external validators agree' })
      what += '; both agree, so the track is saturated'
    } else if (verdict === 'not_saturated' && rec.state === 'saturated') {
      Object.assign(rec, { state: 'reopened', since: at, by: who, reason: `${r} validator: not saturated` })
      what += '; the track is reopened'
    }
    rec.log = [...rec.log, { at, by: who, what: `${what}. ${text}`.slice(0, 600), state: rec.state }].slice(-200)
    await this.write(post.id, rec, who, what)
    return rec
  }

  async audit(id: unknown): Promise<TrackAudit> {
    const { post, posts } = await this.topLevel(id)
    const review = await this.deps.auditJudge(post.id).start('manual', async () => {
      const dir = this.deps.auditDir(post.id)
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(join(dir, 'posts'), { recursive: true })
      const ids = posts.map((p) => p.id)
      for (let i = 0; i < ids.length; i += 80) {
        const bodies = await this.deps.readMany(ids.slice(i, i + 80))
        for (const p of Object.values(bodies)) writeFileSync(join(dir, 'posts', `${p.id.replace(/\//g, '__')}.md`), `# ${p.title}\n\n${p.summary ? `${p.summary}\n\n` : ''}${p.body}`)
      }
      const view = await this.view(post.id, true)
      const evidence = await Promise.all(view.ideas.slice(0, MAX_AUDIT_REFS).map((i) => this.evidence(i.ref).catch((e: Error) => ({ ref: i.ref, error: e.message }))))
      const { charts: _c, outcomes: _o, ...rest } = view
      writeFileSync(join(dir, 'evidence.json'), JSON.stringify({ ...rest, evidence }, null, 1))
      return { prompt: trackAuditPrompt(post.title, post.id), cwd: dir }
    })
    return auditOf(review)
  }

  async audits(id: unknown): Promise<TrackAudits> {
    const { post } = await this.topLevel(id)
    const list = this.deps.auditJudge(post.id).reviews().slice(0, 5).map(auditOf)
    const latest = list.find((a) => a.state === 'done' && a.verdict)
    if (latest?.verdict) {
      const rec = await this.record(post.id)
      if (rec.validators.external?.review !== latest.id && (!rec.since || latest.startedAt >= rec.since || rec.state !== 'reopened'))
        await this.validate(post.id, 'external', latest.verdict.verdict, latest.verdict.note || 'See the audit', `Research-quality judge (audit ${latest.id})`, true, latest.id)
    }
    return { audits: list }
  }

  async reopen(id: unknown, reason: unknown, by: unknown): Promise<TrackRecord> {
    const { post } = await this.topLevel(id)
    const why = String(reason ?? '').trim()
    if (!why) throw new Error('Say why the track reopens: the new idea, result or doubt')
    const who = String(by ?? '').trim() || 'Unknown'
    const rec = await this.record(post.id)
    const at = new Date().toISOString()
    Object.assign(rec, { state: 'reopened', since: at, by: who, reason: why, validators: { internal: null, external: null } })
    rec.log = [...rec.log, { at, by: who, what: `Reopened: ${why}`.slice(0, 600), state: 'reopened' as const }].slice(-200)
    await this.write(post.id, rec, who, `reopened (${why.slice(0, 120)})`)
    return rec
  }

  private beliefsAbout(ix: PlatformIndex, ref: string): BeliefRow[] {
    const key = ref.startsWith('sw-') ? ref.slice(0, 15) : ref
    return ix.beliefs.filter((b) => new RegExp(`\\b${key}`).test(`${b.title}\n${b.description ?? ''}`)).map(beliefRow)
  }

  async evidence(ref: unknown): Promise<Evidence> {
    const r = String(ref ?? '').trim()
    const kind = kindOfRef(r)
    if (!kind) throw new Error(`${r} isn’t an evidence id: sw-<16 hex>, e4-0010, e4-p0563, exp-N, belief-N or theory-N`)
    const ix = await this.platform()
    const out: Evidence = { ref: r, kind, verdict: 'open', why: '', found: false, label: r, runs: [], predictions: [], beliefs: [], inquiries: [], error: ix.errors.length ? ix.errors.slice(0, 3).join('; ') : null }
    const finish = () => {
      const j = judge(out.beliefs, out.predictions)
      out.verdict = out.found ? j.verdict : 'open'
      out.why = out.found ? j.why : `${r} isn’t on the research platform`
      return out
    }
    const seq = Number(r.split('-')[1])
    if (kind === 'sweep') {
      out.label = `Sweep ${r}`
      out.runs = ix.runs.filter((x) => x.sweeps.includes(r))
      out.predictions = ix.bySweep.get(r) ?? []
      out.beliefs = this.beliefsAbout(ix, r)
      out.found = out.runs.length + out.predictions.length + out.beliefs.length > 0
    } else if (kind === 'run') {
      const run = ix.byRun.get(r)
      out.label = run ? `Run ${r}: ${run.title}` : `Run ${r}`
      if (run) out.runs = [run]
      out.predictions = ix.runPreds.get(r) ?? []
      out.beliefs = this.beliefsAbout(ix, r)
      out.found = !!run
    } else if (kind === 'prediction') {
      const p = ix.byCoord.get(r)
      out.label = p ? `Prediction ${r}: ${p.quantity ?? ''}` : `Prediction ${r}`
      if (p) {
        out.predictions = [p]
        const run = p.run ? ix.byRun.get(p.run) : undefined
        out.runs = run ? [run] : p.sweep ? ix.runs.filter((x) => x.sweeps.includes(p.sweep!)) : []
      }
      out.found = !!p
    } else if (kind === 'belief') {
      const b = ix.beliefs.find((x) => x.seq === seq)
      out.label = b ? `Belief #${seq}: ${b.title}` : `Belief #${seq}`
      if (b) out.beliefs = [beliefRow(b)]
      out.found = !!b
    } else {
      const inq = await this.inquiry(kind === 'experiment' ? 'Experiment' : 'Theory', seq)
      out.found = !!inq
      if (inq) {
        const title = String(inq.title ?? '')
        out.label = `${kind === 'experiment' ? 'Experiment' : 'Theory'} #${seq}: ${title}`
        out.inquiries = [{ kind: kind === 'experiment' ? 'Experiment' : 'Theory', seq, title, status: (inq.status as string) ?? null, outcome: typeof inq.outcome === 'string' ? inq.outcome : null, created: (inq.created as string) ?? null }]
        if (kind === 'experiment') {
          const coord = ((inq.labels as string[] | undefined) ?? []).map((l) => /^coord:(e\d{1,2}-\d{4})$/.exec(l)?.[1]).find(Boolean)
          const run = coord ? ix.byRun.get(coord) : undefined
          if (run) {
            out.runs = [run]
            out.predictions = ix.runPreds.get(run.run_id) ?? []
          }
          const linked = new Set([...((inq.proves as unknown[]) ?? []), ...((inq.favors as unknown[]) ?? [])].map((x) => (typeof x === 'string' ? x : (x as { id?: string })?.id)))
          out.beliefs = ix.beliefs.filter((b) => linked.has(b.id)).map(beliefRow)
        } else {
          const law = ix.laws.flatMap((q) => q.theories).find((t) => t.seq === seq)
          out.predictions = (law?.registered ?? []).map((g) => ix.bySeq.get(g.seq)).filter((p): p is PredictionRow => !!p)
        }
      }
    }
    return finish()
  }

  async verdicts(refs: unknown): Promise<Record<string, EvidenceLite>> {
    const list = [...new Set((Array.isArray(refs) ? refs : []).map(String).filter((r) => kindOfRef(r)))].slice(0, 300)
    const out: Record<string, EvidenceLite> = {}
    await Promise.all(
      list.map(async (r) => {
        const e = await this.evidence(r).catch(() => null)
        if (e) out[r] = { ref: r, kind: e.kind, verdict: e.verdict, why: e.why, found: e.found }
      })
    )
    return out
  }

  async view(id: unknown, fresh = false): Promise<TrackView> {
    const { post, posts } = await this.topLevel(id)
    const ids = posts.map((p) => p.id)
    const bodies: Record<string, KbPost> = {}
    for (let i = 0; i < ids.length; i += 80) Object.assign(bodies, await this.deps.readMany(ids.slice(i, i + 80)))
    const [ix, record, history] = await Promise.all([this.platform(fresh), this.record(post.id), this.deps.history(post.id).catch(() => [] as KbCommit[])])
    const projects = record.projects?.length ? record.projects : (PLATFORM_PROJECTS as readonly string[]).includes(post.id) ? [post.id] : []

    const found: { ref: string; post: string; context: string }[] = []
    const seen = new Set<string>()
    for (const pid of ids) {
      const body = bodies[pid]?.body ?? ''
      for (const m of body.matchAll(REF_RE)) {
        const ref = refOfMatch(m)
        if (seen.has(ref)) continue
        seen.add(ref)
        found.push({ ref, post: pid, context: contextAt(body, m.index ?? 0) })
      }
    }
    const lite = await this.verdicts(found.map((f) => f.ref))
    const ideas: TrackIdea[] = found.map((f) => ({ ...(lite[f.ref] ?? { ref: f.ref, kind: kindOfRef(f.ref)!, verdict: 'open' as Verdict, why: 'Not resolved', found: false }), post: f.post, context: f.context }))

    const runIds = new Set<string>()
    const sweeps = new Set<string>()
    for (const r of ix.runs) if (projects.includes(r.project)) runIds.add(r.run_id)
    for (const f of found) {
      const k = kindOfRef(f.ref)
      if (k === 'run' && ix.byRun.has(f.ref)) runIds.add(f.ref)
      if (k === 'sweep') {
        sweeps.add(f.ref)
        for (const r of ix.runs) if (r.sweeps.includes(f.ref)) runIds.add(r.run_id)
      }
      if (k === 'prediction') {
        const p = ix.byCoord.get(f.ref)
        if (p?.run) runIds.add(p.run)
        if (p?.sweep) sweeps.add(p.sweep)
      }
    }
    const runs = ix.runs.filter((r) => runIds.has(r.run_id))
    for (const r of runs) for (const s of r.sweeps) sweeps.add(s)
    const mine = (p: PredictionRow) => (p.project && projects.includes(p.project)) || (p.sweep && sweeps.has(p.sweep)) || (p.run && runIds.has(p.run))
    const seqs = new Set(ix.preds.filter(mine).map((p) => p.seq))
    const charts = lawCharts(ix, projects, seqs)
    const outcomes: Outcome[] = ix.preds
      .filter((p) => p.resolvedAt && p.observed !== null && p.q05 !== null && p.q50 !== null && p.q95 !== null && p.q95 > p.q05 && seqs.has(p.seq))
      .map((p) => ({ seq: p.seq, id: p.id, group: p.effort ?? p.project ?? 'other', metric: p.quantity ?? '', at: p.resolvedAt!, z: (p.observed! - p.q50!) / ((p.q95! - p.q05!) / 2) }))
      .sort((a, b) => a.at.localeCompare(b.at))
      .slice(-MAX_OUTCOMES)

    const notices: TrackNotice[] = []
    for (const r of runs.slice(0, 40)) {
      const end = iso(r.ended)
      const start = iso(r.started)
      if (end) notices.push({ at: end, kind: 'run', tone: r.status === 'done' ? 'good' : r.status === 'cancelled' ? 'info' : 'bad', text: `${r.run_id} ${r.status}: ${r.title}${r.n_predictions ? ` (${r.inside90} of ${r.resolved} resolved predictions inside 90%)` : ''}`, ref: r.run_id })
      else if (start) notices.push({ at: start, kind: 'run', tone: 'info', text: `${r.run_id} started: ${r.title}`, ref: r.run_id })
    }
    const pmProjects = new Set([...projects, ...runs.map((r) => r.project)])
    for (const p of pmProjects) {
      const g = ix.whyGate[p]
      if (g?.open && ix.whyAt) notices.push({ at: new Date(ix.whyAt.replace(' ', 'T')).toISOString(), kind: 'postmortem', tone: g.overdue?.length ? 'bad' : 'info', text: `${p}: ${g.open} post-mortem${g.open === 1 ? '' : 's'} open${g.overdue?.length ? `, ${g.overdue.length} overdue` : ''}` })
    }
    for (const l of record.log.slice(-20)) notices.push({ at: l.at, kind: 'state', tone: l.state === 'saturated' ? 'good' : 'info', text: `${l.by}: ${l.what}` })
    for (const c of history.slice(0, 30)) notices.push({ at: new Date(c.at).toISOString(), kind: 'post', tone: 'info', text: `${c.author}: ${c.reason.split('\n')[0]}` })
    notices.sort((a, b) => b.at.localeCompare(a.at))

    return { id: post.id, title: post.title, record, projects, posts: ids, runs, ideas, charts, outcomes, notices: notices.slice(0, 80), built: new Date().toISOString(), error: ix.errors.length ? ix.errors.slice(0, 3).join('; ') : null }
  }
}

const beliefRow = (b: Belief): BeliefRow => ({ seq: b.seq, title: b.title, judgement: b.judgement ?? null, confidence: b.confidence ?? null, verdict: beliefVerdict(b.judgement) })

function judge(beliefs: BeliefRow[], preds: PredictionRow[]): { verdict: Verdict; why: string } {
  const den = beliefs.filter((b) => b.verdict === 'denied')
  const con = beliefs.filter((b) => b.verdict === 'confirmed')
  if (den.length) return { verdict: 'denied', why: `Belief ${den.map((b) => `#${b.seq}`).join(', ')} judged disproven` }
  if (con.length) return { verdict: 'confirmed', why: `Belief ${con.map((b) => `#${b.seq}`).join(', ')} judged proven` }
  const resolved = preds.filter((p) => p.inside90 !== null)
  const ins = resolved.filter((p) => p.inside90).length
  if (resolved.length) return { verdict: coverageVerdict(resolved.length, ins), why: `${ins} of ${resolved.length} resolved predictions inside their 90% interval${preds.length > resolved.length ? `, ${preds.length - resolved.length} not resolved` : ''}` }
  if (beliefs.length) return { verdict: 'open', why: `${beliefs.length} Belief${beliefs.length === 1 ? '' : 's'}, none judged proven or disproven` }
  return { verdict: 'open', why: preds.length ? `${preds.length} predictions, none resolved yet` : 'No predictions or Beliefs yet' }
}

function contextAt(body: string, at: number): string {
  const lineStart = body.lastIndexOf('\n', at) + 1
  const lineEnd = body.indexOf('\n', at)
  const line = body.slice(lineStart, lineEnd < 0 ? undefined : lineEnd)
  const off = at - lineStart
  const from = Math.max(0, off - 140)
  const clean = (s: string) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`|]/g, '').replace(/^\s*(#+|-|\d+\.)\s*/, '').replace(/\s+/g, ' ').trim()
  return `${from ? '…' : ''}${clean(line.slice(from, off + 160))}${off + 160 < line.length ? '…' : ''}`
}

function lawCharts(ix: PlatformIndex, projects: string[], seqs: Set<number>): TrackChart[] {
  const runOf = (seq: number) => ix.bySeq.get(seq)?.run ?? null
  const atOf = (seq: number) => ix.bySeq.get(seq)?.resolvedAt ?? null
  const charts: TrackChart[] = []
  for (const q of ix.laws) {
    const inTrack = q.theories.some((t) => t.registered.some((g) => seqs.has(g.seq)))
    if (!inTrack && !projects.includes(q.project)) continue
    const series: TrackChart['series'] = []
    const observed = new Map<number, { sum: number; n: number; run: string | null; at: string | null }>()
    for (const t of q.theories) {
      const byX = new Map<number, { q05: number; q50: number; q95: number; n: number; run: string | null; at: string | null }>()
      for (const g of t.registered) {
        if (![g.x, g.q05, g.q50, g.q95].every(Number.isFinite)) continue
        const e = byX.get(g.x) ?? { q05: 0, q50: 0, q95: 0, n: 0, run: runOf(g.seq), at: atOf(g.seq) }
        e.q05 += g.q05
        e.q50 += g.q50
        e.q95 += g.q95
        e.n++
        e.at ??= atOf(g.seq)
        byX.set(g.x, e)
        if (g.status === 'resolved' && g.observed !== null && Number.isFinite(g.observed)) {
          const o = observed.get(g.x) ?? { sum: 0, n: 0, run: runOf(g.seq), at: atOf(g.seq) }
          o.sum += g.observed
          o.n++
          o.at ??= atOf(g.seq)
          observed.set(g.x, o)
        }
      }
      const pts = [...byX].map(([x, e]) => ({ x, y: e.q50 / e.n, lo: e.q05 / e.n, hi: e.q95 / e.n, run: e.run, at: e.at }))
      if (pts.length) series.push({ label: t.title, points: pts })
    }
    const obs = [...observed].map(([x, o]) => ({ x, y: o.sum / o.n, run: o.run, at: o.at }))
    if (obs.length) series.unshift({ label: 'observed', points: obs })
    if (!series.length) continue
    const axis = q.theories.flatMap((t) => t.registered).find((g) => g.axis)?.axis ?? 'x'
    charts.push({ id: `${q.project}:${q.quantity}`, title: q.quantity, axis, series })
    if (charts.length >= MAX_CHARTS) break
  }
  return charts
}
